//! A pass lets one chat go on for some hours without an approval of each step, so that work can
//! go on while the person is away. It reaches one chat, one project, or the agents the chat
//! starts, as the person picked when approving a request. Only the app window can add one. It ends by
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
const NONE: &str = "No permission covers this request.";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind", content = "id")]
pub(crate) enum Reach {
    /// Read and message this one chat.
    Chat(String),
    /// Read and message the Conductor chats of the project with this key.
    Project(String),
    /// Start agents, and message and stop the ones it started.
    Agents,
}

impl Reach {
    /// Whether a chat with this id, in the project with this key, may be read and messaged.
    fn holds(&self, chat: &str, project: Option<&str>) -> bool {
        match self {
            Reach::Chat(id) => id == chat,
            Reach::Project(key) => Some(key.as_str()) == project,
            Reach::Agents => false,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Pass {
    pub id: String,
    /// The chat that may act, as its host identified it to the tool process.
    pub from: String,
    pub reach: Reach,
    /// What the project was called when the person chose it.
    #[serde(default)]
    pub name: String,
    pub at: i64,
    pub until: i64,
    /// Actions that may still run.
    pub left: u32,
}

impl Pass {
    /// Whether this pass covers a request. `project` is the key of the target chat's project, and
    /// `started` says whether the target is an agent the same chat started.
    fn covers(&self, action: &Action, project: Option<&str>, started: bool) -> bool {
        self.from == action.from
            && action.at >= self.at
            && match action.kind {
                Kind::Message if managed(&action.target) => self.reach == Reach::Agents && started,
                Kind::Message => self.reach.holds(&action.target, project),
                Kind::Start => self.reach == Reach::Agents,
                Kind::Stop => self.reach == Reach::Agents && started,
                Kind::PauseSchedule | Kind::MoveSchedule => false,
            }
    }
}

/// What the person chose in the window.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Choice {
    pub from: String,
    pub reach: Reach,
    pub name: String,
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

/// Add a pass. A new one for the same chat and the same reach replaces the earlier one.
pub(crate) fn add(dir: &Path, choice: Choice, now: i64) -> Result<Vec<Pass>, String> {
    // A `p:` reference belongs to a tool process whose host named no chat, so nobody can say
    // which chat would get the pass.
    let chat = choice.from.starts_with("s:") || choice.from.starts_with("l:");
    let reach = match &choice.reach {
        Reach::Chat(id) => (id.starts_with("s:") || id.starts_with("l:")) && *id != choice.from,
        Reach::Project(key) => !key.is_empty(),
        Reach::Agents => true,
    };
    if !chat || !reach || !HOURS.contains(&choice.hours) || !COUNTS.contains(&choice.count) {
        return Err("This permission is not valid.".into());
    }
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        rows.retain(|p| p.from != choice.from || p.reach != choice.reach);
        rows.push(Pass {
            id: uuid::Uuid::new_v4().simple().to_string(),
            from: choice.from,
            reach: choice.reach,
            name: choice.name.chars().take(100).collect(),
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

/// The pass that lets one of `from` read and message this chat now.
pub(crate) fn opens<'a>(passes: &'a [Pass], from: &[String], chat: &str, project: Option<&str>) -> Option<&'a Pass> {
    passes.iter().find(|p| from.contains(&p.from) && p.reach.holds(chat, project))
}

/// The pass that covers a request now.
pub(crate) fn covering<'a>(dir: &Path, passes: &'a [Pass], action: &Action, project: Option<&str>, now: i64) -> Option<&'a Pass> {
    let started = managed(&action.target)
        && desk_actions::load(dir, now)
            .iter()
            .any(|a| a.kind == Kind::Start && a.from == action.from && a.chat == action.target);
    passes.iter().find(|p| p.covers(action, project, started))
}

/// Let one waiting request run under a pass, and count it. Like an approval, this succeeds once
/// per request and only for the request exactly as the window read it.
pub(crate) fn claim(dir: &Path, shown: &Action, project: Option<&str>, now: i64) -> Result<Vec<Action>, String> {
    locked(dir, FILE, || {
        let before = load(dir, now);
        let id = &covering(dir, &before, shown, project, now).ok_or(NONE)?.id;
        let mut rows = before.clone();
        rows.iter_mut().filter(|p| p.id == *id).for_each(|p| p.left -= 1);
        // Counted first, so a crash in between can only lose an action, never add one.
        save(dir, &rows)?;
        desk_actions::let_through(dir, shown, now).inspect_err(|_| {
            let _ = save(dir, &before);
        })
    })
}

/// End a covered message that its chat has outrun. It is not sent and not counted.
pub(crate) fn give_back(dir: &Path, shown: &Action, project: Option<&str>, now: i64) -> Result<Vec<Action>, String> {
    if shown.kind != Kind::Message {
        return Err(NONE.into());
    }
    locked(dir, FILE, || {
        covering(dir, &load(dir, now), shown, project, now).ok_or(NONE)?;
        desk_actions::give_back(dir, shown, now)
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
    pub fn desk_pass_claim(app: AppHandle, action: Action, project: Option<String>) -> Result<Vec<Action>, String> {
        claim(&data(&app)?, &action, project.as_deref(), now())
    }
    #[tauri::command(async)]
    pub fn desk_pass_return(app: AppHandle, action: Action, project: Option<String>) -> Result<Vec<Action>, String> {
        give_back(&data(&app)?, &action, project.as_deref(), now())
    }
}
pub(crate) use commands::*;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desk_actions::{ask, State};
    const A: &str = "s:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const C: &str = "s:cccccccc-cccc-4ccc-bccc-cccccccccccc";
    const SHOP: Option<&str> = Some("shop");
    const NOW: i64 = 1_800_000_000_000;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            Folder(std::env::temp_dir().join(format!("canvas-passes-{}", uuid::Uuid::new_v4())))
        }
        fn pass(&self, reach: Reach) -> Vec<Pass> {
            add(&self.0, choice(A, reach), NOW).unwrap()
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
    fn choice(from: &str, reach: Reach) -> Choice {
        Choice { from: from.into(), reach, name: "Shop".into(), hours: 8, count: 10 }
    }
    fn shop() -> Reach {
        Reach::Project("shop".into())
    }

    #[test]
    fn a_pass_covers_one_chat_in_one_project_and_nothing_else() {
        let f = Folder::new();
        let early = f.ask(Kind::Message, A, B, "Before", NOW - 1);
        assert!(claim(&f.0, &early, SHOP, NOW).is_err(), "no pass yet");
        f.pass(shop());
        assert!(claim(&f.0, &early, SHOP, NOW).is_err(), "asked before the pass");
        let fine = f.ask(Kind::Message, A, B, "Go", NOW);
        for other in [None, Some(""), Some("open")] {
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
        f.pass(Reach::Agents);
        for (kind, minutes) in [(Kind::PauseSchedule, ""), (Kind::MoveSchedule, "30")] {
            let job = f.ask(kind, A, "job", minutes, NOW);
            assert!(claim(&f.0, &job, SHOP, NOW).is_err(), "{kind:?}");
        }
        // Refused claims cost nothing.
        let left = || load(&f.0, NOW).iter().map(|p| p.left).collect::<Vec<_>>();
        assert_eq!(left(), [9, 10]);
        claim(&f.0, &start, None, NOW).unwrap();
        assert_eq!(left(), [9, 9]);
    }

    #[test]
    fn a_pass_for_one_chat_covers_no_other_chat_of_its_project() {
        let f = Folder::new();
        let passes = f.pass(Reach::Chat(B.into()));
        let (yes, no) = (f.ask(Kind::Message, A, B, "Go", NOW), f.ask(Kind::Message, A, C, "Go", NOW));
        assert!(claim(&f.0, &no, SHOP, NOW).is_err());
        claim(&f.0, &yes, SHOP, NOW).unwrap();
        let open = |from: &str, chat: &str| opens(&passes, &[from.to_owned()], chat, SHOP).is_some();
        assert_eq!((open(A, B), open(A, C), open(C, B)), (true, false, false));
    }

    #[test]
    fn a_message_its_chat_has_outrun_goes_back_without_being_counted() {
        let f = Folder::new();
        let row = f.ask(Kind::Message, A, B, "Go", NOW);
        assert!(give_back(&f.0, &row, SHOP, NOW).is_err(), "no pass");
        f.pass(shop());
        let back = give_back(&f.0, &row, SHOP, NOW).unwrap();
        assert_eq!((back[0].state, load(&f.0, NOW)[0].left), (State::Failed, 10));
        assert!(claim(&f.0, &row, SHOP, NOW).is_err());
    }

    #[test]
    fn only_an_agent_the_chat_started_is_covered() {
        let f = Folder::new();
        f.pass(Reach::Agents);
        let (mine, other) = (format!("managed:{}", "a".repeat(32)), format!("managed:{}", "b".repeat(32)));
        let start = f.ask(Kind::Start, A, "codex", "Review", NOW);
        claim(&f.0, &start, None, NOW).unwrap();
        desk_actions::report(&f.0, &start.id, desk_actions::Report { chat: mine.clone(), ..Default::default() }, NOW).unwrap();
        for (kind, text) in [(Kind::Message, "More"), (Kind::Stop, "")] {
            let no = f.ask(kind, A, &other, text, NOW);
            // Also not when the window claims a project for it.
            assert!(claim(&f.0, &no, SHOP, NOW).is_err());
            let yes = f.ask(kind, A, &mine, text, NOW);
            claim(&f.0, &yes, None, NOW).unwrap();
        }
    }

    #[test]
    fn a_pass_ends_by_count_by_time_and_by_revoke() {
        let f = Folder::new();
        f.pass(shop());
        for n in 0..10 {
            let row = f.ask(Kind::Message, A, B, &format!("m{n}"), NOW);
            claim(&f.0, &row, SHOP, NOW).unwrap();
        }
        let more = f.ask(Kind::Message, A, B, "more", NOW);
        assert!(claim(&f.0, &more, SHOP, NOW).is_err(), "used up");
        // A new pass does not cover what was asked before it.
        let later = NOW + 10;
        add(&f.0, choice(A, shop()), later).unwrap();
        assert!(claim(&f.0, &more, SHOP, later).is_err());
        let end = later + 8 * HOUR_MS;
        assert_eq!((load(&f.0, end - 1).len(), load(&f.0, end).len()), (1, 0));
        let id = load(&f.0, later)[0].id.clone();
        assert!(revoke(&f.0, &id, later).unwrap().is_empty());
    }

    #[test]
    fn only_choices_of_the_window_make_a_pass() {
        let f = Folder::new();
        for bad in [
            Choice { hours: 24, ..choice(A, shop()) },
            Choice { count: 1_000, ..choice(A, shop()) },
            choice(A, Reach::Project(String::new())),
            choice(A, Reach::Chat(A.into())),
            choice(A, Reach::Chat("managed:0".into())),
            choice("p:0000", shop()),
        ] {
            assert!(add(&f.0, bad, NOW).is_err());
        }
        f.pass(shop());
        assert_eq!(f.pass(shop()).len(), 1, "the same reach is replaced");
        assert_eq!(f.pass(Reach::Agents).len(), 2);
        // A row written by hand with a longer time is not used.
        let mut rows = load(&f.0, NOW);
        rows.iter_mut().for_each(|p| p.until += HOUR_MS * 100);
        save(&f.0, &rows).unwrap();
        assert!(load(&f.0, NOW).is_empty());
    }
}
