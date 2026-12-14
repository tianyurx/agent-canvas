//! Recover only fields written by the reviewed local schedule tools. A user
//! selects a known task and an existing Git version, never a path or rule.
use super::*;
use crate::setting_history::{Field, Version};

#[derive(serde::Serialize)]
pub(crate) struct Versions {
    pub name: String,
    pub rule: String,
    pub status: String,
    pub state: Vec<Version>,
    pub time: Vec<Version>,
    pub revision: String,
}

fn key(task: &Task) -> String {
    digest(format!("{}\0{}\0{:?}", task.id, task.name, task.content_key).as_bytes())
}
pub(super) fn field(
    engine: &Engine,
    target: &Target,
    task: &Task,
    clock: bool,
) -> Result<Field, String> {
    Field::new(
        engine,
        &target.path,
        if clock { "clock" } else { "schedule" },
        &key(task),
    )
}
fn evidence(data: &Inventory, task: &Task, target: &Target) -> Result<String, String> {
    if data.sources.iter().any(|s| {
        !matches!(s.id, "launchd" | "crontab") && matches!(s.status, "partial" | "unavailable")
    }) || data
        .tasks
        .iter()
        .any(|t| !matches!(t.source, "launchd" | "crontab") && t.state == "unknown")
    {
        return Err(STALE.into());
    }
    let view = serde_json::to_vec(data).map_err(|_| STALE)?;
    let path = digest(target.path.as_os_str().as_encoded_bytes());
    Ok(digest(
        format!(
            "schedule-restore-v1\0{}\0{path}\0{}\0{}",
            digest(&view),
            task.id,
            target.hash
        )
        .as_bytes(),
    ))
}
pub(crate) fn versions(engine: &Engine, id: &str) -> Result<Versions, String> {
    let data = inventory(engine);
    let target = locate(&data, id)?;
    let task = data.tasks.iter().find(|t| t.id == id).ok_or(STALE)?;
    target.read()?;
    Ok(Versions {
        name: task.name.clone(),
        rule: task.rule.clone(),
        status: task.state.to_string(),
        revision: evidence(&data, task, target)?,
        state: field(engine, target, task, false)?.versions()?,
        time: field(engine, target, task, true)?.versions()?,
    })
}

pub(crate) fn recover(
    engine: &Engine,
    id: &str,
    revision: &str,
    commit: &str,
    clock: bool,
    now: u16,
) -> Result<Inventory, String> {
    let data = inventory(engine);
    let target = locate(&data, id)?;
    let task = data.tasks.iter().find(|t| t.id == id).ok_or(STALE)?;
    if evidence(&data, task, target)? != revision {
        return Err(STALE.into());
    }
    let desired = field(engine, target, task, clock)?.read(commit)?;
    if !clock {
        if desired == task.state {
            return Err(STALE.into());
        }
        return batch::restore_field(engine, &data, task, desired == "active");
    }
    let before = target.read()?;
    let next = schedule_formats::restore_clock(task.source, &before.text, &target.key, &desired)
        .ok_or(STALE)?;
    let start = start_minutes(task).ok_or(STALE)?;
    let (hour, minute) = desired.split_once(':').ok_or(STALE)?;
    let end =
        hour.parse::<u16>().map_err(|_| STALE)? * 60 + minute.parse::<u16>().map_err(|_| STALE)?;
    if start == end || (now.saturating_add(1) >= start.min(end) && now <= start.max(end)) {
        return Err(
            "This change could skip or repeat today's run. Check the schedule later.".into(),
        );
    }
    target.replace(engine, id, &before, next)
}
