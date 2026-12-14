//! Bounded local text I/O. No shell, network, symlink traversal or in-place truncation.
use std::{
    fs::{self, File},
    io::{ErrorKind, Read},
    path::Path,
};

#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
#[cfg(not(windows))]
use std::path::Component;
#[cfg(target_os = "macos")]
use std::{
    ffi::CString,
    fs::OpenOptions,
    io::Write,
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    },
    sync::atomic::{AtomicU64, Ordering},
};

const LIMIT: u64 = 256 * 1024;
const BAD: &str =
    "Choose a regular, non-executable UTF-8 Markdown or profile file up to 256 KiB without links.";
#[cfg(target_os = "macos")]
const CHANGED: &str = "This file changed on disk. Reload from disk before saving.";
#[cfg(target_os = "macos")]
const WRITE: &str = "Could not save the file. Check folder access and available disk space.";
#[cfg(target_os = "macos")]
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, PartialEq)]
pub(crate) struct Document {
    pub text: String,
    pub exists: bool,
}

#[cfg(windows)]
pub(crate) fn allowed_parent(path: &Path) -> bool {
    crate::platform::local_path(path)
        && path
            .parent()
            .is_some_and(crate::platform::trusted_directory)
}

#[cfg(not(windows))]
pub(crate) fn allowed_parent(path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    for dir in path.ancestors().skip(1) {
        match dir.symlink_metadata() {
            Ok(meta) => {
                return meta.is_dir() && dir.canonicalize().is_ok_and(|actual| actual == dir)
            }
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(_) => return false,
        }
    }
    false
}

fn safe(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    return meta.is_file() && meta.nlink() == 1 && meta.mode() & 0o7111 == 0;
    #[cfg(windows)]
    return crate::platform::regular_file(meta);
    #[cfg(not(any(unix, windows)))]
    return false;
}

pub(crate) fn allowed(path: &Path) -> bool {
    if path
        .extension()
        .is_none_or(|ext| ext != "md" && ext != "toml")
        || !allowed_parent(path)
    {
        return false;
    }
    match path.symlink_metadata() {
        Ok(meta) => safe(&meta),
        Err(e) => e.kind() == ErrorKind::NotFound,
    }
}

pub(crate) fn validate(text: &str) -> Result<(), String> {
    if text.len() as u64 > LIMIT || text.contains('\0') {
        return Err(BAD.into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn open_read(path: &Path) -> Result<File, String> {
    Ok(OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| BAD)?)
}

#[cfg(all(unix, not(target_os = "macos")))]
pub(crate) fn open_read(path: &Path) -> Result<File, String> {
    use std::{
        ffi::CString,
        os::fd::{AsRawFd, FromRawFd},
    };
    let mut parts = path.components().peekable();
    if parts.next() != Some(Component::RootDir) {
        return Err(BAD.into());
    }
    let mut directory = File::open("/").map_err(|_| BAD)?;
    while let Some(Component::Normal(name)) = parts.next() {
        let name = CString::new(name.as_encoded_bytes()).map_err(|_| BAD)?;
        let last = parts.peek().is_none();
        let directory_flag = if last { 0 } else { libc::O_DIRECTORY };
        // SAFETY: The directory descriptor and NUL-terminated component are valid.
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY
                    | libc::O_NOFOLLOW
                    | libc::O_CLOEXEC
                    | libc::O_NONBLOCK
                    | directory_flag,
            )
        };
        if fd < 0 {
            return Err(BAD.into());
        }
        // SAFETY: openat returned a new descriptor owned by this function.
        directory = unsafe { File::from_raw_fd(fd) };
        if last {
            return Ok(directory);
        }
    }
    Err(BAD.into())
}

