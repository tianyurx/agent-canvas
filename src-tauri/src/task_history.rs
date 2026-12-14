//! Local versions of saved task definitions. Never open a linked checkout or artifact.
use crate::file_history::{History, Revision};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::Mutex};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TaskDocument {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    goal: Option<String>,
    refs: Vec<Branch>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    outputs: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    done: Option<bool>,
}

#[derive(Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(deny_unknown_fields)]
struct Branch {
    repository: String,
    branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
}

fn opaque(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn key(id: &str) -> Result<String, String> {
    if !opaque(id) {
        return Err("Invalid task ID.".into());
    }
    Ok(crate::agent_files::digest(
        format!("canvas-task:{id}").as_bytes(),
    ))
}

fn label(s: &str, limit: usize) -> bool {
    !s.is_empty()
        && s.trim() == s
        && s.encode_utf16().count() <= limit
        && !s.contains(char::is_control)
}

impl TaskDocument {
    fn validate(&self) -> Result<(), String> {
        if !label(&self.name, 80)
            || self.goal.as_ref().is_some_and(|s| {
                s.encode_utf16().count() > 500
                    || s.chars()
                        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
            })
            || self.refs.len() > 200
            || self.outputs.len() > 100
        {
            return Err("Invalid task definition.".into());
        }
        let mut refs = HashSet::new();
        for item in &self.refs {
            let valid_repo = item.repository.split_once(':').is_some_and(|(kind, id)| {
                matches!(
                    kind,
                    "project" | "github" | "gitlab" | "gitee" | "bitbucket"
                ) && (1..=100).contains(&id.len())
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            });
            if let Some(url) = &item.origin {
                let (key, slug) = crate::forge::origin(&format!("https://{url}"))
                    .ok_or("Invalid branch origin.")?;
                if key != item.repository || !url.ends_with(&format!("/{slug}")) {
                    return Err("Check the branch origin.".into());
                }
            }
            if !valid_repo
                || !label(&item.branch, 1024)
                || item.branch.contains([':', '\\'])
                || item
                    .branch
                    .split('/')
                    .any(|part| matches!(part, "" | "." | ".."))
                || !refs.insert((&item.repository, &item.branch))
            {
                return Err("Invalid task branch link.".into());
            }
        }
        let mut outputs = HashSet::new();
        if self
            .outputs
            .iter()
            .any(|id| !id.strip_prefix("artifact:").is_some_and(opaque) || !outputs.insert(id))
        {
            return Err("Invalid task artifact link.".into());
        }
        Ok(())
    }
}

fn record(history: &History, task: &TaskDocument) -> Result<String, String> {
    let file = key(&task.id)?;
    task.validate()?;
    let text = serde_json::to_string(task).map_err(|_| "Cannot encode task definition.")?;
    let versions = history.list(&file)?;
    let tip = versions.first().map(|v| v.id.as_str());
    let kind = if tip.is_none() { "baseline" } else { "edit" };
    history.record_at(&file, &text, kind, Some(tip))
}

fn revision(history: &History, id: &str, commit: &str) -> Result<TaskDocument, String> {
    let text = history.read(&key(id)?, commit)?;
    let task: TaskDocument =
        serde_json::from_str(&text).map_err(|_| "Invalid saved task definition.")?;
    if task.id != id {
        return Err("Task ID changed in history.".into());
    }
    task.validate()?;
    Ok(task)
}

// One recoverable list in TaskHistory.git. Pin the exact pre-removal commit
// even if that task is restored and edited again in a different window.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Archived {
    id: String,
    commit: String,
}

#[derive(Default)]
struct Directory {
    tip: Option<String>,
    items: Vec<Archived>,
}

impl Directory {
    const INVALID: &str = "Cannot verify the deleted task list.";

    fn key() -> String {
        crate::agent_files::digest(b"canvas-archived-tasks-v1")
    }

