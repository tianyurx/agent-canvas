//! Pending handoff drafts written by the desk tools and finished by a person in the window.
//! A draft is only text kept in the app's own data folder. Saving one never sends,
//! copies or opens anything.
use crate::discovery::uuid;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub(crate) const MAX_BRIEF: usize = 8_000;
pub(crate) const MAX_NOTE: usize = 500;
/// Reasons, dead ends and checks need more room than a one-line goal.
pub(crate) const MAX_REASONS: usize = 2_000;
/// When this many drafts wait, a new one is refused. None is ever dropped to make room.
pub(crate) const MAX_DRAFTS: usize = 20;
/// A draft nobody reviewed within this time is no longer listed and is removed on the next write.
pub(crate) const DRAFT_LIFE_MS: i64 = 7 * 24 * 3_600_000;
const FILE: &str = "desk-drafts.json";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Draft {
    pub id: String,
    /// The chat that saved the draft, as the host identified it to the tool process.
    /// Empty when the host did not say. Never taken from the tool arguments.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub by: String,
    pub source: String,
    pub target: String,
    pub brief: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub goal: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub next_action: String,
    /// What was decided and why.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub decisions: String,
    /// What was tried or ruled out, and why.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub rejected: String,
    /// What shows that the work is right.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub verification: String,
    pub at: i64,
}

/// The optional parts of a draft. An empty one is left out.
#[derive(Clone, Copy, Default)]
pub(crate) struct Notes<'a> {
    pub goal: &'a str,
    pub next_action: &'a str,
    pub decisions: &'a str,
    pub rejected: &'a str,
    pub verification: &'a str,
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
    if value
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
    {
        return Err(format!("{what} has control characters."));
    }
    Ok(value.to_owned())
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

pub(crate) fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(crate) fn list(dir: &Path) -> Vec<Draft> {
    list_at(dir, now())
}

pub(crate) fn list_at(dir: &Path, now: i64) -> Vec<Draft> {
    fs::read(path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Vec<Draft>>(&bytes).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|d| chat_id(&d.source) && chat_id(&d.target) && d.source != d.target)
        .filter(|d| d.at > now - DRAFT_LIFE_MS)
        .collect()
}

/// Replace `file` in `dir` with `bytes`, readable and writable by the owner only.
/// The temporary file is created with owner-only permissions, so there is no moment
/// in which another account could read it, and the rename makes the change atomic.
pub(crate) fn write_private(dir: &Path, file: &str, bytes: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let temporary = dir.join(format!(".{file}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = options.open(&temporary).and_then(|mut handle| {
        handle.write_all(bytes)?;
        handle.sync_all()
    });
    let result = result.and_then(|()| fs::rename(&temporary, dir.join(file)));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// Run `change` while holding an exclusive lock on a lock file next to `file`. The app and any
/// number of tool processes read, change and rewrite the same file, so without the lock one
/// side could write back a stale copy and undo the other's change (a revoke, a deny, a clear).
pub(crate) fn locked<T>(
    dir: &Path,
    file: &str,
    change: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    fn fail<E>(_: E) -> String {
        "The desk file is busy. Try again.".into()
    }
    fs::create_dir_all(dir).map_err(fail)?;
    let mut options = fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lock = options
        .open(dir.join(format!(".{file}.lock")))
        .map_err(fail)?;
    lock.lock().map_err(fail)?;
    let result = change();
    let _ = lock.unlock();
    result
}

fn write(dir: &Path, drafts: &[Draft]) -> Result<(), String> {
    fn fail<E>(_: E) -> String {
        "The draft could not be saved.".into()
    }
    write_private(dir, FILE, &serde_json::to_vec(drafts).map_err(fail)?).map_err(fail)
}

/// Save a draft. The same text for the same two chats from the same chat replaces its earlier
/// copy instead of piling up. When [`MAX_DRAFTS`] are waiting, a new one is refused: the person
/// clears drafts in the app, and nothing they have not seen is dropped.
pub(crate) fn add(
    dir: &Path,
    by: &str,
    source: &str,
    target: &str,
    brief: &str,
    notes: Notes,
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
        by: by.into(),
        source: source.into(),
        target: target.into(),
        brief,
        goal: text(notes.goal, MAX_NOTE, "The goal")?,
        next_action: text(notes.next_action, MAX_NOTE, "The next action")?,
        decisions: text(notes.decisions, MAX_REASONS, "The decisions")?,
        rejected: text(notes.rejected, MAX_REASONS, "The ruled out part")?,
        verification: text(notes.verification, MAX_REASONS, "The verification")?,
        at: now,
    };
    locked(dir, FILE, || {
        // Reading through `list_at` leaves out expired drafts, so this write removes them.
        let mut drafts = list_at(dir, now);
        drafts.retain(|d| {
            // Everything but the id and the time.
            let same = Draft {
                id: d.id.clone(),
                at: d.at,
                ..draft.clone()
            };
            *d != same
        });
        if drafts.len() >= MAX_DRAFTS {
            return Err(format!(
            "{MAX_DRAFTS} drafts are already waiting. Nothing was saved. Ask the person to review or dismiss some in Agent Canvas (Handoffs) first."
        ));
        }
        drafts.push(draft.clone());
        drafts.sort_by_key(|d| d.at);
        write(dir, &drafts)?;
        Ok(draft)
    })
}

