//! One owner of the persistent desktop profile. A second process must never
//! create a WebView and interpret the owner's live requests as interrupted.
use std::{
    fs::{self, File, TryLockError},
    io,
    path::Path,
    sync::Arc,
    time::{Duration, SystemTime},
};
use tauri::Manager;

const NAME: &str = ".desktop.lock";
const UNAVAILABLE: &str = "Cannot open the local Canvas profile safely. Check the application data folder and restart Canvas.";

struct Owner {
    file: Arc<File>,
    modified: SystemTime,
}

fn acquire(root: &Path) -> io::Result<Option<Owner>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, UNAVAILABLE);
    let mut dir = fs::DirBuilder::new();
    let mut opts = fs::OpenOptions::new();
    opts.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        dir.mode(0o700);
        opts.mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        if !crate::platform::local_path(root) {
            return Err(invalid());
        }
        // Open reparse points themselves. Do not permit deleting a live lease.
        opts.custom_flags(0x0020_0000).share_mode(3);
    }
    dir.recursive(true).create(root)?;
    let folder = root.symlink_metadata()?;
    if !folder.is_dir() {
        return Err(invalid());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: geteuid takes no pointers and reads the effective user ID.
        if folder.uid() != unsafe { libc::geteuid() } || folder.mode() & 0o022 != 0 {
            return Err(invalid());
        }
    }
    #[cfg(windows)]
    if !crate::platform::trusted_directory(root) {
        return Err(invalid());
    }
    let path = root.join(NAME);
    let file = opts.open(&path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() != 0 {
        return Err(invalid());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let named = path.symlink_metadata()?;
        if meta.nlink() != 1
            || meta.uid() != folder.uid()
            || meta.mode() & 0o077 != 0
            || (named.dev(), named.ino()) != (meta.dev(), meta.ino())
        {
            return Err(invalid());
        }
    }
    #[cfg(windows)]
    if !crate::platform::regular_file(&meta) || crate::platform::link_count(&file)? != 1 {
        return Err(invalid());
    }
    let modified = meta.modified()?;
    match file.try_lock() {
        Ok(()) => Ok(Some(Owner {
            file: Arc::new(file),
            modified,
        })),
        Err(TryLockError::WouldBlock) => {
            // A hint only. No arguments, paths, credentials or task data are forwarded.
            file.set_modified(SystemTime::now())?;
            Ok(None)
        }
        Err(TryLockError::Error(err)) => Err(err),
    }
}

impl Owner {
    fn requested(&mut self) -> bool {
        let Ok(time) = self.file.metadata().and_then(|m| m.modified()) else {
            return false;
        };
        time != std::mem::replace(&mut self.modified, time)
    }
}

// Tauri creates configured windows in run(), before the user setup callback.
// Reserve the profile between build() and run(). Never unlink the lock file.
// The OS releases the handle on normal exit and on abrupt termination.
pub(crate) fn start(app: &tauri::App) -> Result<bool, &'static str> {
    let root = app.path().app_local_data_dir().map_err(|_| UNAVAILABLE)?;
    let Some(mut owner) = acquire(&root).map_err(|_| UNAVAILABLE)? else {
        return Ok(false);
    };
    // Keep ownership tied to the app even if a platform focus call fails.
    struct ProfileGuard {
        _file: Arc<File>,
    }
    app.manage(ProfileGuard {
        _file: Arc::clone(&owner.file),
    });
    let handle = app.handle().clone();
    std::thread::Builder::new()
        .name("canvas-reopen".into())
        .spawn(move || loop {
            std::thread::sleep(Duration::from_secs(1));
            if owner.requested() {
                #[cfg(target_os = "macos")]
                crate::playbook_background::reopen(&handle);
                #[cfg(not(target_os = "macos"))]
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        })
        .map_err(|_| UNAVAILABLE)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, path::PathBuf, process::Command};

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("canvas-instance-{}", uuid::Uuid::new_v4())))
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn independent_profiles_and_processes() {
        let Some(root) = std::env::var_os("CANVAS_TEST_LOCK_ROOT") else {
            let first = TestDir::new();
            let second = TestDir::new();
            let _first = acquire(&first.0).unwrap().unwrap();
            let _second = acquire(&second.0).unwrap().unwrap();
            assert_ne!(first.0, second.0);
            return;
        };
        let Some(owner) = acquire(Path::new(&root)).unwrap() else {
            println!("existing owner");
            return;
        };
        println!("owned");
        std::io::stdout().flush().unwrap();
        std::thread::sleep(Duration::from_secs(20));
        drop(owner);
    }

    fn child(root: &Path) -> Command {
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "desktop_instance::tests::independent_profiles_and_processes",
            "--nocapture",
        ])
        .env("CANVAS_TEST_LOCK_ROOT", root);
        cmd
    }

    #[test]
    fn a_second_process_requests_focus_without_taking_over() {
        let dir = TestDir::new();
        let mut owner = acquire(&dir.0).unwrap().unwrap();
        assert!(!owner.requested());
        std::thread::sleep(Duration::from_millis(25));
        let result = child(&dir.0).output().unwrap();
        assert!(result.status.success());
        assert!(String::from_utf8_lossy(&result.stdout).contains("existing owner"));
        assert!(owner.requested());
        assert!(!owner.requested());
        assert_eq!(owner.file.metadata().unwrap().len(), 0);
        drop(owner);
        assert!(acquire(&dir.0).unwrap().is_some());
    }

    #[test]
    fn termination_releases_the_owner_without_stale_file_cleanup() {
        use std::io::{BufRead, BufReader};
        let dir = TestDir::new();
        let mut worker = child(&dir.0)
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let reader = BufReader::new(worker.stdout.take().unwrap());
        assert!(reader.lines().any(|s| s.unwrap().ends_with("owned")));
        assert!(acquire(&dir.0).unwrap().is_none());
        worker.kill().unwrap();
        assert!(!worker.wait().unwrap().success());
        assert!(dir.0.join(NAME).is_file());
        assert!(acquire(&dir.0).unwrap().is_some());
    }

    #[test]
    fn refuses_occupied_files_and_links_without_modifying_them() {
        let dir = TestDir::new();
        let owned = acquire(&dir.0).unwrap().unwrap();
        drop(owned);
        let file = dir.0.join(NAME);
        fs::write(&file, b"keep").unwrap();
        assert!(acquire(&dir.0).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"keep");
        fs::write(&file, b"").unwrap();
        let duplicate = dir.0.join("duplicate");
        fs::hard_link(&file, &duplicate).unwrap();
        assert!(acquire(&dir.0).is_err());
        #[cfg(unix)]
        {
            fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink(&duplicate, &file).unwrap();
            assert!(acquire(&dir.0).is_err());
            let alias = dir.0.join("alias");
            std::os::unix::fs::symlink(&dir.0, &alias).unwrap();
            assert!(acquire(&alias).is_err());
        }
    }
}
