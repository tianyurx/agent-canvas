//! A pass lets one chat work in one project for some hours without an approval of each step, so
//! that work can go on while the person is away. Only the app window can add one. It ends by
//! time, by the number of actions, or when the person revokes it, and it covers only requests
//! made after it was added. Scheduled jobs are never covered.
//!
//! Like `desk_actions`, this is a rule of the tools and not a sandbox.
use crate::desk_actions::{self, managed, Action, Kind};
use crate::desk_drafts::{locked, write_private};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

const FILE: &str = "desk-passes.json";
pub(crate) const HOURS: [u32; 4] = [1, 4, 8, 12];
pub(crate) const COUNTS: [u32; 3] = [10, 30, 100];
const HOUR_MS: i64 = 3_600_000;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Pass {
    pub id: String,
    /// The chat that may act, as its host identified it to the tool process.
    pub from: String,
    /// The project whose Conductor chats it may read and message.
    pub repository: String,
    /// What the project was called when the person chose it.
    pub name: String,
    /// Whether it may also start agents, and message and stop the ones it started.
    #[serde(default)]
    pub agents: bool,
    pub at: i64,
    pub until: i64,
    /// Actions that may still run.
    pub left: u32,
}

impl Pass {
    /// Whether this pass covers a request. `repository` is the project of the target chat, and
    /// `started` says whether the target is an agent the same chat started.
    pub(crate) fn covers(&self, action: &Action, repository: &str, started: bool) -> bool {
        self.from == action.from
            && action.at >= self.at
            && match action.kind {
                Kind::Message if managed(&action.target) => self.agents && started,
                Kind::Message => !repository.is_empty() && self.repository == repository,
                Kind::Start => self.agents,
                Kind::Stop => self.agents && started,
                Kind::PauseSchedule | Kind::MoveSchedule => false,
            }
    }
}

/// What the person chose in the window.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Choice {
    pub from: String,
    pub repository: String,
    pub name: String,
    pub agents: bool,
    pub hours: u32,
    pub count: u32,
}

/// The passes in force at `now`. Entries that no choice in the window could make are ignored.
pub(crate) fn load(dir: &Path, now: i64) -> Vec<Pass> {
    let rows: Vec<Pass> = fs::read(dir.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let longest = HOUR_MS * i64::from(HOURS[HOURS.len() - 1]);
    rows.into_iter()
        .filter(|p| p.at <= now && p.until > now && p.until - p.at <= longest)
        .filter(|p| p.left > 0 && p.left <= COUNTS[COUNTS.len() - 1])
        .collect()
}

fn save(dir: &Path, rows: &[Pass]) -> Result<(), String> {
    fn fail<E>(_: E) -> String {
        "The permission could not be saved.".into()
    }
    write_private(dir, FILE, &serde_json::to_vec(rows).map_err(fail)?).map_err(fail)
}

/// Add a pass. A chat has one at a time, so a new one replaces its earlier one.
pub(crate) fn add(dir: &Path, choice: Choice, now: i64) -> Result<Vec<Pass>, String> {
    // A `p:` reference belongs to a tool process whose host named no chat, so nobody can say
    // which chat would get the pass.
    let chat = choice.from.starts_with("s:") || choice.from.starts_with("l:");
    if !chat || choice.repository.is_empty() || !HOURS.contains(&choice.hours) || !COUNTS.contains(&choice.count) {
        return Err("This permission is not valid.".into());
    }
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        rows.retain(|p| p.from != choice.from);
        rows.push(Pass {
            id: uuid::Uuid::new_v4().simple().to_string(),
            from: choice.from,
            repository: choice.repository,
            name: choice.name.chars().take(100).collect(),
            agents: choice.agents,
            at: now,
            until: now + HOUR_MS * i64::from(choice.hours),
            left: choice.count,
        });
        save(dir, &rows)?;
        Ok(rows)
    })
}

pub(crate) fn revoke(dir: &Path, id: &str, now: i64) -> Result<Vec<Pass>, String> {
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        rows.retain(|p| p.id != id);
        save(dir, &rows)?;
        Ok(rows)
    })
}

/// Whether one of `from` may read or message chats of `repository` now.
pub(crate) fn project<'a>(passes: &'a [Pass], from: &[String], repository: Option<&str>) -> Option<&'a Pass> {
    passes.iter().find(|p| from.contains(&p.from) && Some(p.repository.as_str()) == repository)
}

