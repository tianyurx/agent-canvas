//! Restart comparison for a named, signed-in CLI. A missing or unsafe salt
//! degrades to a window-only choice. Never replace a damaged file.
use super::{directory, ConnectorStatus, Method, Report, Scope};
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

const FILE: &str = ".auto-review-v1";

impl Scope {
    pub(super) fn binding(&self, report: &Report) -> Option<String> {
        let signals = report.signals?;
        let method = match report.status.method {
            Method::Account => 1,
            Method::Subscription => 2,
            _ => return None,
        };
        if self.id == "default"
            || report.status != ConnectorStatus::signed_in(report.status.method)
            || !report
                .identity
                .as_ref()
                .is_some_and(|value| *value == signals.marker())
        {
            return None;
        }
        // Recheck the named directory before touching its private parent.
        self.home(false).ok()??;
        let root = self.root.join("provider-profiles");
        if !directory(&root, false, true).ok()? {
            return None;
        }
        Some(signals.approval(&salt(&root)?, &self.id, method))
    }
}

fn salt(root: &Path) -> Option<[u8; 16]> {
    let path = root.join(FILE);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(&path) {
        Ok(mut file) => {
            file.write_all(uuid::Uuid::new_v4().as_bytes()).ok()?;
            file.sync_all().ok()?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return None,
    }
    #[cfg(windows)]
    let mut file = crate::platform::open_regular(&path).ok()?;
    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        let f = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)
            .ok()?;
        let m = f.metadata().ok()?;
        // SAFETY: geteuid reads the current effective uid and takes no arguments.
        if !m.is_file()
            || m.nlink() != 1
            || m.mode() & 0o077 != 0
            || m.uid() != unsafe { libc::geteuid() }
        {
            return None;
        }
        f
    };
    let mut value = [0u8; 16];
    if file.metadata().ok()?.len() != value.len() as u64 {
        return None;
    }
    file.read_exact(&mut value).ok()?;
    let id = uuid::Uuid::from_bytes(value);
    (id.get_version_num() == 4 && id.get_variant() == uuid::Variant::RFC4122).then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime_auth::{identity, Provider};
    use serde_json::json;
    use std::path::PathBuf;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(uuid::Uuid::new_v4().to_string());
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn scope(&self, name: &str) -> Scope {
            let scope = Scope::new(Provider::Claude, name.repeat(32), self.0.clone()).unwrap();
            scope.home(true).unwrap().unwrap();
            scope
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap()
        }
    }

    #[test]
    fn restart_comparisons_are_private_and_profile_specific() {
        let root = Temp::new();
        let scope = root.scope("a");
        let stamp = |scope: &Scope, method, org: &str| {
            let mut r = Report::new(ConnectorStatus::signed_in(method));
            r.signals =
                identity::claude_signals(&json!({"email":"test@example.invalid","orgId":org}))
                    .unwrap();
            r.identity = r.signals.map(identity::Signals::marker);
            let tag = scope.binding(&r);
            assert_ne!(tag, r.identity);
            assert!(!format!("{:?}", r.signals).contains("example"));
            tag
        };
        let method = Method::Subscription;
        let original = stamp(&scope, method, "one").unwrap();
        assert_eq!(original.len(), 64);
        assert_eq!(stamp(&root.scope("a"), method, "one").unwrap(), original);
        assert_ne!(stamp(&root.scope("b"), method, "one").unwrap(), original);
        assert_ne!(
            stamp(&Temp::new().scope("a"), method, "one").unwrap(),
            original
        );
        assert_ne!(stamp(&scope, Method::Account, "one").unwrap(), original);
        assert_ne!(stamp(&scope, method, "two").unwrap(), original);
        assert!(stamp(&scope, Method::ApiKey, "one").is_none());
        assert!(stamp(&Scope::current(Provider::Claude), method, "one").is_none());
        let path = root.0.join("provider-profiles").join(FILE);
        assert_eq!(fs::metadata(&path).unwrap().len(), 16);
        fs::remove_file(&path).unwrap();
        assert_ne!(stamp(&scope, method, "one").unwrap(), original);
        fs::write(&path, b"invalid").unwrap();
        assert!(stamp(&scope, method, "one").is_none());
        assert_eq!(fs::read(&path).unwrap(), b"invalid");
    }

    #[cfg(unix)]
    #[test]
    fn never_use_linked_or_shared_salts() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = Temp::new();
        let p = dir.0.join(FILE);
        let other = dir.0.join("other");
        let first = salt(&dir.0).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(salt(&dir.0).is_none());
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
        fs::hard_link(&p, &other).unwrap();
        assert!(salt(&dir.0).is_none());
        fs::remove_file(&p).unwrap();
        symlink(&other, &p).unwrap();
        assert!(salt(&dir.0).is_none());
        assert_eq!(fs::read(&other).unwrap(), first);
    }

    // Only the isolated profile fixture calls this branch. Its parent owns
    // the disposable home, the CLI stand-ins, and all comparison data.
    #[cfg(unix)]
    #[test]
    fn review_in_fresh_process() {
        let Some(root) = std::env::var_os("CANVAS_TEST_REVIEW_ROOT").map(PathBuf::from) else {
            let empty = Temp::new();
            for provider in [Provider::Codex, Provider::Claude] {
                let missing = Scope::new(provider, "c".repeat(32), empty.0.clone()).unwrap();
                let row = missing
                    .review(&std::sync::atomic::AtomicBool::new(false))
                    .unwrap();
                assert!(row.auto_binding.is_none() && row.identity.is_none());
            }
            assert!(!empty.0.join("provider-profiles").exists());
            return;
        };
        assert_eq!(std::env::var_os("HOME").unwrap(), root);
        for provider in [Provider::Codex, Provider::Claude] {
            let cli = root.join(".local/bin").join(provider.name());
            assert!(cli.symlink_metadata().unwrap().is_file());
            assert_eq!(
                crate::runtime::provider_command(provider.name())
                    .unwrap()
                    .get_program(),
                cli
            );
            let scope = Scope::new(provider, "c".repeat(32), root.clone()).unwrap();
            let row = scope
                .review(&std::sync::atomic::AtomicBool::new(false))
                .unwrap();
            let serialized = serde_json::to_string(&row).unwrap();
            assert!(!serialized.contains("example.invalid") && !serialized.contains("signals"));
            let tag = row.auto_binding.unwrap();
            let marker = row.identity.unwrap();
            assert_ne!(marker, tag);
            let mut out = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(root.join(provider.name()))
                .unwrap();
            write!(out, "{marker} {tag}").unwrap();
        }
        crate::runtime::cleanup_provider_cwd();
    }
}
