//! Verify existing, locally editable schedules. Paths originate from the
//! bounded inventory walk. Neither paths nor arbitrary rule text cross into the writer.
use super::{digest, inventory, Engine, Inventory, Receipt, Task};
use crate::{
    schedule_formats,
    text_io::{self, Document},
};
use chrono::Timelike;
use std::{
    fs,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Instant,
};

#[path = "schedule_pause.rs"]
mod batch;
pub(crate) use batch::{pause, undo_pause};
#[path = "schedule_versions.rs"]
mod versions;
pub(crate) use versions::{recover, versions};

const STALE: &str =
    "Schedules changed or cannot be verified. Refresh and review the original task.";
const FAILED: &str = "Change unconfirmed. Inspect the local schedule before retrying.";

pub(super) struct Target {
    path: PathBuf,
    key: String,
    hash: String,
    ready: bool,
    can_pause: bool,
}

// Preserve the existing file mode, allowing owner writes only. Directories and
// files must belong to the user and the entire lookup must be free of symlinks.
fn writable(path: &Path) -> bool {
    let Some(parent) = path.parent() else {
        return false;
    };
    if !text_io::allowed_parent(path) {
        return false;
    }
    let (Ok(folder), Ok(file)) = (fs::symlink_metadata(parent), fs::symlink_metadata(path)) else {
        return false;
    };
    // SAFETY: geteuid has no arguments or side effects.
    let uid = unsafe { libc::geteuid() };
    file.is_file()
        && file.nlink() == 1
        && file.uid() == uid
        && file.mode() & 0o7733 == 0o600
        && folder.is_dir()
        && folder.uid() == uid
        && folder.mode() & 0o022 == 0
}
fn shift(source: &str, raw: &str, key: &str, minutes: u16) -> Option<String> {
    match source {
        "codex" => schedule_formats::codex(raw, key, minutes),
        "claude" | "cowork" => schedule_formats::claude(raw, key, minutes),
        _ => None,
    }
}

pub(super) fn attach(task: &mut Task, path: &Path, key: &str, raw: &str) {
    if !matches!(task.state, "active" | "paused")
        || task.time_zone.is_some()
        || !matches!(task.rule_type, "cron" | "rrule")
        || !super::valid_slug(key)
        || text_io::validate(raw).is_err()
        || !writable(path)
    {
        return;
    }
    task.target = Some(Target {
        path: path.to_owned(),
        key: key.to_owned(),
        hash: digest(raw.as_bytes()),
        ready: task.state == "active" && shift(task.source, raw, key, 5).is_some(),
        can_pause: task.state == "active"
            && schedule_formats::set_active(task.source, raw, key, false)
                .is_some_and(|s| text_io::validate(&s).is_ok()),
    });
}

pub(super) fn bind(data: &mut Inventory) {
    // The client warns about unavailable OS estimates and compares all known
    // starts. Incomplete agent sources still prevent writes. Bind the ticket
    // to the whole projection so a change to any local time invalidates it.
    let system = |id: &str| matches!(id, "launchd" | "crontab");
    if data
        .sources
        .iter()
        .any(|s| !system(s.id) && matches!(s.status, "partial" | "unavailable"))
        || data
            .tasks
            .iter()
            .any(|t| !system(t.source) && t.state == "unknown")
    {
        return;
    }
    let Ok(bytes) = serde_json::to_vec(&*data) else {
        return;
    };
    let view = digest(&bytes);
    for task in &mut data.tasks {
        if let Some(t) = task.target.as_ref() {
            let location = digest(t.path.as_os_str().as_encoded_bytes());
            let revision = |operation: &str| {
                digest(
                    format!("{operation}\0{view}\0{location}\0{}\0{}", task.id, t.hash).as_bytes(),
                )
            };
            task.revision = t.ready.then(|| revision("schedule-v1"));
            task.pause_revision = t.can_pause.then(|| revision("schedule-pause-v1"));
        }
    }
}

impl Target {
    fn read(&self) -> Result<Document, String> {
        if !writable(&self.path) {
            return Err(STALE.into());
        }
        let mut remaining = super::TASK_BYTES;
        let text = super::read(&self.path, super::TASK_BYTES, &mut remaining).map_err(|_| STALE)?;
        if digest(text.as_bytes()) != self.hash {
            return Err(STALE.into());
        }
        Ok(Document { exists: true, text })
    }

    fn replace(
        &self,
        engine: &Engine,
        id: &str,
        before: &Document,
        text: String,
    ) -> Result<Inventory, String> {
        let after = Document { exists: true, text };
        let data = inventory(engine);
        let task = data.tasks.iter().find(|t| t.id == id).ok_or(STALE)?;
        let found = locate(&data, id)?;
        if found.path != self.path || found.hash != self.hash {
            return Err(STALE.into());
        }
        let archive = versions::field(engine, self, task, true)?;
        let clock = |s: &str| schedule_formats::clock_value(task.source, s, &self.key).ok_or(STALE);
        let saved = clock(&after.text)?;
        archive.record(&clock(&before.text)?, "baseline")?;
        let hash = digest(after.text.as_bytes());
        let mut result = None;
        text_io::publish_schedule(&self.path, before, &after, || {
            let updated = inventory(engine);
            let found = locate(&updated, id)?;
            if found.path != self.path || found.hash != hash || found.read()? != after {
                return Err(FAILED.into());
            }
            archive.record(&saved, "edit")?;
            result = Some(updated);
            Ok(())
        })
        .map_err(|_| FAILED)?;
        result.ok_or_else(|| FAILED.to_owned())
    }
}
fn locate<'a>(data: &'a Inventory, id: &str) -> Result<&'a Target, String> {
    let task = data.tasks.iter().find(|task| task.id == id).ok_or(STALE)?;
    if !data
        .sources
        .iter()
        .any(|s| s.id == task.source && s.status == "ok")
    {
        return Err(STALE.into());
    }
    task.target.as_ref().ok_or_else(|| STALE.to_owned())
}

