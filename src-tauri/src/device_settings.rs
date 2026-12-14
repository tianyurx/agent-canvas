//! Non-secret, device-only preferences use an independent branch of the local
//! task archive. The webview cannot supply a repository path, ref or Git command.
use crate::file_history::{History, Revision};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Default, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preferences {
    hide_grid: bool,
    high_contrast: bool,
    models: BTreeMap<String, String>,
}

#[derive(Serialize)]
pub(crate) struct Snapshot {
    values: Preferences,
    versions: Vec<Revision>,
}

const INVALID: &str = "Check the saved model IDs in device settings.";

fn key() -> String {
    crate::agent_files::digest(b"canvas-device-settings-v1")
}

impl Preferences {
    fn check(&self) -> Result<(), String> {
        for (tool, model) in &self.models {
            if model == "@auto" && matches!(tool.as_str(), "codex" | "claude") {
                continue;
            }
            if !matches!(tool.as_str(), "codex" | "claude" | "ollama" | "pi" | "muse")
                || model.len() > 128
                || !model
                    .as_bytes()
                    .first()
                    .is_some_and(u8::is_ascii_alphanumeric)
                || !model
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._:/@+-".contains(&c))
                || ["sk-", "ghp_", "github_pat_", "https:", "http:"]
                    .iter()
                    .any(|p| model.to_ascii_lowercase().starts_with(p))
            {
                return Err(INVALID.into());
            }
        }
        Ok(())
    }
}

fn lookup(history: &History, id: &str) -> Result<Preferences, String> {
    let value: Preferences =
        serde_json::from_str(&history.read(&key(), id)?).map_err(|_| INVALID)?;
    value.check()?;
    Ok(value)
}

fn snapshot(history: &History, revision: Option<&str>) -> Result<Snapshot, String> {
    let versions = history.list(&key())?;
    let values = match revision.or_else(|| versions.first().map(|r| r.id.as_str())) {
        Some(id) => lookup(history, id)?,
        None => Preferences::default(),
    };
    Ok(Snapshot { values, versions })
}

fn save(
    history: &History,
    values: Preferences,
    expected: Option<&str>,
    restore: Option<&str>,
) -> Result<Snapshot, String> {
    values.check()?;
    if let Some(id) = restore {
        if lookup(history, id)? != values {
            return Err("The selected revision does not match this preview.".into());
        }
    }
    let text = serde_json::to_string(&values).map_err(|_| INVALID)?;
    let kind = if restore.is_some() {
        "restore"
    } else if expected.is_some() {
        "edit"
    } else {
        "baseline"
    };
    // A missing tip is also a precondition. Reset to the built-in preferences
    // explicitly, so failed first writes cannot strand a phantom baseline.
    let saved = history.record_at(&key(), &text, kind, Some(expected))?;
    let current = snapshot(history, None)?;
    if current.versions.first().map(|r| &r.id) != Some(&saved) || current.values != values {
        return Err("Device settings changed. Reload before editing.".into());
    }
    Ok(current)
}

#[tauri::command]
pub(crate) async fn device_settings(
    app: tauri::AppHandle,
    revision: Option<String>,
) -> Result<Snapshot, String> {
    crate::task_history::access(app, move |history| snapshot(history, revision.as_deref())).await
}

#[tauri::command]
pub(crate) async fn save_device_settings(
    app: tauri::AppHandle,
    values: Preferences,
    expected: Option<String>,
    restore: Option<String>,
) -> Result<Snapshot, String> {
    crate::task_history::access(app, move |history| {
        save(history, values, expected.as_deref(), restore.as_deref())
    })
    .await
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn defaults_reject_credentials_invalid_providers_and_unsupported_modes() {
        for (tool, id) in [
            ("pi", "@auto"),
            ("ollama", "@auto"),
            ("codex", "--help"),
            ("codex", "sk-example"),
            ("claude", "https://example.org"),
            ("other", "a"),
            ("muse", "a\nb"),
        ] {
            assert!(Preferences {
                models: [(tool.to_owned(), id.to_owned())].into(),
                ..Default::default()
            }
            .check()
            .is_err());
        }
        assert!(serde_json::from_str::<Preferences>(
            r#"{"models":{},"hideGrid":false,"highContrast":false,"token":"x"}"#
        )
        .is_err());
    }
    #[test]
    fn git_settings_validate_stale_edits_and_restore_the_exact_version() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(uuid::Uuid::new_v4().to_string());
        let db = History::new(root.clone());
        assert!(snapshot(&db, None).unwrap().versions.is_empty());
        let choice = || Preferences {
            hide_grid: true,
            models: [
                ("codex".to_string(), "@auto".to_string()),
                ("ollama".to_string(), "tiny:1".to_string()),
            ]
            .into(),
            ..Default::default()
        };
        let a = save(&db, choice(), None, None)
            .unwrap()
            .versions
            .remove(0)
            .id;
        assert!(save(&db, Preferences::default(), None, None).is_err());
        let b = save(&db, Preferences::default(), Some(&a), None)
            .unwrap()
            .versions
            .remove(0)
            .id;
        assert!(save(&db, choice(), Some(&a), None).is_err());
        assert!(save(&db, Preferences::default(), Some(&b), Some(&a)).is_err());
        assert_eq!(snapshot(&db, Some(&a)).unwrap().values, choice());
        let restored = save(&db, choice(), Some(&b), Some(&a)).unwrap();
        assert_eq!(restored.versions.len(), 3);
        assert_eq!(restored.versions[0].kind, "restore");
        assert_eq!(snapshot(&db, None).unwrap().values, choice());
        std::fs::remove_dir_all(root).unwrap();
    }
}