/// Remove one draft, or all of them when `id` is None. Returns how many remain.
pub(crate) fn clear(dir: &Path, id: Option<&str>) -> Result<usize, String> {
    locked(dir, FILE, || {
        let mut drafts = list(dir);
        match id {
            Some(id) => drafts.retain(|d| d.id != id),
            None => drafts.clear(),
        }
        write(dir, &drafts)?;
        Ok(drafts.len())
    })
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

    /// Most cases need only a goal and a next action.
    #[allow(clippy::too_many_arguments)]
    fn add(
        dir: &Path,
        by: &str,
        source: &str,
        target: &str,
        brief: &str,
        goal: &str,
        next_action: &str,
        now: i64,
    ) -> Result<Draft, String> {
        let notes = Notes {
            goal,
            next_action,
            ..Notes::default()
        };
        super::add(dir, by, source, target, brief, notes, now)
    }

    fn folder() -> PathBuf {
        std::env::temp_dir().join(format!("canvas-drafts-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn a_draft_is_saved_listed_and_cleared() {
        let dir = folder();
        assert!(list(&dir).is_empty());
        let draft = add(
            &dir,
            A,
            A,
            B,
            "  Continue the release.  ",
            "Ship it",
            "Run the tests",
            now(),
        )
        .unwrap();
        assert_eq!(
            (draft.brief.as_str(), draft.by.as_str()),
            ("Continue the release.", A)
        );
        assert_eq!(list(&dir), vec![draft.clone()]);
        assert_eq!(clear(&dir, Some("other")).unwrap(), 1);
        assert_eq!(clear(&dir, Some(&draft.id)).unwrap(), 0);
        assert!(list(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn reasons_dead_ends_and_checks_are_kept_and_limited() {
        let dir = folder();
        let notes = Notes {
            decisions: " SQLite, because one file is enough. ",
            rejected: "A server: too much to run.",
            verification: "cargo test passes.",
            ..Notes::default()
        };
        let save = |notes| super::add(&dir, A, A, B, "Continue.", notes, now());
        let draft = save(notes).unwrap();
        assert_eq!(draft.decisions, "SQLite, because one file is enough.");
        assert_eq!(list(&dir), vec![draft]);
        // The same draft is stored once. A changed reason makes another draft.
        save(notes).unwrap();
        assert_eq!(list(&dir).len(), 1);
        save(Notes {
            rejected: "A server: no.",
            ..notes
        })
        .unwrap();
        assert_eq!(list(&dir).len(), 2);
        let long = "x".repeat(MAX_REASONS + 1);
        for notes in [
            Notes { decisions: &long, ..notes },
            Notes { rejected: &long, ..notes },
            Notes { verification: &long, ..notes },
        ] {
            assert!(save(notes).is_err());
        }
        // A draft saved by an earlier version has none of these parts.
        let old = format!(r#"[{{"id":"1","source":"{A}","target":"{B}","brief":"Text","at":{}}}]"#, now());
        fs::write(path(&dir), old).unwrap();
        assert_eq!(list(&dir)[0].verification, "");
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
            (
                A,
                "l:claude:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa",
                "text",
                "",
            ),
            ("", B, "text", ""),
        ] {
            assert!(
                add(&dir, "", source, target, brief, goal, "", now()).is_err(),
                "{target} {goal:.5}"
            );
        }
        assert!(!dir.exists(), "A rejected draft writes nothing");
        assert!(add(&dir, "", A, B, &"x".repeat(MAX_BRIEF), "", "", now()).is_ok());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_21st_draft_is_refused_and_none_is_dropped() {
        let dir = folder();
        let t = now();
        for n in 0..MAX_DRAFTS as i64 {
            add(
                &dir,
                A,
                A,
                if n % 2 == 0 { B } else { C },
                &format!("Brief {n}"),
                "",
                "",
                t + n,
            )
            .unwrap();
        }
        let refused = add(&dir, A, A, B, "One more", "", "", t + 50).unwrap_err();
        assert!(
            refused.contains("Nothing was saved") && refused.contains("Agent Canvas"),
            "{refused}"
        );
        let drafts = list(&dir);
        assert_eq!(drafts.len(), MAX_DRAFTS);
        assert_eq!(drafts[0].brief, "Brief 0");
        assert_eq!(drafts[MAX_DRAFTS - 1].brief, "Brief 19");
        // The same draft again replaces itself, even when the list is full.
        add(&dir, A, A, C, "Brief 19", "", "", t + 99).unwrap();
        assert_eq!(
            list(&dir).iter().filter(|d| d.brief == "Brief 19").count(),
            1
        );
        assert_eq!(list(&dir).len(), MAX_DRAFTS);
        // Once the person clears one, there is room again.
        clear(&dir, Some(&drafts[0].id)).unwrap();
        add(&dir, A, A, B, "One more", "", "", t + 100).unwrap();
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn drafts_expire_after_seven_days_and_the_next_write_removes_them() {
        let dir = folder();
        let t = now();
        add(&dir, A, A, B, "Old", "", "", t - DRAFT_LIFE_MS - 1).unwrap();
        add(&dir, A, A, B, "Recent", "", "", t).unwrap();
        assert_eq!(
            list(&dir)
                .iter()
                .map(|d| d.brief.as_str())
                .collect::<Vec<_>>(),
            ["Recent"]
        );
        let stored: Vec<Draft> = serde_json::from_slice(&fs::read(path(&dir)).unwrap()).unwrap();
        assert_eq!(stored.len(), 1, "The expired draft is gone from the file");
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_owner_only_from_the_start() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder();
        add(&dir, A, A, B, "Text", "", "", now()).unwrap();
        assert_eq!(
            fs::metadata(path(&dir)).unwrap().permissions().mode() & 0o777,
            0o600
        );
        // The temporary file is opened with the final mode, and only the lock file stays beside it.
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left.len(), 2, "{left:?}");
        assert_eq!(
            fs::metadata(dir.join(format!(".{FILE}.lock")))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn two_writers_at_once_lose_no_draft() {
        let dir = folder();
        let t = now();
        let writers: Vec<_> = (0..2)
            .map(|w| {
                let dir = dir.clone();
                std::thread::spawn(move || {
                    for n in 0..10 {
                        add(
                            &dir,
                            A,
                            A,
                            B,
                            &format!("Writer {w} draft {n}"),
                            "",
                            "",
                            t + n,
                        )
                        .unwrap();
                    }
                })
            })
            .collect();
        for writer in writers {
            writer.join().unwrap();
        }
        assert_eq!(list(&dir).len(), 20);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_damaged_or_foreign_file_reads_as_empty() {
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        fs::write(path(&dir), "not json").unwrap();
        assert!(list(&dir).is_empty());
        fs::write(
            path(&dir),
            r#"[{"id":"x","source":"../a","target":"b","brief":"t","at":1}]"#,
        )
        .unwrap();
        assert!(list(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
