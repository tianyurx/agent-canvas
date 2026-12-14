//! A single private branch for Canvas notes, skills and work preferences.
//! Its repository is separate so the user can erase all copies without touching tasks or files.
use crate::file_history::{History, Revision};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::PathBuf};

const INVALID: &str = "Invalid memory version.";
const STALE: &str = "Memory history changed elsewhere. Refresh and review the latest version.";

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Notes {
    memory: String,
    skills: Vec<Skill>,
    #[serde(skip_serializing_if = "Option::is_none")]
    work_style: Option<Style>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Skill {
    id: String,
    name: String,
    instructions: String,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Style {
    purpose: String,
    priority: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Change {
    expected: Option<String>,
    before: Option<Notes>,
    legacy: Vec<Notes>,
    next: Option<Notes>,
    restore: bool,
    source: Option<String>,
}

fn key() -> String {
    crate::agent_files::digest(b"canvas.assistant.memory.v1")
}

fn text(value: &str, limit: usize) -> bool {
    value.encode_utf16().count() <= limit && crate::text_io::validate(value).is_ok()
}

impl Notes {
    fn encode(&self) -> Result<String, String> {
        if !text(&self.memory, 3000)
            || self.skills.len() > 8
            || self.work_style.as_ref().is_some_and(|style| {
                !text(&style.purpose, 360)
                    || !matches!(style.priority.as_str(), "" | "balanced" | "speed" | "cost")
            })
        {
            return Err(INVALID.into());
        }
        let mut ids = HashSet::new();
        let mut names = HashSet::from([
            "troubleshoot canvas".to_owned(),
            "compare models".to_owned(),
            "draft a code fix".to_owned(),
        ]);
        for skill in &self.skills {
            let valid_id = skill.id.strip_prefix("custom-").is_some_and(|id| {
                (1..=64).contains(&id.len())
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            });
            let name = skill.name.split_whitespace().collect::<Vec<_>>().join(" ");
            if !valid_id
                || !ids.insert(&skill.id)
                || name.is_empty()
                || !text(&skill.name, 48)
                || skill.name.contains(['\r', '\n'])
                || !names.insert(name.to_lowercase())
                || !text(&skill.instructions, 1500)
                || skill.instructions.trim().is_empty()
            {
                return Err(INVALID.into());
            }
        }
        serde_json::to_string_pretty(self).map_err(|_| INVALID.into())
    }
}

struct Archive {
    root: PathBuf,
    git: History,
}

impl Archive {
    fn check_tip(&self, expected: Option<&str>) -> Result<(), String> {
        let versions = self.git.list(&key())?;
        if versions.first().map(|v| v.id.as_str()) != expected {
            return Err(STALE.into());
        }
        Ok(())
    }

    fn revision(&self, commit: &str) -> Result<Option<Notes>, String> {
        let data = self.git.read(&key(), commit)?;
        if data.is_empty() {
            return Ok(None); // A recorded clear.
        }
        let notes: Notes = serde_json::from_str(&data).map_err(|_| INVALID)?;
        notes.encode()?;
        Ok(Some(notes))
    }

    fn record(&self, change: Change) -> Result<String, String> {
        if change.legacy.len() > 10 {
            return Err(INVALID.into());
        }
        let before = change.before.as_ref().map(Notes::encode).transpose()?;
        let next = change.next.as_ref().map(Notes::encode).transpose()?;
        if let Some(commit) = change.source {
            let selected = self.revision(&commit)?.unwrap_or(Notes {
                memory: String::new(),
                skills: vec![],
                work_style: None,
            });
            if !change.restore || Some(&selected) != change.next.as_ref() {
                return Err("Review the selected memory version again.".into());
            }
        }
        let file = key();
        let mut tip = change.expected;
        // Import pre-Git quick revisions oldest first. Never put the entire cache in a snapshot.
        let legacy: Vec<_> = change
            .legacy
            .iter()
            .map(Notes::encode)
            .collect::<Result<_, _>>()?;
        for data in legacy.into_iter().chain(before) {
            let kind = if tip.is_none() {
                "baseline"
            } else {
                "external"
            };
            tip = Some(
                self.git
                    .record_at(&file, &data, kind, Some(tip.as_deref()))?,
            );
        }
        if change.before.is_none() && tip.is_some() {
            tip = Some(
                self.git
                    .record_at(&file, "", "missing", Some(tip.as_deref()))?,
            );
        }
        let kind = if next.is_none() {
            "missing"
        } else if change.restore {
            "restore"
        } else if tip.is_none() {
            "baseline"
        } else {
            "edit"
        };
        self.git.record_at(
            &file,
            next.as_deref().unwrap_or(""),
            kind,
            Some(tip.as_deref()),
        )
    }

    fn erase(&self, expected: Option<&str>) -> Result<(), String> {
        // list() validates the private, fixed repository and rejects links/foreign configs.
        self.check_tip(expected)?;
        // Even a failed first commit may have left unreferenced objects.
        if self
            .root
            .try_exists()
            .map_err(|_| "Cannot inspect memory history.")?
        {
            std::fs::remove_dir_all(&self.root)
                .map_err(|_| "Could not erase the memory Git archive. Check folder access.")?;
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn archive_at(directory: &std::path::Path) -> Result<Archive, String> {
    let root = directory.join("MemoryHistory.git");
    if crate::ui_smoke() {
        let fixture = std::env::current_dir().map_err(|_| "Missing memory fixture.")?;
        if !fixture
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|s| s.starts_with("canvas-platform-"))
            || !root.starts_with(&fixture)
        {
            return Err("Use a disposable memory fixture.".into());
        }
    }
    if !crate::text_io::allowed_parent(&root) {
        return Err("Invalid memory history location.".into());
    }
    Ok(Archive {
        git: History::new(root.clone()),
        root,
    })
}

#[cfg(target_os = "macos")]
fn locked<T>(
    directory: &std::path::Path,
    operation: impl FnOnce(&Archive) -> Result<T, String>,
) -> Result<T, String> {
    use std::os::unix::fs::DirBuilderExt;
    let archive = archive_at(directory)?;
    // One advisory lock across processes covers the tip check and all Git commands,
    // including the initial import and the explicit erase of the repository itself.
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(directory)
        .map_err(|_| "Cannot create memory history storage.")?;
    let lock =
        crate::text_io::open_read(directory).map_err(|_| "Cannot open memory history storage.")?;
    lock.lock()
        .map_err(|_| "Cannot lock memory history storage.")?;
    operation(&archive)
}

#[cfg(target_os = "macos")]
async fn access<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&Archive) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let directory = app
            .path()
            .app_local_data_dir()
            .map_err(|_| "Cannot locate memory history.")?;
        locked(&directory, operation)
    })
    .await
    .map_err(|_| "Memory history operation interrupted.".to_owned())?
}

#[cfg(not(target_os = "macos"))]
async fn access<T: Send + 'static>(
    _: tauri::AppHandle,
    _: impl FnOnce(&Archive) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    Err("Memory Git history is currently available on macOS only.".into())
}

#[tauri::command]
pub(crate) async fn memory_history(app: tauri::AppHandle) -> Result<Vec<Revision>, String> {
    access(app, |archive| archive.git.list(&key())).await
}

#[tauri::command]
pub(crate) async fn memory_revision(
    app: tauri::AppHandle,
    commit: String,
) -> Result<Option<Notes>, String> {
    access(app, move |archive| archive.revision(&commit)).await
}

#[tauri::command]
pub(crate) async fn memory_record(app: tauri::AppHandle, change: Change) -> Result<String, String> {
    access(app, move |archive| archive.record(change)).await
}

#[tauri::command]
pub(crate) async fn memory_erase(
    app: tauri::AppHandle,
    expected: Option<String>,
) -> Result<(), String> {
    access(app, move |archive| archive.erase(expected.as_deref())).await
}

#[cfg(test)]
mod tests;
