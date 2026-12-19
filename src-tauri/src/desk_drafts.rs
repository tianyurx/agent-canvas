//! Pending handoff drafts written by the desk tools and finished by a person in the window.
//! A draft is only text kept in the app's own data folder. Saving one never sends,
//! copies or opens anything.
use crate::discovery::uuid;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) const MAX_BRIEF: usize = 8_000;
pub(crate) const MAX_NOTE: usize = 500;
pub(crate) const MAX_DRAFTS: usize = 20;
const FILE: &str = "desk-drafts.json";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Draft {
    pub id: String,
    pub source: String,
    pub target: String,
    pub brief: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub goal: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub next_action: String,
    pub at: i64,
}

/// What a person may later review: a Conductor chat id, the only kind a handoff can start from or reach.
pub(crate) fn chat_id(id: &str) -> bool {
    id.strip_prefix("s:").is_some_and(uuid)
}

fn text(value: &str, limit: usize, what: &str) -> Result<String, String> {
    let value = value.trim();
    if value.chars().count() > limit {
        return Err(format!("{what} is longer than {limit} characters."));
    }
    if value.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r')) {
        return Err(format!("{what} has control characters."));
    }
    Ok(value.to_owned())
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

pub(crate) fn list(dir: &Path) -> Vec<Draft> {
    fs::read(path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Vec<Draft>>(&bytes).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|d| chat_id(&d.source) && chat_id(&d.target) && d.source != d.target)
        .collect()
}

fn write(dir: &Path, drafts: &[Draft]) -> Result<(), String> {
    fn fail<E>(_: E) -> String {
        "The draft could not be saved.".into()
    }
    fs::create_dir_all(dir).map_err(fail)?;
    let temporary = dir.join(format!("{FILE}.{}.tmp", std::process::id()));
    fs::write(&temporary, serde_json::to_vec(drafts).map_err(fail)?).map_err(fail)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&temporary, path(dir)).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        fail(error)
    })
}

/// Keep at most [`MAX_DRAFTS`] drafts, dropping the oldest. The same text for the same
/// two chats replaces its earlier copy instead of piling up.
pub(crate) fn add(
    dir: &Path,
    source: &str,
    target: &str,
    brief: &str,
    goal: &str,
    next_action: &str,
    now: i64,
) -> Result<Draft, String> {
    if !chat_id(source) || !chat_id(target) {
        return Err("A handoff draft needs two Conductor chat ids.".into());
    }
    if source == target {
        return Err("A handoff needs a target other than the source.".into());
    }
    let brief = text(brief, MAX_BRIEF, "The brief")?;
    if brief.is_empty() {
        return Err("The brief is empty.".into());
    }
    let draft = Draft {
        id: uuid::Uuid::new_v4().simple().to_string(),
        source: source.into(),
        target: target.into(),
        brief,
        goal: text(goal, MAX_NOTE, "The goal")?,
        next_action: text(next_action, MAX_NOTE, "The next action")?,
        at: now,
    };
    let mut drafts = list(dir);
    drafts.retain(|d| {
        !(d.source == draft.source
            && d.target == draft.target
            && d.brief == draft.brief
            && d.goal == draft.goal
            && d.next_action == draft.next_action)
    });
    drafts.push(draft.clone());
    drafts.sort_by_key(|d| d.at);
    let excess = drafts.len().saturating_sub(MAX_DRAFTS);
    drafts.drain(..excess);
    write(dir, &drafts)?;
    Ok(draft)
}

/// Remove one draft, or all of them when `id` is None. Returns how many remain.
pub(crate) fn clear(dir: &Path, id: Option<&str>) -> Result<usize, String> {
    let mut drafts = list(dir);
    match id {
        Some(id) => drafts.retain(|d| d.id != id),
        None => drafts.clear(),
    }
    write(dir, &drafts)?;
    Ok(drafts.len())
}

mod commands {
    use super::*;
    use tauri::{AppHandle, Manager};
    fn data(app: &AppHandle) -> Result<PathBuf, String> {
        app.path()
            .app_local_data_dir()
            .map_err(|_| "Could not find the app data folder.".to_string())
    }
    #[tauri::command(async)]
    pub fn desk_drafts(app: AppHandle) -> Result<Vec<Draft>, String> {
        Ok(list(&data(&app)?))
    }
    #[tauri::command(async)]
    pub fn desk_draft_clear(app: AppHandle, id: String) -> Result<usize, String> {
        clear(&data(&app)?, Some(&id))
    }
}
pub(crate) use commands::*;

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "s:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const C: &str = "s:cccccccc-cccc-4ccc-accc-cccccccccccc";

    fn folder() -> PathBuf {
        std::env::temp_dir().join(format!("canvas-drafts-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn a_draft_is_saved_listed_and_cleared() {
        let dir = folder();
        assert!(list(&dir).is_empty());
        let draft = add(&dir, A, B, "  Continue the release.  ", "Ship it", "Run the tests", 5).unwrap();
        assert_eq!(draft.brief, "Continue the release.");
        assert_eq!(list(&dir), vec![draft.clone()]);
        assert_eq!(clear(&dir, Some("other")).unwrap(), 1);
        assert_eq!(clear(&dir, Some(&draft.id)).unwrap(), 0);
        assert!(list(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn size_and_target_are_checked() {
        let dir = folder();
        let long = "x".repeat(MAX_BRIEF + 1);
        for (source, target, brief, goal) in [
            (A, B, long.as_str(), ""),
            (A, B, "   ", ""),
            (A, B, "text", &"g".repeat(MAX_NOTE + 1)),
            (A, B, "bad \u{0}", ""),
            (A, A, "text", ""),
            (A, "s:nothing", "text", ""),
            (A, "l:claude:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa", "text", ""),
            ("", B, "text", ""),
        ] {
            assert!(add(&dir, source, target, brief, goal, "", 1).is_err(), "{target} {goal:.5}");
        }
        assert!(!dir.exists(), "A rejected draft writes nothing");
        assert!(add(&dir, A, B, &"x".repeat(MAX_BRIEF), "", "", 1).is_ok());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn at_most_twenty_drafts_are_kept_and_the_oldest_goes_first() {
        let dir = folder();
        for n in 0..25 {
            add(&dir, A, if n % 2 == 0 { B } else { C }, &format!("Brief {n}"), "", "", n).unwrap();
        }
        let drafts = list(&dir);
        assert_eq!(drafts.len(), MAX_DRAFTS);
        assert_eq!(drafts[0].brief, "Brief 5");
        assert_eq!(drafts[MAX_DRAFTS - 1].brief, "Brief 24");
        // The same draft again replaces itself.
        add(&dir, A, B, "Brief 24", "", "", 99).ok();
        assert_eq!(list(&dir).len(), MAX_DRAFTS);
        add(&dir, A, C, "Brief 23", "", "", 100).unwrap();
        assert_eq!(list(&dir).iter().filter(|d| d.brief == "Brief 23").count(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_damaged_or_foreign_file_reads_as_empty() {
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        fs::write(path(&dir), "not json").unwrap();
        assert!(list(&dir).is_empty());
        fs::write(path(&dir), r#"[{"id":"x","source":"../a","target":"b","brief":"t","at":1}]"#).unwrap();
        assert!(list(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
