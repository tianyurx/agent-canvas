//! Current-user queries only. Synthetic homes must never consult the real scheduler.
use crate::runtime::Worker;
use std::{
    io::{self, ErrorKind, Read},
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

#[cfg(unix)]
pub(super) fn host_profile(home: &Path) -> bool {
    use std::{
        ffi::{CStr, OsStr},
        mem::MaybeUninit,
        os::unix::ffi::OsStrExt,
    };
    if cfg!(test) || !home.is_absolute() {
        return false;
    }
    let mut record = MaybeUninit::<libc::passwd>::uninit();
    let mut result = std::ptr::null_mut();
    let mut storage = vec![0u8; 32768];
    // SAFETY: getpwuid_r writes a passwd record and NUL-terminated strings
    // into our buffers. Read pw_dir only for a successful, non-null result.
    unsafe {
        if libc::getpwuid_r(
            libc::geteuid(),
            record.as_mut_ptr(),
            storage.as_mut_ptr().cast(),
            storage.len(),
            &mut result,
        ) != 0
            || result.is_null()
            || (*result).pw_dir.is_null()
        {
            return false;
        }
        let name = OsStr::from_bytes(CStr::from_ptr((*result).pw_dir).to_bytes());
        home == Path::new(name)
    }
}

#[cfg(windows)]
pub(super) fn host_profile(home: &Path) -> bool {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    #[link(name = "userenv")]
    unsafe extern "system" {
        fn GetUserProfileDirectoryW(
            token: *mut std::ffi::c_void,
            path: *mut u16,
            size: *mut u32,
        ) -> i32;
    }
    if cfg!(test) || !home.is_absolute() {
        return false;
    }
    let mut dir = vec![0u16; 32768];
    let mut size = dir.len() as u32;
    // SAFETY: GetCurrentProcessToken() is the Windows SDK pseudo-handle -4.
    // The size parameter describes the writable buffer in UTF-16 code units.
    if unsafe { GetUserProfileDirectoryW(-4isize as *mut _, dir.as_mut_ptr(), &mut size) } == 0 {
        return false;
    }
    let Some(n) = dir.iter().position(|c| *c == 0) else {
        return false;
    };
    crate::platform::same_path(home, Path::new(&OsString::from_wide(&dir[..n])))
}

fn capture(
    reader: impl Read + Send + 'static,
    limit: u64,
) -> io::Result<mpsc::Receiver<io::Result<Vec<u8>>>> {
    let (tx, rx) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("schedule-list".into())
        .spawn(move || {
            let mut bytes = Vec::new();
            let result = reader
                .take(limit + 1)
                .read_to_end(&mut bytes)
                .and_then(|n| {
                    if n as u64 > limit {
                        Err(ErrorKind::InvalidData.into())
                    } else {
                        Ok(bytes)
                    }
                });
            let _ = tx.send(result);
        })?;
    Ok(rx)
}

/// Only called with fixed program paths and arguments from the native adapters.
/// Do not pass through scheduler diagnostics, which may contain account names.
pub(super) fn system_output(program: &Path, args: &[&str]) -> io::Result<Vec<u8>> {
    if !program.is_absolute() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut cmd = Command::new(program);
    cmd.args(args)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.current_dir("/")
            .process_group(0)
            .env("LC_ALL", "C")
            .env("PATH", "/usr/bin:/bin");
        if let Some(home) = std::env::var_os("HOME") {
            cmd.env("HOME", home);
        }
        #[cfg(target_os = "linux")]
        {
            if let Some(dir) =
                std::env::var_os("XDG_RUNTIME_DIR").filter(|dir| Path::new(dir).is_absolute())
            {
                cmd.env("XDG_RUNTIME_DIR", dir);
            }
            if let Ok(bus) = std::env::var("DBUS_SESSION_BUS_ADDRESS") {
                if bus.starts_with("unix:path=/") && !bus.contains(';') {
                    cmd.env("DBUS_SESSION_BUS_ADDRESS", bus);
                }
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
        let root = program.ancestors().nth(4).ok_or(ErrorKind::InvalidInput)?;
        cmd.current_dir(program.parent().ok_or(ErrorKind::InvalidInput)?)
            .env("SystemRoot", root)
            .env("windir", root)
            .env("PATH", root.join("System32"));
        for key in [
            "USERPROFILE",
            "LOCALAPPDATA",
            "APPDATA",
            "TEMP",
            "TMP",
            "ProgramData",
            "SystemDrive",
            "ProgramFiles",
        ] {
            if let Some(v) = std::env::var_os(key) {
                cmd.env(key, v);
            }
        }
    }
    let mut child = Worker(cmd.spawn()?);
    let output = capture(
        child.0.stdout.take().ok_or(ErrorKind::BrokenPipe)?,
        super::FILE_BYTES,
    )?;
    let errors = capture(child.0.stderr.take().ok_or(ErrorKind::BrokenPipe)?, 4096)?;
    // A cold start of Windows PowerShell can take over six seconds. Keep
    // the same finite budget for the parser check and the real OS query.
    let deadline = Instant::now() + Duration::from_secs(if cfg!(windows) { 15 } else { 3 });
    let status = loop {
        if let Some(s) = child.0.try_wait()? {
            break s;
        }
        if Instant::now() >= deadline {
            return Err(ErrorKind::TimedOut.into());
        }
        thread::sleep(Duration::from_millis(10));
    };
    let receive = |rx: mpsc::Receiver<io::Result<Vec<u8>>>| {
        rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| io::Error::from(ErrorKind::TimedOut))?
    };
    let bytes = receive(output)?;
    let stderr = receive(errors)?;
    if status.success() {
        return Ok(bytes);
    }
    if program == Path::new("/usr/bin/crontab")
        && args == ["-l"]
        && status.code() == Some(1)
        && String::from_utf8_lossy(&stderr).contains("no crontab for ")
    {
        return Err(ErrorKind::NotFound.into());
    }
    Err(ErrorKind::PermissionDenied.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn synthetic_sessions_never_read_the_os_account() {
        assert!(!host_profile(&std::env::temp_dir()));
        assert!(system_output(Path::new("scheduler"), &[]).is_err());
        let rx = capture(&b"exact"[..], 5).unwrap();
        assert_eq!(rx.recv().unwrap().unwrap(), b"exact");
        assert_eq!(
            capture(&b"oversized"[..], 4)
                .unwrap()
                .recv()
                .unwrap()
                .unwrap_err()
                .kind(),
            ErrorKind::InvalidData
        );
    }
}
