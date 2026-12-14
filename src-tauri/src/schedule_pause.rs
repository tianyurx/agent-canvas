//! A reviewed pause mutates only pre-existing on/off flags. Files shared by
//! multiple rows are parsed together and published once. Undo is bound to the
//! exact bytes written by the latest successful batch, with no retained prompts.
use super::{
    inventory, locate, schedule_formats, text_io, writable, Document, Engine, Instant, Inventory,
    Mutex, PathBuf, Receipt, STALE,
};
use crate::schedules::{digest, PauseTarget};
use std::collections::{BTreeMap, HashSet};

const UNCONFIRMED: &str = "Change unconfirmed. Refresh and inspect the original schedules and any .canvas-*.tmp backups before retrying.";
const MAX_TARGETS: usize = 30;

struct FileChange {
    ids: Vec<String>,
    before: Document,
    after: Document,
}
type Changes = BTreeMap<PathBuf, FileChange>;

struct Proof {
    ids: Vec<String>,
    saved: String,
    original: String,
}
struct Batch {
    token: String,
    issued: Instant,
    files: BTreeMap<PathBuf, Proof>,
}
static LAST_PAUSE: Mutex<Option<Batch>> = Mutex::new(None);

pub(crate) fn pause(engine: &Engine, targets: &[PauseTarget]) -> Result<Receipt, String> {
    let mut latest = LAST_PAUSE.lock().map_err(|_| UNCONFIRMED)?;
    apply_batch(engine, targets, &mut latest)
}
pub(crate) fn undo_pause(engine: &Engine, token: &str) -> Result<Inventory, String> {
    let mut latest = LAST_PAUSE.lock().map_err(|_| UNCONFIRMED)?;
    restore_batch(engine, token, &mut latest)
}

fn apply_batch(
    engine: &Engine,
    targets: &[PauseTarget],
    latest: &mut Option<Batch>,
) -> Result<Receipt, String> {
    let mut seen = HashSet::new();
    if !(1..=MAX_TARGETS).contains(&targets.len())
        || targets
            .iter()
            .any(|t| t.id.len() != 64 || t.revision.len() != 64 || !seen.insert(&t.id))
    {
        return Err(STALE.into());
    }
    let data = inventory(engine);
    let mut changes = Changes::new();
    for request in targets {
        let task = data
            .tasks
            .iter()
            .find(|t| t.id == request.id && t.pause_revision.as_deref() == Some(&request.revision))
            .ok_or(STALE)?;
        prepare(&data, task, false, &mut changes)?;
    }
    let inventory = commit(engine, &changes, "paused")?;
    let token = uuid::Uuid::new_v4().to_string();
    *latest = Some(Batch {
        issued: Instant::now(),
        token: token.clone(),
        files: changes
            .into_iter()
            .map(|(path, file)| {
                (
                    path,
                    Proof {
                        ids: file.ids,
                        saved: digest(file.after.text.as_bytes()),
                        original: digest(file.before.text.as_bytes()),
                    },
                )
            })
            .collect(),
    });
    Ok(Receipt {
        inventory,
        undo: token,
    })
}

fn restore_batch(
    engine: &Engine,
    token: &str,
    latest: &mut Option<Batch>,
) -> Result<Inventory, String> {
    let batch = latest
        .as_ref()
        .filter(|b| b.token == token && b.issued.elapsed().as_secs() < 600)
        .ok_or(STALE)?;
    let data = inventory(engine);
    let mut changes = Changes::new();
    for (path, proof) in &batch.files {
        for id in &proof.ids {
            let task = data
                .tasks
                .iter()
                .find(|t| t.id == *id && t.state == "paused")
                .ok_or(STALE)?;
            let target = locate(&data, id)?;
            if &target.path != path || target.hash != proof.saved {
                return Err(STALE.into());
            }
            prepare(&data, task, true, &mut changes)?;
        }
        let file = changes.get(path).ok_or(STALE)?;
        if digest(file.after.text.as_bytes()) != proof.original {
            return Err(STALE.into());
        }
    }
    let restored = commit(engine, &changes, "active")?;
    *latest = None;
    Ok(restored)
}

fn prepare(
    data: &Inventory,
    task: &super::Task,
    active: bool,
    changes: &mut Changes,
) -> Result<(), String> {
    use std::collections::btree_map::Entry;
    let target = locate(data, &task.id)?;
    let file = match changes.entry(target.path.clone()) {
        Entry::Occupied(entry) => entry.into_mut(),
        Entry::Vacant(entry) => {
            let before = target.read()?;
            entry.insert(FileChange {
                ids: vec![],
                after: Document {
                    exists: true,
                    text: before.text.clone(),
                },
                before,
            })
        }
    };
    file.after.text =
        schedule_formats::set_active(task.source, &file.after.text, &target.key, active)
            .ok_or(STALE)?;
    text_io::validate(&file.after.text).map_err(|_| STALE)?;
    file.ids.push(task.id.clone());
    Ok(())
}

// Keep each displaced file available until every later exchange and the final
// readback succeed. Any failure unwinds through the existing guarded rollback.
// This is not a cross-file transaction against host crashes or competing writes.
fn publish_all(
    files: &[(&PathBuf, &FileChange)],
    verify: &mut dyn FnMut() -> Result<(), String>,
) -> Result<(), String> {
    let Some((&(path, file), rest)) = files.split_first() else {
        return verify();
    };
    if !writable(path) {
        return Err(STALE.into());
    }
    text_io::publish_schedule(path, &file.before, &file.after, || {
        publish_all(rest, verify)
    })
}
pub(super) fn restore_field(
    engine: &Engine,
    data: &Inventory,
    task: &super::Task,
    active: bool,
) -> Result<Inventory, String> {
    let mut changes = Changes::new();
    prepare(data, task, active, &mut changes)?;
    commit(engine, &changes, if active { "active" } else { "paused" })
}
fn commit(engine: &Engine, changes: &Changes, state: &str) -> Result<Inventory, String> {
    let current = inventory(engine);
    let mut archives = vec![];
    for (path, change) in changes {
        for id in &change.ids {
            let target = locate(&current, id)?;
            let task = current.tasks.iter().find(|t| t.id == *id).ok_or(STALE)?;
            if target.path != *path || target.read()? != change.before || task.state == state {
                return Err(STALE.into());
            }
            let archive = super::versions::field(engine, target, task, false)?;

            archives.push(archive);
        }
    }
    use crate::setting_history::Field;
    Field::batch(
        &archives,
        if state == "active" {
            "paused"
        } else {
            "active"
        },
        "baseline",
    )?;
    let files: Vec<_> = changes.iter().collect();
    let mut result = None;
    publish_all(&files, &mut || {
        let updated = inventory(engine);
        for (path, file) in changes {
            let hash = digest(file.after.text.as_bytes());
            for id in &file.ids {
                let target = locate(&updated, id)?;
                if &target.path != path
                    || target.hash != hash
                    || !updated
                        .tasks
                        .iter()
                        .any(|t| t.id == *id && t.state == state)
                {
                    return Err(STALE.into());
                }
            }
            if locate(&updated, &file.ids[0])?.read()? != file.after {
                return Err(STALE.into());
            }
        }
        Field::batch(&archives, state, "edit")?;
        result = Some(updated);
        Ok(())
    })
    .map_err(|_| UNCONFIRMED)?;
    result.ok_or_else(|| UNCONFIRMED.into())
}

#[cfg(test)]
#[path = "tests/schedule_pause.rs"]
mod tests;
