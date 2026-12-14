//! Ephemeral, read-only Playbook export. Only the OS-selected cache path is writable.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Process {
    Due,
    InProgress,
    ReportedComplete,
    Failed,
}

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Review {
    Pending,
    Accepted,
    ChangesRequested,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub(crate) struct Status {
    process: Process,
    review: Review,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Share {
    id: String,
    path: PathBuf,
    expires_at: i64,
}

#[derive(Default)]
pub(crate) struct Shares {
    #[cfg(unix)]
    active: std::sync::Mutex<Option<local::Grant>>,
}

impl Shares {
    pub(crate) fn clear(&self) {
        #[cfg(unix)]
        if let Ok(mut slot) = self.active.lock() {
            slot.take();
        }
    }
}

#[cfg(unix)]
mod local {
    use super::*;
    use crate::text_io;
    use std::{
        fs::{self, DirBuilder, OpenOptions},
        io::{ErrorKind, Write},
        os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
        path::Path,
        time::{Duration, Instant},
    };
    use uuid::Uuid;

    const TTL: Duration = Duration::from_secs(3600);
    const BAD: &str = "Select one valid run to share.";
    const OFF: &str = "This share is unavailable or expired.";
    const WRITE: &str = "Could not save the private run status.";
    const REMOVE: &str =
        "Revocation unconfirmed. Stop the local MCP server and check the share file.";

    pub(super) struct Grant {
        share: Share,
        deadline: Instant,
        // Keep the last inode pinned so a removed file cannot be reused.
        published: Option<fs::File>,
    }

    fn private_root(cache: &Path) -> Result<PathBuf, &'static str> {
        let root = cache.join("RunShares");
        if !text_io::allowed_parent(&root) || root.to_str().is_none() {
            return Err(WRITE);
        }
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&root)
            .map_err(|_| WRITE)?;
        private_permissions(&root)?;
        Ok(root)
    }

    fn private_permissions(root: &Path) -> Result<(), &'static str> {
        let dir = text_io::open_read(root).map_err(|_| WRITE)?;
        let meta = dir.metadata().map_err(|_| WRITE)?;
        // SAFETY: geteuid has no arguments or preconditions.
        if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
            return Err(WRITE);
        }
        Ok(())
    }

    impl Grant {
        fn new(cache: &Path) -> Result<Self, &'static str> {
            let id = Uuid::new_v4().to_string();
            let path = private_root(cache)?.join(format!("{id}.json"));
            Ok(Self {
                share: Share {
                    id,
                    path,
                    expires_at: chrono::Utc::now().timestamp_millis() + TTL.as_millis() as i64,
                },
                deadline: Instant::now() + TTL,
                published: None,
            })
        }

        fn expired(&self) -> bool {
            Instant::now() >= self.deadline
                || chrono::Utc::now().timestamp_millis() >= self.share.expires_at
        }

        // Never replace or remove an unrelated file, including links, at an old name.
        fn current(&self) -> Result<Option<(u64, u64)>, &'static str> {
            if !text_io::allowed_parent(&self.share.path) {
                return Err(REMOVE);
            }
            match self.share.path.symlink_metadata() {
                Ok(m) if m.is_file() && m.nlink() == 1 => Ok(Some((m.dev(), m.ino()))),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                _ => Err(REMOVE),
            }
        }

        fn expected(&self) -> Result<Option<(u64, u64)>, &'static str> {
            self.published
                .as_ref()
                .map(|file| {
                    file.metadata()
                        .map(|m| (m.dev(), m.ino()))
                        .map_err(|_| REMOVE)
                })
                .transpose()
        }

        fn revoke(&mut self) -> Result<(), &'static str> {
            if self.published.is_some() {
                if let Some(id) = self.current()? {
                    if Some(id) != self.expected()? {
                        return Err(REMOVE);
                    }
                    fs::remove_file(&self.share.path).map_err(|_| REMOVE)?;
                }
                self.published = None;
            }
            Ok(())
        }

        fn publish(&mut self, status: Status) -> Result<(), &'static str> {
            let data = serde_json::json!({
                "schema": 1, "ref": self.share.id, "expiresAt": self.share.expires_at,
                "process": status.process, "review": status.review
            })
            .to_string();
            let path = &self.share.path;
            if self.current()? != self.expected()? {
                return Err(OFF);
            }
            private_permissions(path.parent().ok_or(WRITE)?)?;
            let tmp = path.with_file_name(format!(".{}.tmp", Uuid::new_v4()));
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp)
                .map_err(|_| WRITE)?;
            let result = (|| {
                file.write_all(data.as_bytes()).map_err(|_| WRITE)?;
                if self.expired() || self.current()? != self.expected()? {
                    return Err(OFF);
                }
                fs::rename(&tmp, path).map_err(|_| WRITE)
            })();
            if result.is_ok() {
                self.published = Some(file);
            } else {
                let _ = fs::remove_file(tmp);
            }
            result
        }
    }

    #[test]
    fn deadline_blocks_refresh_and_cleans_up_the_file() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(Uuid::new_v4().to_string());
        let status = Status {
            process: Process::Due,
            review: Review::Pending,
        };
        let shares = Shares::default();
        let share = shares
            .apply(&root, "create", None, Some(status))
            .unwrap()
            .unwrap();
        shares.active.lock().unwrap().as_mut().unwrap().deadline = Instant::now();
        assert!(shares
            .apply(&root, "update", Some(&share.id), Some(status))
            .is_err());
        assert!(!share.path.exists());
        assert!(shares
            .apply(&root, "revoke", Some(&share.id), None)
            .unwrap()
            .is_none());
        fs::remove_dir_all(root).unwrap();
    }

    impl Drop for Grant {
        fn drop(&mut self) {
            let _ = self.revoke();
        }
    }

    impl Shares {
        pub(super) fn apply(
            &self,
            cache: &Path,
            action: &str,
            id: Option<&str>,
            status: Option<Status>,
        ) -> Result<Option<Share>, &'static str> {
            let mut slot = self.active.lock().map_err(|_| OFF)?;
            if action == "revoke" && status.is_none() {
                let grant = slot
                    .as_mut()
                    .filter(|g| id == Some(&g.share.id))
                    .ok_or(OFF)?;
                grant.revoke()?;
                *slot = None;
                return Ok(None);
            }
            if action == "create" && id.is_none() && slot.as_ref().is_some_and(Grant::expired) {
                slot.as_mut().ok_or(OFF)?.revoke()?;
                *slot = None;
            }
            let status = status
                .filter(|s| s.review == Review::Pending || s.process == Process::ReportedComplete)
                .ok_or(BAD)?;
            match (action, id) {
                ("create", None) if slot.is_none() => *slot = Some(Grant::new(cache)?),
                ("create", None) => return Err("Revoke the existing share first."),
                ("update", Some(key)) if slot.as_ref().is_some_and(|g| key == g.share.id) => (),
                _ => return Err(OFF),
            }
            let grant = slot.as_mut().ok_or(OFF)?;
            if action == "update" && (grant.published.is_none() || grant.expired()) {
                grant.revoke()?;
                return Err(OFF);
            }
            if let Err(err) = grant.publish(status) {
                // A stale accepted result must not stay readable after a failed refresh.
                grant.revoke()?;
                // Keep a failed update's id until the UI acknowledges revocation.
                if action == "create" {
                    *slot = None;
                }
                return Err(err);
            }
            Ok(Some(grant.share.clone()))
        }
    }
}