// Keep a bounded inverse edit in memory, never a second copy of a task manifest.
struct Ticket {
    token: String,
    id: String,
    path: PathBuf,
    saved: String,
    original: String,
    bytes: std::ops::Range<usize>,
    previous: String,
    issued: Instant,
}
impl Ticket {
    fn new(id: &str, path: &Path, old: &str, new: &str) -> Result<Self, String> {
        let start = old
            .bytes()
            .zip(new.bytes())
            .take_while(|(a, b)| a == b)
            .count();
        let end = old
            .bytes()
            .rev()
            .take(old.len() - start)
            .zip(new.bytes().rev().take(new.len() - start))
            .take_while(|(a, b)| a == b)
            .count();
        let prior = old.get(start..old.len() - end).ok_or(STALE)?;
        if old == new || prior.len() > 512 || !prior.is_ascii() {
            return Err(STALE.into());
        }
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            id: id.to_owned(),
            path: path.to_owned(),
            saved: digest(new.as_bytes()),
            original: digest(old.as_bytes()),
            bytes: start..new.len() - end,
            previous: prior.to_owned(),
            issued: Instant::now(),
        })
    }
}

fn start_minutes(task: &Task) -> Option<u16> {
    let (hour, minute) = if task.rule_type == "cron" {
        let mut fields = task.rule.split_whitespace();
        let m = fields.next()?;
        (fields.next()?, m)
    } else {
        let field = |name: &str| task.rule.split(';').find_map(|v| v.strip_prefix(name));
        (field("BYHOUR=")?, field("BYMINUTE=")?)
    };
    hour.parse::<u16>()
        .ok()?
        .checked_mul(60)?
        .checked_add(minute.parse().ok()?)
}
static LAST: Mutex<Option<Ticket>> = Mutex::new(None);
pub(crate) fn apply(
    engine: &Engine,
    id: &str,
    revision: &str,
    minutes: u16,
) -> Result<Receipt, String> {
    let mut latest = LAST.lock().map_err(|_| FAILED)?;
    let now = chrono::Local::now();
    let clock = (now.hour() * 60 + now.minute()) as u16;
    change(engine, id, revision, minutes, clock, &mut latest)
}

fn change(
    engine: &Engine,
    id: &str,
    revision: &str,
    minutes: u16,
    clock: u16,
    latest: &mut Option<Ticket>,
) -> Result<Receipt, String> {
    if revision.len() != 64 || id.len() != 64 {
        return Err(STALE.into());
    }
    let current = inventory(engine);
    let task = current
        .tasks
        .iter()
        .find(|t| t.id == id && t.revision.as_deref() == Some(revision))
        .ok_or(STALE)?;
    let target = locate(&current, id)?;
    let before = target.read()?;
    let text = shift(task.source, &before.text, &target.key, minutes).ok_or(STALE)?;
    let start = start_minutes(task).ok_or(STALE)?;
    // Do not add a second run after today's original time or race an imminent run.
    if clock.saturating_add(1) >= start && clock <= start + minutes {
        return Err(STALE.into());
    }
    let ticket = Ticket::new(id, &target.path, &before.text, &text)?;
    let inventory = target.replace(engine, id, &before, text)?;
    let undo = ticket.token.clone();
    *latest = Some(ticket);
    Ok(Receipt { inventory, undo })
}

pub(crate) fn undo(engine: &Engine, token: &str) -> Result<Inventory, String> {
    let mut latest = LAST.lock().map_err(|_| FAILED)?;
    restore(engine, token, &mut latest)
}
fn restore(engine: &Engine, token: &str, latest: &mut Option<Ticket>) -> Result<Inventory, String> {
    let undo = latest
        .as_ref()
        .filter(|t| t.token == token && t.issued.elapsed().as_secs() < 600)
        .ok_or(STALE)?;
    let current = inventory(engine);
    let target = locate(&current, &undo.id)?;
    if target.path != undo.path || target.hash != undo.saved {
        return Err(STALE.into());
    }
    let before = target.read()?;
    let mut text = before.text.clone();
    text.replace_range(undo.bytes.clone(), &undo.previous);
    if digest(text.as_bytes()) != undo.original {
        return Err(STALE.into());
    }
    let result = target.replace(engine, &undo.id, &before, text)?;
    *latest = None;
    Ok(result)
}

#[cfg(test)]
#[path = "tests/schedule_edit.rs"]
mod tests;
