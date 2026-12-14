use super::Snapshot;
use crate::{
    agent_files::{digest, hex},
    file_history::History,
    text_io::{self, Document},
};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::ErrorKind,
    os::unix::fs::MetadataExt,
    path::Path,
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::Manager;

const INVALID: &str = "Choose a local UTF-8 source file up to 256 KiB without links or hidden, sensitive or dependency paths.";
const CHANGED: &str = "The source file or its folder changed. Refresh history and compare again.";
const UNTRACKED: &str =
    "No Git history for a file at this location. Check the file and its parent folder.";
const REVIEW: &str = "Compare this revision with the current file before restoring it.";
const UNAVAILABLE: &str = "Cannot access local code history.";

// Keep only a digest of the last preview. A restore consumes it, and a
// different address, disk revision, commit or target text cannot reuse it.
#[derive(Default)]
pub(super) struct Preview(Option<String>);

static SESSION: Mutex<Preview> = Mutex::new(Preview(None));

fn store(app: &tauri::AppHandle) -> Result<History, String> {
    let directory = app.path().app_local_data_dir().map_err(|_| UNAVAILABLE)?;
    history_at(&directory)
}

fn history_at(directory: &Path) -> Result<History, String> {
    let root = directory.join("CodeHistory.git");
    if crate::ui_smoke() || !text_io::allowed_parent(&root) {
        return Err(UNAVAILABLE.into());
    }
    Ok(History::new(root))
}

pub(super) async fn access<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&History, &mut Preview) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut preview = SESSION.lock().map_err(|_| UNAVAILABLE)?;
        operation(&store(&app)?, &mut preview)
    })
    .await
    .map_err(|_| UNAVAILABLE.to_owned())?
}

pub(crate) fn checkpoint(app: &tauri::AppHandle, address: &str) -> Result<(), String> {
    let _guard = SESSION.lock().map_err(|_| UNAVAILABLE)?;
    before_launch(&store(app)?, address)
}

fn before_launch(store: &History, address: &str) -> Result<(), String> {
    let file = Source::open(address)?;
    if !file.doc.exists {
        return Err(CHANGED.into());
    }
    file.save(store)?;
    file.recheck().map(|_| ())
}

struct Source<'a> {
    address: &'a str,
    parent: File,
    id: String,
    doc: Document,
    revision: String,
    changed: Option<(i64, i64)>,
}

// macOS can add UF_TRACKED and advance ctime after an editor closes a
// file. Keep the exact change time for writes, separate from read-only
// history and comparison freshness.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Generation {
    identity: (u64, u64),
    access: (u32, u32, u32, u32),
    modified: (i64, i64),
    changed: (i64, i64),
}

