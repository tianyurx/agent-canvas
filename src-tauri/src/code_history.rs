//! A private Git branch per local source file. The WebView chooses the original
//! address and an existing commit, never a replacement path or file contents.
use crate::file_history::Revision;

#[derive(serde::Serialize)]
pub(crate) struct Snapshot {
    revision: String,
    exists: bool,
    history: Vec<Revision>,
}

#[cfg(target_os = "macos")]
mod local;
#[cfg(target_os = "macos")]
pub(crate) use local::checkpoint;
#[cfg(not(target_os = "macos"))]
const UNSUPPORTED: &str = "Code Git history and restore are currently available on macOS only.";

#[tauri::command]
pub(crate) async fn code_snapshot(
    app: tauri::AppHandle,
    address: String,
    revision: Option<String>,
) -> Result<Option<Snapshot>, String> {
    #[cfg(target_os = "macos")]
    return local::access(app, move |store, _| {
        local::snapshot(store, &address, revision.as_deref())
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, address, revision);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub(crate) async fn code_compare(
    app: tauri::AppHandle,
    address: String,
    revision: String,
    commit: String,
) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    return local::access(app, move |store, preview| {
        preview.compare(store, &address, &revision, &commit)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, address, revision, commit);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub(crate) async fn code_review_diff(
    app: tauri::AppHandle,
    address: String,
    revision: String,
    commit: String,
) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    return local::access(app, move |store, _| {
        local::review_diff(store, &address, &revision, &commit)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, address, revision, commit);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub(crate) async fn code_restore(
    app: tauri::AppHandle,
    address: String,
    revision: String,
    commit: String,
) -> Result<Snapshot, String> {
    #[cfg(target_os = "macos")]
    return local::access(app, move |store, preview| {
        preview.restore(store, &address, &revision, &commit)
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, address, revision, commit);
        Err(UNSUPPORTED.into())
    }
}
