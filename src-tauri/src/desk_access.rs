//! Requests from one chat to read another chat's text through the desk tools, and the
//! person's answers. A chat may read itself and the chats in its own Conductor workspace.
//! Any other chat needs a person to choose Allow in the app window, per requesting chat
//! and per target chat, and that permission ends after a day.
//!
//! This limits what the desk tools return. It is not a sandbox: a chat that can run shell
//! commands can read chat logs on disk, or this file, directly.
use crate::desk_drafts::{locked, write_private};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// One requesting chat may have at most this many requests waiting, so it cannot fill the list.
pub(crate) const MAX_PENDING_PER_CHAT: usize = 3;
/// At most this many requests wait in total. Further ones are refused, not queued.
pub(crate) const MAX_PENDING: usize = 10;
/// How long an Allow lasts, how long a Deny blocks the same request, and how long an
/// unanswered request waits.
pub(crate) const LIFE_MS: i64 = 24 * 3_600_000;
const FILE: &str = "desk-access.json";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Entry {
    pub id: String,
    /// The chat that asks, as the host identified it to the tool process.
    pub from: String,
    /// The chat it wants to read.
    pub to: String,
    pub at: i64,
    /// When an Allow or a Deny ends. Zero for a request still waiting.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub until: i64,
}

fn is_zero(value: &i64) -> bool {
    *value == 0
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub(crate) struct Access {
    #[serde(default)]
    pub requests: Vec<Entry>,
    #[serde(default)]
    pub grants: Vec<Entry>,
    #[serde(default)]
    pub denied: Vec<Entry>,
}

/// A chat id as the desk tools list it, for example `s:<uuid>` or `l:claude:<uuid>`, or the
/// `p:<uuid>` reference a tool process makes for itself when its host names no chat.
fn chat_ref(id: &str) -> bool {
    (3..=200).contains(&id.len())
        && id.contains(':')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_' | '.'))
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

/// Everything still in force at `now`. Malformed entries are ignored.
pub(crate) fn load(dir: &Path, now: i64) -> Access {
    let raw: Access = fs::read(path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let valid = |e: &Entry| chat_ref(&e.from) && chat_ref(&e.to) && e.from != e.to;
    Access {
        requests: raw
            .requests
            .into_iter()
            .filter(|e| valid(e) && e.at > now - LIFE_MS)
            .collect(),
        grants: raw
            .grants
            .into_iter()
            .filter(|e| valid(e) && e.until > now && e.until <= now + LIFE_MS)
            .collect(),
        denied: raw
            .denied
            .into_iter()
            .filter(|e| valid(e) && e.until > now)
            .collect(),
    }
}

fn save(dir: &Path, access: &Access) -> Result<(), String> {
    fn fail<E>(_: E) -> String {
        "The request could not be saved.".into()
    }
    write_private(dir, FILE, &serde_json::to_vec(access).map_err(fail)?).map_err(fail)
}

/// Whether a person allowed any of `from` to read `to`, and the Allow has not ended.
pub(crate) fn granted(dir: &Path, from: &[String], to: &str, now: i64) -> bool {
    load(dir, now)
        .grants
        .iter()
        .any(|g| g.to == to && from.contains(&g.from))
}

#[derive(Debug, PartialEq)]
pub(crate) enum Asked {
    New,
    Waiting,
}

/// Record that `from` asks to read `to`. The same request again is not added twice.
pub(crate) fn ask(dir: &Path, from: &str, to: &str, now: i64) -> Result<Asked, String> {
    if !chat_ref(from) || !chat_ref(to) || from == to {
        return Err("This request is not valid.".into());
    }
    locked(dir, FILE, || {
        let mut access = load(dir, now);
        if access.denied.iter().any(|d| d.from == from && d.to == to) {
            return Err(
                "The person declined this request in Agent Canvas. Do not ask again today.".into(),
            );
        }
        if access.requests.iter().any(|r| r.from == from && r.to == to) {
            return Ok(Asked::Waiting);
        }
        let stop = "This one was not recorded. Stop asking and tell the person: they can answer the waiting requests in Agent Canvas (Handoffs).";
        if access.requests.iter().filter(|r| r.from == from).count() >= MAX_PENDING_PER_CHAT {
            return Err(format!(
                "This chat already has {MAX_PENDING_PER_CHAT} requests waiting. {stop}"
            ));
        }
        if access.requests.len() >= MAX_PENDING {
            return Err(format!(
                "{MAX_PENDING} requests are already waiting. {stop}"
            ));
        }
        access.requests.push(Entry {
            id: uuid::Uuid::new_v4().simple().to_string(),
            from: from.into(),
            to: to.into(),
            at: now,
            until: 0,
        });
        save(dir, &access)?;
        Ok(Asked::New)
    })
}

/// The person's answer to one waiting request.
pub(crate) fn decide(dir: &Path, id: &str, allow: bool, now: i64) -> Result<Access, String> {
    locked(dir, FILE, || {
        let mut access = load(dir, now);
        let at = access
            .requests
            .iter()
            .position(|r| r.id == id)
            .ok_or_else(|| "This request is no longer waiting.".to_string())?;
        let mut entry = access.requests.remove(at);
        entry.at = now;
        entry.until = now + LIFE_MS;
        let list = if allow {
            &mut access.grants
        } else {
            &mut access.denied
        };
        list.retain(|e| !(e.from == entry.from && e.to == entry.to));
        list.push(entry);
        save(dir, &access)?;
        Ok(access)
    })
}

/// End one Allow before it expires.
pub(crate) fn revoke(dir: &Path, id: &str, now: i64) -> Result<Access, String> {
    locked(dir, FILE, || {
        let mut access = load(dir, now);
        access.grants.retain(|g| g.id != id);
        save(dir, &access)?;
        Ok(access)
    })
}

mod commands {
    use super::*;
    use crate::desk_drafts::now;
    use tauri::{AppHandle, Manager};
    fn data(app: &AppHandle) -> Result<PathBuf, String> {
        app.path()
            .app_local_data_dir()
            .map_err(|_| "Could not find the app data folder.".to_string())
    }
    /// Waiting requests and current Allows. Denials stay internal.
    fn shown(mut access: Access) -> Access {
        access.denied.clear();
        access
    }
    #[tauri::command(async)]
    pub fn desk_access(app: AppHandle) -> Result<Access, String> {
        Ok(shown(load(&data(&app)?, now())))
    }
    #[tauri::command(async)]
    pub fn desk_access_decide(app: AppHandle, id: String, allow: bool) -> Result<Access, String> {
        decide(&data(&app)?, &id, allow, now()).map(shown)
    }
    #[tauri::command(async)]
    pub fn desk_access_revoke(app: AppHandle, id: String) -> Result<Access, String> {
        revoke(&data(&app)?, &id, now()).map(shown)
    }
}
pub(crate) use commands::*;

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "s:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const LOG: &str = "l:claude:cccccccc-cccc-4ccc-accc-cccccccccccc";

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            Folder(std::env::temp_dir().join(format!("canvas-access-{}", uuid::Uuid::new_v4())))
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_request_waits_until_the_person_allows_it_and_the_allow_ends_after_a_day() {
        let dir = Folder::new();
        let dir = &dir.0;
        let t = 1_000_000_000_000;
        assert!(!granted(dir, &[A.into()], B, t));
        assert_eq!(ask(dir, A, B, t), Ok(Asked::New));
        assert_eq!(ask(dir, A, B, t + 1), Ok(Asked::Waiting));
        assert!(
            !granted(dir, &[A.into()], B, t + 1),
            "Asking alone grants nothing"
        );
        let id = load(dir, t).requests[0].id.clone();
        let after = decide(dir, &id, true, t + 10).unwrap();
        assert!(after.requests.is_empty() && after.grants.len() == 1);
        assert!(granted(dir, &[A.into()], B, t + 11));
        // Only that requesting chat and only that target.
        assert!(!granted(dir, &[LOG.into()], B, t + 11));
        assert!(!granted(dir, &[B.into()], A, t + 11));
        assert!(!granted(dir, &[A.into()], LOG, t + 11));
        assert!(
            !granted(dir, &[A.into()], B, t + 10 + LIFE_MS),
            "The Allow ends after 24 hours"
        );
        assert!(load(dir, t + 10 + LIFE_MS).grants.is_empty());
    }

    #[test]
    fn an_allow_can_be_revoked_and_a_deny_blocks_the_same_request_for_a_day() {
        let dir = Folder::new();
        let dir = &dir.0;
        let t = 1_000_000_000_000;
        ask(dir, A, B, t).unwrap();
        ask(dir, A, LOG, t).unwrap();
        let requests = load(dir, t).requests;
        decide(dir, &requests[0].id, true, t).unwrap();
        let grant = load(dir, t).grants[0].id.clone();
        revoke(dir, &grant, t + 1).unwrap();
        assert!(!granted(dir, &[A.into()], B, t + 2));
        decide(dir, &requests[1].id, false, t).unwrap();
        assert!(!granted(dir, &[A.into()], LOG, t + 1));
        assert!(ask(dir, A, LOG, t + 2).unwrap_err().contains("declined"));
        assert_eq!(ask(dir, A, LOG, t + LIFE_MS + 1), Ok(Asked::New));
        assert!(decide(dir, "nothing", true, t).is_err());
    }

    #[test]
    fn three_requests_per_chat_and_ten_in_total_wait_and_more_are_refused() {
        let dir = Folder::new();
        let dir = &dir.0;
        let t = 1_000_000_000_000;
        for n in 0..MAX_PENDING_PER_CHAT {
            assert_eq!(ask(dir, A, &format!("s:target-{n}"), t), Ok(Asked::New));
        }
        let own = ask(dir, A, "s:target-9", t).unwrap_err();
        assert!(
            own.contains("This chat already has 3") && own.contains("Stop asking"),
            "{own}"
        );
        // Other chats can still ask until the total is reached.
        for n in 0..(MAX_PENDING - MAX_PENDING_PER_CHAT) {
            ask(
                dir,
                &format!("s:asker-{}", n / 2),
                &format!("s:target-{n}"),
                t,
            )
            .unwrap();
        }
        let full = ask(dir, "s:asker-new", "s:target-0", t).unwrap_err();
        assert!(
            full.contains("10 requests are already waiting") && full.contains("not recorded"),
            "{full}"
        );
        assert_eq!(load(dir, t).requests.len(), MAX_PENDING);
        // Unanswered requests lapse after a day and make room.
        assert_eq!(load(dir, t + LIFE_MS).requests.len(), 0);
        assert_eq!(ask(dir, A, "s:target-9", t + LIFE_MS), Ok(Asked::New));
    }

    #[test]
    fn a_deny_holds_for_a_process_bound_caller() {
        let dir = Folder::new();
        let dir = &dir.0;
        let me = "p:0123456789abcdef0123456789abcdef";
        ask(dir, me, B, 1).unwrap();
        let id = load(dir, 1).requests[0].id.clone();
        decide(dir, &id, false, 1).unwrap();
        assert!(ask(dir, me, B, 2).unwrap_err().contains("declined"));
        assert!(!granted(dir, &[me.into()], B, 2));
    }

    #[test]
    fn two_writers_at_once_lose_no_change() {
        let dir = Folder::new();
        let t = crate::desk_drafts::now();
        // One side keeps asking while the other answers: no request and no answer is lost.
        ask(&dir.0, A, B, t).unwrap();
        let first = load(&dir.0, t).requests[0].id.clone();
        let asker = {
            let dir = dir.0.clone();
            std::thread::spawn(move || {
                for n in 0..9 {
                    ask(&dir, &format!("s:asker-{n}"), &format!("s:target-{n}"), t).unwrap();
                }
            })
        };
        let answerer = {
            let dir = dir.0.clone();
            std::thread::spawn(move || {
                decide(&dir, &first, false, t).unwrap();
                for _ in 0..20 {
                    let _ = load(&dir, t);
                    revoke(&dir, "none", t).unwrap();
                }
            })
        };
        asker.join().unwrap();
        answerer.join().unwrap();
        let access = load(&dir.0, t);
        assert_eq!(access.requests.len(), 9);
        assert_eq!(access.denied.len(), 1);
    }

    #[test]
    fn bad_ids_and_foreign_or_damaged_files_grant_nothing() {
        let dir = Folder::new();
        let dir = &dir.0;
        let t = 1_000_000_000_000;
        for (from, to) in [(A, A), ("", B), (A, "../x"), (A, "s:a b")] {
            assert!(ask(dir, from, to, t).is_err(), "{from} {to}");
        }
        assert!(!dir.exists(), "A refused request writes nothing");
        fs::create_dir_all(dir).unwrap();
        fs::write(path(dir), "not json").unwrap();
        assert!(!granted(dir, &[A.into()], B, t));
        // A grant written with an end far in the future is not honoured.
        let far = serde_json::json!({"grants": [{"id": "g", "from": A, "to": B, "at": t, "until": t + 10 * LIFE_MS}]});
        fs::write(path(dir), far.to_string()).unwrap();
        assert!(!granted(dir, &[A.into()], B, t));
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = Folder::new();
        ask(&dir.0, A, B, 1).unwrap();
        assert_eq!(
            fs::metadata(path(&dir.0)).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