/// Let one waiting request run under a pass, and count it. Like an approval, this succeeds once
/// per request and only for the request exactly as the window read it.
pub(crate) fn claim(dir: &Path, shown: &Action, repository: &str, now: i64) -> Result<Vec<Action>, String> {
    locked(dir, FILE, || {
        let before = load(dir, now);
        let started = desk_actions::load(dir, now)
            .iter()
            .any(|a| a.kind == Kind::Start && a.from == shown.from && a.chat == shown.target);
        let at = before.iter().position(|p| p.covers(shown, repository, started)).ok_or("No permission covers this request.")?;
        let mut rows = before.clone();
        rows[at].left -= 1;
        // Counted first, so a crash in between can only lose an action, never add one.
        save(dir, &rows)?;
        desk_actions::let_through(dir, shown, now).inspect_err(|_| {
            let _ = save(dir, &before);
        })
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
    #[tauri::command(async)]
    pub fn desk_passes(app: AppHandle) -> Result<Vec<Pass>, String> {
        Ok(load(&data(&app)?, now()))
    }
    #[tauri::command(async)]
    pub fn desk_pass_add(app: AppHandle, choice: Choice) -> Result<Vec<Pass>, String> {
        add(&data(&app)?, choice, now())
    }
    #[tauri::command(async)]
    pub fn desk_pass_revoke(app: AppHandle, id: String) -> Result<Vec<Pass>, String> {
        revoke(&data(&app)?, &id, now())
    }
    #[tauri::command(async)]
    pub fn desk_pass_claim(app: AppHandle, action: Action, repository: String) -> Result<Vec<Action>, String> {
        claim(&data(&app)?, &action, &repository, now())
    }
}
pub(crate) use commands::*;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desk_actions::{ask, State};
    const A: &str = "s:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const SHOP: &str = "project:shop";
    const NOW: i64 = 1_800_000_000_000;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            Folder(std::env::temp_dir().join(format!("canvas-passes-{}", uuid::Uuid::new_v4())))
        }
        fn pass(&self, agents: bool, count: u32) -> Vec<Pass> {
            add(&self.0, choice(A, agents, count), NOW).unwrap()
        }
        fn ask(&self, kind: Kind, from: &str, target: &str, text: &str, at: i64) -> Action {
            ask(&self.0, kind, from, target, "", text, at).unwrap()
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn choice(from: &str, agents: bool, count: u32) -> Choice {
        Choice { from: from.into(), repository: SHOP.into(), name: "Shop".into(), agents, hours: 8, count }
    }

    #[test]
    fn a_pass_covers_one_chat_in_one_project_and_nothing_else() {
        let f = Folder::new();
        let early = f.ask(Kind::Message, A, B, "Before", NOW - 1);
        assert!(claim(&f.0, &early, SHOP, NOW).is_err(), "no pass yet");
        f.pass(false, 10);
        assert!(claim(&f.0, &early, SHOP, NOW).is_err(), "asked before the pass");
        let fine = f.ask(Kind::Message, A, B, "Go", NOW);
        for other in ["", "project:open"] {
            assert!(claim(&f.0, &fine, other, NOW).is_err(), "{other:?}");
        }
        let changed = Action { text: "Go away".into(), ..fine.clone() };
        assert!(claim(&f.0, &changed, SHOP, NOW).is_err(), "not the stored text");
        let ran = claim(&f.0, &fine, SHOP, NOW).unwrap();
        let ran = ran.iter().find(|a| a.id == fine.id).unwrap();
        assert_eq!((ran.state, ran.pass), (State::Running, true));
        assert!(claim(&f.0, &fine, SHOP, NOW).is_err(), "runs once");
        let from_b = f.ask(Kind::Message, B, A, "Go", NOW);
        assert!(claim(&f.0, &from_b, SHOP, NOW).is_err(), "the other chat has none");
        // Agents need their own yes, and jobs are never covered.
        let start = f.ask(Kind::Start, A, "codex", "Review", NOW);
        assert!(claim(&f.0, &start, SHOP, NOW).is_err());
        f.pass(true, 10);
        for (kind, minutes) in [(Kind::PauseSchedule, ""), (Kind::MoveSchedule, "30")] {
            let job = f.ask(kind, A, "job", minutes, NOW);
            assert!(claim(&f.0, &job, SHOP, NOW).is_err(), "{kind:?}");
        }
        // Refused claims cost nothing.
        assert_eq!(load(&f.0, NOW)[0].left, 10);
        claim(&f.0, &start, "", NOW).unwrap();
        assert_eq!(load(&f.0, NOW)[0].left, 9);
    }

    #[test]
    fn only_an_agent_the_chat_started_is_covered() {
        let f = Folder::new();
        f.pass(true, 10);
        let (mine, other) = (format!("managed:{}", "a".repeat(32)), format!("managed:{}", "b".repeat(32)));
        let start = f.ask(Kind::Start, A, "codex", "Review", NOW);
        claim(&f.0, &start, "", NOW).unwrap();
        desk_actions::report(&f.0, &start.id, desk_actions::Report { chat: mine.clone(), ..Default::default() }, NOW).unwrap();
        for (kind, text) in [(Kind::Message, "More"), (Kind::Stop, "")] {
            let no = f.ask(kind, A, &other, text, NOW);
            // Also not when the window claims a project for it.
            assert!(claim(&f.0, &no, SHOP, NOW).is_err());
            let yes = f.ask(kind, A, &mine, text, NOW);
            claim(&f.0, &yes, "", NOW).unwrap();
        }
    }

    #[test]
    fn a_pass_ends_by_count_by_time_and_by_revoke() {
        let f = Folder::new();
        f.pass(false, 10);
        for n in 0..10 {
            let row = f.ask(Kind::Message, A, B, &format!("m{n}"), NOW);
            claim(&f.0, &row, SHOP, NOW).unwrap();
        }
        let more = f.ask(Kind::Message, A, B, "more", NOW);
        assert!(claim(&f.0, &more, SHOP, NOW).is_err(), "used up");
        // A new pass does not cover what was asked before it.
        let later = NOW + 10;
        add(&f.0, choice(A, false, 10), later).unwrap();
        assert!(claim(&f.0, &more, SHOP, later).is_err());
        let end = later + 8 * HOUR_MS;
        assert_eq!((load(&f.0, end - 1).len(), load(&f.0, end).len()), (1, 0));
        let id = load(&f.0, later)[0].id.clone();
        assert!(revoke(&f.0, &id, later).unwrap().is_empty());
    }

    #[test]
    fn rv_many_at_once() {
        let f = Folder::new();
        f.pass(false, 10);
        let run = |rows: Vec<Action>| std::thread::scope(|s| {
            let all: Vec<_> = rows.iter().map(|r| s.spawn(|| claim(&f.0, r, SHOP, NOW).is_ok())).collect();
            all.into_iter().filter(|_| true).map(|h| h.join().unwrap()).filter(|ok| *ok).count()
        });
        let one = f.ask(Kind::Message, A, B, "one", NOW);
        println!("RV same request, 16 claims: ran {} left {}", run(vec![one; 16]), load(&f.0, NOW)[0].left);
        for round in 0..3 {
            let rows: Vec<_> = (0..5).map(|n| f.ask(Kind::Message, A, B, &format!("r{round}n{n}"), NOW)).collect();
            println!("RV 5 different at once: ran {} left {:?}", run(rows.clone()), load(&f.0, NOW).first().map(|p| p.left));
            for r in rows { if let Ok(_) = desk_actions::decide(&f.0, &r, false, NOW) {} }
        }
    }

    #[test]
    fn only_choices_of_the_window_make_a_pass() {
        let f = Folder::new();
        for bad in [
            Choice { hours: 24, ..choice(A, false, 10) },
            Choice { count: 1_000, ..choice(A, false, 10) },
            Choice { repository: String::new(), ..choice(A, false, 10) },
            choice("p:0000", false, 10),
        ] {
            assert!(add(&f.0, bad, NOW).is_err());
        }
        f.pass(false, 10);
        assert_eq!(f.pass(true, 30).len(), 1, "one per chat");
        // A row written by hand with a longer time is not used.
        let mut rows = load(&f.0, NOW);
        rows[0].until += HOUR_MS * 100;
        save(&f.0, &rows).unwrap();
        assert!(load(&f.0, NOW).is_empty());
    }
}
