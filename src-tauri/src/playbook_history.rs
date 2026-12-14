//! The Git tip is also the claim for a scheduled run. A stale window cannot launch it.
use crate::{file_history::History, task_history::access};
use serde::Serialize;

#[derive(Serialize)]
pub(crate) struct Snapshot {
    tip: Option<String>,
    data: String,
}
fn key() -> String {
    crate::agent_files::digest(b"canvas-playbooks-v1")
}
fn read(history: &History, commit: Option<String>) -> Result<Snapshot, String> {
    let file = key();
    let tip = match commit {
        Some(id) => Some(id),
        None => history
            .list(&file)?
            .into_iter()
            .next()
            .map(|entry| entry.id),
    };
    let data = match &tip {
        Some(id) => history.read(&file, id)?,
        None => String::from("[]"),
    };
    Ok(Snapshot { tip, data })
}
fn save(history: &History, tip: Option<String>, data: String) -> Result<String, String> {
    crate::text_io::validate(&data)?;
    let rows = serde_json::from_str::<Vec<serde_json::Value>>(&data)
        .map_err(|_| "Invalid playbook library.")?;
    if rows.len() > 8 || rows.iter().any(|item| !item.is_object()) {
        return Err("Invalid playbook library.".into());
    }
    let kind = if tip.is_some() { "edit" } else { "baseline" };
    history.record_at(&key(), &data, kind, Some(tip.as_deref()))
}

#[tauri::command]
pub(crate) async fn playbook_read(
    app: tauri::AppHandle,
    commit: Option<String>,
) -> Result<Snapshot, String> {
    access(app, move |history| read(history, commit)).await
}
#[tauri::command]
pub(crate) async fn playbook_save(
    app: tauri::AppHandle,
    tip: Option<String>,
    data: String,
) -> Result<String, String> {
    access(app, move |history| save(history, tip, data)).await
}
#[tauri::command]
pub(crate) async fn playbook_history(
    app: tauri::AppHandle,
) -> Result<Vec<crate::file_history::Revision>, String> {
    access(app, |history| history.list(&key())).await
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn competing_claims_and_history_reads() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let history = History::new(dir.join("TaskHistory.git"));
        assert_eq!(read(&history, None).unwrap().data, "[]");
        let first = save(&history, None, r#"[{"id":"a"}]"#.to_string()).unwrap();
        assert!(save(&history, None, "[]".into()).is_err());
        let latest = save(&history, Some(first.clone()), "[]".into()).unwrap();
        assert!(save(&history, Some(first.clone()), "[]".into()).is_err());
        assert_ne!(read(&history, Some(first)).unwrap().data, "[]");
        assert_eq!(read(&history, None).unwrap().tip, Some(latest.clone()));
        assert!(save(&history, Some(latest), "[1]".into()).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