    fn read(history: &History) -> Result<Self, String> {
        let file = Self::key();
        let Some(tip) = history.list(&file)?.into_iter().next() else {
            return Ok(Self::default());
        };
        let text = history.read(&file, &tip.id)?;
        let items: Vec<Archived> = serde_json::from_str(&text).map_err(|_| Self::INVALID)?;
        let mut seen = HashSet::new();
        if items.iter().any(|item| {
            !opaque(&item.id)
                || !seen.insert(&item.id)
                || item.commit.len() != 40
                || !item
                    .commit
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        }) {
            return Err(Self::INVALID.into());
        }
        Ok(Self {
            tip: Some(tip.id),
            items,
        })
    }

    fn save(self, history: &History) -> Result<(), String> {
        let text = serde_json::to_string(&self.items).map_err(|_| Self::INVALID)?;
        crate::text_io::validate(&text)
            .map_err(|_| "The deleted task list reached 256 KiB. Keep this task in the library.")?;
        let kind = if self.tip.is_none() {
            "baseline"
        } else {
            "edit"
        };
        history.record_at(&Self::key(), &text, kind, Some(self.tip.as_deref()))?;
        Ok(())
    }
}

fn archive(history: &History, task: &TaskDocument) -> Result<String, String> {
    let mut directory = Directory::read(history)?;
    let commit = record(history, task)?;
    directory.items.retain(|item| item.id != task.id);
    directory.items.insert(
        0,
        Archived {
            id: task.id.clone(),
            commit: commit.clone(),
        },
    );
    directory.save(history)?;
    Ok(commit)
}

fn archived(history: &History) -> Result<Vec<TaskDocument>, String> {
    Directory::read(history)?
        .items
        .into_iter()
        .map(|item| revision(history, &item.id, &item.commit))
        .collect()
}

#[cfg(target_os = "macos")]
fn store(app: &tauri::AppHandle) -> Result<History, String> {
    use tauri::Manager;
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Cannot locate task history.")?;
    history_at(&directory)
}

#[cfg(target_os = "macos")]
fn history_at(directory: &std::path::Path) -> Result<History, String> {
    let root = directory.join("TaskHistory.git");
    // A diagnostic WebView must never append to the real task archive.
    if crate::ui_smoke() {
        let fixture = std::env::current_dir().map_err(|_| "Missing task fixture.")?;
        if !fixture
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("canvas-platform-"))
            || !root.starts_with(&fixture)
        {
            return Err("Use a disposable task fixture.".into());
        }
    }
    if !crate::text_io::allowed_parent(&root) {
        return Err("Invalid task history location.".into());
    }
    Ok(History::new(root))
}

#[cfg(not(target_os = "macos"))]
fn store(_: &tauri::AppHandle) -> Result<History, String> {
    Err("Task Git history is currently available on macOS only.".into())
}

pub(crate) async fn access<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&History) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    // Serialize the first initialization across tasks. Git update-ref also checks
    // the expected parent if another instance races this process.
    static ACCESS: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ACCESS
            .lock()
            .map_err(|_| "Restart Canvas to use task history.")?;
        operation(&store(&app)?)
    })
    .await
    .map_err(|_| "Task history operation interrupted.".to_string())?
}

#[tauri::command]
pub(crate) async fn task_record(
    app: tauri::AppHandle,
    task: TaskDocument,
) -> Result<String, String> {
    access(app, move |history| record(history, &task)).await
}

#[tauri::command]
pub(crate) async fn task_archive(
    app: tauri::AppHandle,
    task: TaskDocument,
) -> Result<String, String> {
    access(app, move |history| archive(history, &task)).await
}

#[tauri::command]
pub(crate) async fn archived_tasks(app: tauri::AppHandle) -> Result<Vec<TaskDocument>, String> {
    access(app, archived).await
}

#[tauri::command]
pub(crate) async fn task_history(
    app: tauri::AppHandle,
    id: String,
) -> Result<Vec<Revision>, String> {
    access(app, move |history| history.list(&key(&id)?)).await
}

#[tauri::command]
pub(crate) async fn task_revision(
    app: tauri::AppHandle,
    id: String,
    commit: String,
) -> Result<TaskDocument, String> {
    access(app, move |history| revision(history, &id, &commit)).await
}

#[cfg(test)]
mod tests;