#[cfg(windows)]
pub(crate) fn open_read(path: &Path) -> Result<File, String> {
    crate::platform::open_regular(path).map_err(|_| BAD.into())
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn open_read(_path: &Path) -> Result<File, String> {
    Err("Agent file reading is unavailable on this platform.".into())
}

fn read_existing(path: &Path) -> Result<Document, String> {
    read_regular(path, safe)
}

fn read_regular(path: &Path, permitted: fn(&fs::Metadata) -> bool) -> Result<Document, String> {
    let file = open_read(path)?;
    let meta = file.metadata().map_err(|_| BAD)?;
    if !permitted(&meta) || meta.len() > LIMIT {
        return Err(BAD.into());
    }
    let mut text = String::new();
    file.take(LIMIT + 1)
        .read_to_string(&mut text)
        .map_err(|_| BAD)?;
    validate(&text)?;
    Ok(Document { text, exists: true })
}

pub(crate) fn read(path: &Path) -> Result<Document, String> {
    if !allowed(path) {
        return Err(BAD.into());
    }
    if !path.try_exists().map_err(|_| BAD)? {
        return Ok(Document {
            text: String::new(),
            exists: false,
        });
    }
    read_existing(path)
}

// Both names are single components inside the same already-open directory.
#[cfg(target_os = "macos")]
fn rename(dir: &File, from: &Path, to: &Path, flags: u32) -> Result<(), String> {
    let name =
        |p: &Path| CString::new(p.file_name().ok_or(WRITE)?.as_encoded_bytes()).map_err(|_| WRITE);
    let (from, to) = (name(from)?, name(to)?);
    // SAFETY: dir and both NUL-terminated component names are alive throughout this synchronous call.
    let status = unsafe {
        libc::renameatx_np(
            dir.as_raw_fd(),
            from.as_ptr(),
            dir.as_raw_fd(),
            to.as_ptr(),
            flags,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(WRITE.into())
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn publish(
    path: &Path,
    before: &Document,
    after: &Document,
    record: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    exchange(path, before, after, read, None, record)
}

// A narrower path for existing schedule files. Keep editable agent-file extensions unchanged.
#[cfg(target_os = "macos")]
pub(crate) fn publish_schedule(
    path: &Path,
    before: &Document,
    after: &Document,
    record: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if !before.exists
        || !after.exists
        || !allowed_parent(path)
        || !matches!(
            path.file_name().and_then(|n| n.to_str()),
            Some("automation.toml" | "scheduled-tasks.json")
        )
    {
        return Err(WRITE.into());
    }
    validate(&after.text)?;
    exchange(path, before, after, read_existing, None, record)
}

// A script can be an executable editor argument. Never copy special bits,
// create a missing source directory or publish a deletion through this path.
#[cfg(target_os = "macos")]
fn source_file(meta: &fs::Metadata) -> bool {
    meta.is_file() && meta.nlink() == 1 && meta.mode() & 0o7000 == 0
}

#[cfg(target_os = "macos")]
pub(crate) fn read_code(path: &Path) -> Result<Document, String> {
    const INVALID: &str =
        "Choose a local UTF-8 source file up to 256 KiB without links or hidden, sensitive or dependency paths.";
    if !crate::code_editor::history_path(path) {
        return Err(INVALID.into());
    }
    match path.symlink_metadata() {
        Ok(meta) if source_file(&meta) => {
            read_regular(path, source_file).map_err(|_| INVALID.into())
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Document {
            text: String::new(),
            exists: false,
        }),
        _ => Err(INVALID.into()),
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn publish_code(
    path: &Path,
    parent: &File,
    before: &Document,
    after: &Document,
    record: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if !after.exists || validate(&after.text).is_err() {
        return Err(WRITE.into());
    }
    exchange(path, before, after, read_code, Some(parent), record)
}

#[cfg(target_os = "macos")]
fn exchange(
    path: &Path,
    before: &Document,
    after: &Document,
    current: fn(&Path) -> Result<Document, String>,
    source_parent: Option<&File>,
    record: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if &current(path)? != before {
        return Err(CHANGED.into());
    }
    let parent = path.parent().ok_or(WRITE)?;
    if !before.exists && source_parent.is_none() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|_| WRITE)?;
    }
    let dir = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_DIRECTORY)
        .open(parent)
        .map_err(|_| WRITE)?;
    let permitted: fn(&fs::Metadata) -> bool = if let Some(expected) = source_parent {
        let expected = expected.metadata().map_err(|_| CHANGED)?;
        let actual = dir.metadata().map_err(|_| CHANGED)?;
        if (actual.dev(), actual.ino()) != (expected.dev(), expected.ino()) {
            return Err(CHANGED.into());
        }
        source_file
    } else {
        safe
    };
    let staging = parent.join(format!(
        ".canvas-{}-{}.tmp",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let mode = if before.exists {
        let meta = path.symlink_metadata().map_err(|_| CHANGED)?;
        if !permitted(&meta) || meta.permissions().readonly() {
            return Err(WRITE.into());
        }
        meta.mode() & 0o777
    } else {
        0o600
    };
    if after.exists {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW_ANY)
            .open(&staging)
            .map_err(|_| WRITE)?;
        let result = file
            .write_all(after.text.as_bytes())
            .and_then(|_| file.set_permissions(fs::Permissions::from_mode(mode)))
            .and_then(|_| file.sync_all());
        if result.is_err() {
            let _ = fs::remove_file(&staging);
            return Err(WRITE.into());
        }
    }
    let swap = |undo: bool| match (before.exists, after.exists, undo) {
        (true, true, _) => rename(&dir, &staging, path, libc::RENAME_SWAP),
        (false, true, false) | (true, false, true) => {
            rename(&dir, &staging, path, libc::RENAME_EXCL)
        }
        (true, false, false) | (false, true, true) => {
            rename(&dir, path, &staging, libc::RENAME_EXCL)
        }
        _ => Err(WRITE.into()),
    };
    if let Err(err) = swap(false) {
        if after.exists {
            let _ = fs::remove_file(&staging);
        }
        return Err(err);
    }
    // An exchange preserves the exact bytes displaced even if a peer won a race.
    let prior_ok = !before.exists || read_regular(&staging, permitted).as_ref() == Ok(before);
    let result = if prior_ok {
        record()
    } else {
        Err(CHANGED.into())
    };
    if let Err(err) = result {
        if current(path).as_ref() != Ok(after) || swap(true).is_err() {
            return Err("Concurrent change during save. Inspect the file and its .canvas-*.tmp backup before retrying.".into());
        }
        if after.exists {
            let _ = fs::remove_file(&staging);
        }
        return Err(err);
    }
    if before.exists {
        // An editor with the old inode still open may have written to the
        // displaced file while Git ran. Leave those bytes for inspection.
        if source_parent.is_some() && read_regular(&staging, permitted).as_ref() != Ok(before) {
            return Err("Concurrent change during restore. Inspect the source file and its .canvas-*.tmp backup.".into());
        }
        fs::remove_file(&staging)
            .map_err(|_| "Saved with Git history. A temporary backup could not be removed.")?;
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn publish(
    _path: &Path,
    _before: &Document,
    _after: &Document,
    _record: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    Err("Agent file editing and restore are currently available on macOS only.".into())
}

#[cfg(all(test, any(unix, windows)))]
mod tests {
    use super::*;

    #[test]
    fn reads_small_regular_files_and_rejects_linked_documents() {
        let folder = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("canvas-text-read-{}", std::process::id()));
        fs::create_dir(&folder).unwrap();
        struct Scratch(std::path::PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let scratch = Scratch(folder);
        let path = scratch.0.join("AGENTS.md");
        assert_eq!(
            read(&path).unwrap(),
            Document {
                text: String::new(),
                exists: false
            }
        );
        fs::write(&path, "Synthetic instructions\n").unwrap();
        assert_eq!(read(&path).unwrap().text, "Synthetic instructions\n");
        let alias = scratch.0.join("linked.md");
        fs::hard_link(&path, &alias).unwrap();
        assert!(read(&path).is_err());
        assert!(read(&alias).is_err());
        fs::remove_file(&alias).unwrap();

        #[cfg(not(target_os = "macos"))]
        {
            let before = read(&path).unwrap();
            let after = Document {
                text: "No change".into(),
                exists: true,
            };
            assert!(publish(&path, &before, &after, || panic!("history must not run")).is_err());
            assert_eq!(read(&path).unwrap(), before);
        }
    }
}