fn fingerprint(path: &Path) -> Result<Option<Generation>, String> {
    match path.symlink_metadata() {
        Ok(m) => {
            let flags = std::os::macos::fs::MetadataExt::st_flags(&m) & !libc::UF_TRACKED;
            Ok(Some(Generation {
                identity: (m.dev(), m.ino()),
                access: (m.mode(), m.uid(), m.gid(), flags),
                modified: (m.mtime(), m.mtime_nsec()),
                changed: (m.ctime(), m.ctime_nsec()),
            }))
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(_) => Err(INVALID.into()),
    }
}

fn key(address: &str, parent: &Metadata) -> Result<String, String> {
    let created = parent
        .created()
        .map_err(|_| INVALID)?
        .duration_since(UNIX_EPOCH)
        .map_err(|_| INVALID)?
        .as_nanos();
    Ok(digest(
        format!(
            "canvas-code:{}:{}:{created}:{address}",
            parent.dev(),
            parent.ino()
        )
        .as_bytes(),
    ))
}

impl<'a> Source<'a> {
    fn open(address: &'a str) -> Result<Self, String> {
        let path = Path::new(address);
        if !crate::code_editor::history_path(path) {
            return Err(INVALID.into());
        }
        let parent = text_io::open_read(path.parent().ok_or(INVALID)?).map_err(|_| INVALID)?;
        let meta = parent.metadata().map_err(|_| INVALID)?;
        if !meta.is_dir() {
            return Err(INVALID.into());
        }
        // Keep the original directory open across a restore. A new directory
        // at the same pathname has no authority over the older branch.
        let id = key(address, &meta)?;
        let generation = fingerprint(path)?;
        let doc = text_io::read_code(path)?;
        let current = path
            .parent()
            .ok_or(INVALID)?
            .symlink_metadata()
            .map_err(|_| CHANGED)?;
        if (current.dev(), current.ino()) != (meta.dev(), meta.ino())
            || generation.is_some() != doc.exists
            || fingerprint(path)? != generation
        {
            return Err(CHANGED.into());
        }
        let mut hash = Sha256::new();
        hash.update(&id);
        let observed = generation.map(|g| (g.identity, g.access, g.modified));
        hash.update(format!("{observed:?}"));
        hash.update(doc.text.as_bytes());
        let revision = hex(&hash.finalize());
        Ok(Self {
            address,
            parent,
            id,
            doc,
            revision,
            changed: generation.map(|g| g.changed),
        })
    }

    fn recheck(&self) -> Result<Self, String> {
        let current = Self::open(self.address)?;
        if current.revision != self.revision {
            return Err(CHANGED.into());
        }
        Ok(current)
    }

    fn save(&self, store: &History) -> Result<Snapshot, String> {
        let mut history = store.list(&self.id)?;
        let kind = if !self.doc.exists {
            if !history.iter().any(|r| r.kind != "missing") {
                return Err(UNTRACKED.into());
            }
            "missing"
        } else if history.is_empty() {
            "baseline"
        } else {
            "external"
        };
        let parent = history.first().map(|r| r.id.as_str());
        let tip = store.record_at(&self.id, &self.doc.text, kind, Some(parent))?;
        if parent != Some(tip.as_str()) {
            history = store.list(&self.id)?;
            if history.first().is_none_or(|r| r.id != tip) {
                return Err(CHANGED.into());
            }
        }
        Ok(Snapshot {
            revision: self.revision.clone(),
            exists: self.doc.exists,
            history,
        })
    }

    fn target(&self, store: &History, revision: &str, commit: &str) -> Result<Document, String> {
        if self.revision != revision {
            return Err(CHANGED.into());
        }
        if !store
            .list(&self.id)?
            .iter()
            .any(|r| r.id == commit && r.kind != "missing")
        {
            return Err("Select an available revision containing a file.".into());
        }
        let text = store.read(&self.id, commit)?;
        text_io::validate(&text).map_err(|_| INVALID)?;
        Ok(Document { text, exists: true })
    }
}

pub(super) fn snapshot(
    store: &History,
    address: &str,
    previous: Option<&str>,
) -> Result<Option<Snapshot>, String> {
    let source = Source::open(address)?;
    // Content and metadata are checked even when an editor saves in place.
    // Idle polls need no Git subprocess, log or history content.
    if previous == Some(&source.revision) {
        return Ok(None);
    }
    source.save(store).map(Some)
}

// Viewing a change is not consent to overwrite it. Leave the restore
// preview alone and compare in chronological order, even after a deletion.
pub(super) fn review_diff(
    store: &History,
    address: &str,
    revision: &str,
    commit: &str,
) -> Result<String, String> {
    let source = Source::open(address)?;
    let baseline = source.target(store, revision, commit)?;
    let diff = store.diff(&baseline.text, &source.doc.text)?;
    source.recheck()?;
    Ok(diff)
}

fn review_key(source: &Source<'_>, commit: &str, next: &Document) -> String {
    let revision = &source.revision;
    let changed = source.changed;
    digest(
        format!(
            "{revision}:{changed:?}:{commit}:{}",
            digest(next.text.as_bytes())
        )
        .as_bytes(),
    )
}

impl Preview {
    pub(super) fn compare(
        &mut self,
        store: &History,
        address: &str,
        revision: &str,
        commit: &str,
    ) -> Result<String, String> {
        self.0 = None;
        let source = Source::open(address)?;
        let next = source.target(store, revision, commit)?;
        let mut diff = store.diff(&source.doc.text, &next.text)?;
        if !source.doc.exists {
            diff.insert_str(0, "Create file\n");
        }
        let checked = source.recheck()?;
        if !diff.is_empty() {
            self.0 = Some(review_key(&checked, commit, &next));
        }
        Ok(diff)
    }

    pub(super) fn restore(
        &mut self,
        store: &History,
        address: &str,
        revision: &str,
        commit: &str,
    ) -> Result<Snapshot, String> {
        let preview = self.0.take().ok_or(REVIEW)?;
        let source = Source::open(address)?;
        let next = source.target(store, revision, commit)?;
        if preview != review_key(&source, commit, &next) || source.doc == next {
            return Err(REVIEW.into());
        }
        // Checkpoint the displacement first. Publish atomically with rollback
        // if the Git commit fails, and never recreate a missing parent.
        let prior = source.save(store)?;
        let expected = prior.history.first().ok_or(CHANGED)?;
        if source.recheck()?.changed != source.changed {
            return Err(CHANGED.into());
        }
        text_io::publish_code(
            Path::new(address),
            &source.parent,
            &source.doc,
            &next,
            || {
                let written = Source::open(address)?;
                if written.id != source.id || written.doc != next {
                    return Err(CHANGED.into());
                }
                store
                    .record_at(&source.id, &next.text, "restore", Some(Some(&expected.id)))
                    .map(|_| ())
            },
        )?;
        let written = Source::open(address)?;
        if written.id != source.id || written.doc != next {
            return Err(CHANGED.into());
        }
        Ok(Snapshot {
            revision: written.revision,
            exists: true,
            history: store.list(&written.id)?,
        })
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