#[tauri::command]
pub(crate) async fn playbook_share(
    app: tauri::AppHandle,
    action: String,
    id: Option<String>,
    status: Option<Status>,
) -> Result<Option<Share>, String> {
    #[cfg(unix)]
    {
        use tauri::Manager;
        tauri::async_runtime::spawn_blocking(move || {
            if crate::ui_smoke() {
                return Err("Sharing is unavailable during diagnostics.");
            }
            let cache = app
                .path()
                .app_cache_dir()
                .map_err(|_| "No private cache location.")?;
            app.state::<Shares>()
                .apply(&cache, &action, id.as_deref(), status)
        })
        .await
        .map_err(|_| "Could not check the share.")?
        .map_err(str::to_owned)
    }
    #[cfg(not(unix))]
    {
        let _ = (app, action, id, status);
        Err("Local run sharing requires macOS or Linux.".into())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::{
        fs,
        os::unix::fs::{symlink, MetadataExt},
    };

    const DUE: Status = Status {
        process: Process::Due,
        review: Review::Pending,
    };
    const ACCEPTED: Status = Status {
        process: Process::ReportedComplete,
        review: Review::Accepted,
    };
    struct Fixture {
        shares: Shares,
        cache: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let cache = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(uuid::Uuid::new_v4().to_string());
            Self {
                shares: Shares::default(),
                cache,
            }
        }
        fn create(&self) -> Share {
            self.shares
                .apply(&self.cache, "create", None, Some(DUE))
                .unwrap()
                .unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            self.shares.clear();
            let _ = fs::remove_dir_all(&self.cache);
        }
    }

    #[test]
    fn minimal_atomic_status_scoped_and_revocable() {
        let f = Fixture::new();
        let share = f.create();
        let key = Some(share.id.as_str());
        let p = &share.path;
        assert_eq!(
            p.file_name().unwrap().to_str().unwrap(),
            format!("{}.json", share.id)
        );
        assert_eq!(
            p.parent().unwrap().metadata().unwrap().mode() & 0o777,
            0o700
        );
        let meta = p.metadata().unwrap();
        assert_eq!(meta.mode() & 0o777, 0o600);
        assert!((3_590_000..=3_600_000)
            .contains(&(share.expires_at - chrono::Utc::now().timestamp_millis())));
        let read = || serde_json::from_slice::<Value>(&fs::read(p).unwrap()).unwrap();
        assert_eq!(
            read(),
            json!({"process":"due","review":"pending","schema":1,"expiresAt":share.expires_at,"ref":share.id})
        );
        assert!(f.shares.apply(&f.cache, "create", None, Some(DUE)).is_err());
        assert!(f
            .shares
            .apply(&f.cache, "update", Some("../unrelated"), Some(ACCEPTED))
            .is_err());
        assert!(f
            .shares
            .apply(&f.cache, "revoke", Some("wrong"), None)
            .is_err());
        assert_eq!(read()["process"], "due");
        let updated = f
            .shares
            .apply(&f.cache, "update", key, Some(ACCEPTED))
            .unwrap()
            .unwrap();
        assert_eq!(updated.path, share.path);
        assert_eq!(updated.expires_at, share.expires_at);
        assert_ne!(p.metadata().unwrap().ino(), meta.ino());
        assert_eq!(read()["process"], "reported_complete");
        assert_eq!(read()["review"], "accepted");
        assert!(f
            .shares
            .apply(&f.cache, "revoke", key, None)
            .unwrap()
            .is_none());
        assert!(!p.exists());
        assert!(f.shares.apply(&f.cache, "update", key, Some(DUE)).is_err());
    }

    #[test]
    fn refuses_invalid_status_and_never_recreates_deleted_grants() {
        let f = Fixture::new();
        assert!(serde_json::from_value::<Status>(
            json!({"process":"due","review":"pending","title":"private"})
        )
        .is_err());
        let inconsistent = Status {
            process: Process::Failed,
            review: Review::Accepted,
        };
        assert!(f
            .shares
            .apply(&f.cache, "create", None, Some(inconsistent))
            .is_err());
        let share = f.create();
        fs::remove_file(&share.path).unwrap();
        assert!(f
            .shares
            .apply(&f.cache, "update", Some(&share.id), Some(DUE))
            .is_err());
        assert!(!share.path.exists());
        assert!(f
            .shares
            .apply(&f.cache, "update", Some(&share.id), Some(DUE))
            .is_err());
        assert!(f
            .shares
            .apply(&f.cache, "revoke", Some(&share.id), None)
            .unwrap()
            .is_none());
        let next = f.create();
        assert_ne!(share.id, next.id);
        f.shares.clear();
        assert!(!next.path.exists());
    }

    #[test]
    fn refuses_replaced_files_and_symlinked_directories() {
        let f = Fixture::new();
        fs::create_dir_all(&f.cache).unwrap();
        let root = f.cache.join("RunShares");
        symlink(&f.cache, &root).unwrap();
        assert!(f.shares.apply(&f.cache, "create", None, Some(DUE)).is_err());
        fs::remove_file(&root).unwrap();
        let share = f.create();
        fs::remove_file(&share.path).unwrap();
        fs::write(&share.path, "unrelated").unwrap();
        assert!(f
            .shares
            .apply(&f.cache, "update", Some(&share.id), Some(DUE))
            .is_err());
        f.shares.clear();
        assert_eq!(fs::read_to_string(share.path).unwrap(), "unrelated");
    }
}
