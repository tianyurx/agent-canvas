//! Actions one chat asks for through the desk tools: send a message to a chat, start an agent,
//! stop one, or pause or move a scheduled job. The tool process only records the request. Nothing runs
//! until a person approves that one request in the app window, or has given the chat a pass that
//! covers it (see `desk_passes`), and the window, not the tool process, carries it out through
//! the same functions its own buttons use.
//!
//! Like `desk_access`, this is a rule of the tools and not a sandbox: a chat that can run shell
//! commands could edit this file or start an agent by itself.
use crate::desk_drafts::{locked, write_private};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) const MAX_TEXT: usize = 8_000;
/// What is kept of a reply, in characters. The tool clips and masks it again when it returns it.
const MAX_RESULT: usize = 20_000;
pub(crate) const MAX_WAITING_PER_CHAT: usize = 5;
pub(crate) const MAX_WAITING: usize = 20;
/// How long an unanswered request waits, and how long a finished one can be looked up.
pub(crate) const LIFE_MS: i64 = 24 * 3_600_000;
/// An approved action with no recorded end after this time counts as unconfirmed, for example
/// because the app closed while it ran. It is never run again.
pub(crate) const RUN_MS: i64 = 60 * 60_000;
/// Clients whose agents the app can start in its own window.
pub(crate) const HOSTS: [&str; 2] = ["claude", "codex"];
/// The steps the schedule editor accepts.
const LATER: [&str; 7] = ["5", "10", "15", "30", "60", "90", "120"];
const FILE: &str = "desk-actions.json";
/// The note of an action that ran past `RUN_MS`. Its real end is still accepted if it comes.
const LATE: &str = "No confirmed end. Check the target before asking again.";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Kind {
    Message,
    Start,
    Stop,
    PauseSchedule,
    /// The text holds how many minutes later the job should start.
    MoveSchedule,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum State {
    /// Waiting for the person.
    Waiting,
    /// Approved and being carried out.
    Running,
    Done,
    /// The person said no.
    Declined,
    /// Approved, but it did not happen. The note says why.
    Failed,
    /// It may or may not have happened.
    Unconfirmed,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Action {
    pub id: String,
    pub kind: Kind,
    /// The chat that asks, as the host identified it to the tool process.
    pub from: String,
    /// A chat id, a client name for `Start`, or a schedule id.
    pub target: String,
    /// What the target is called, for a schedule the window has not loaded.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    pub at: i64,
    pub state: State,
    /// The agent the app started, once it exists.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub chat: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// The reply, when the client returns one.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub result: String,
    /// It ran under a pass, so the person did not see it first.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pass: bool,
}

impl Action {
    pub(crate) fn settled(&self) -> bool {
        !matches!(self.state, State::Waiting | State::Running)
    }
}

/// An agent the app itself runs.
pub(crate) fn managed(id: &str) -> bool {
    id.strip_prefix("managed:")
        .is_some_and(|rest| rest.len() == 32 && rest.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Characters a person cannot see in the review but that would be sent: controls, the characters
/// Unicode says to ignore when drawing, line and paragraph separators, and the empty Braille cell.
fn hidden(c: char) -> bool {
    (c.is_control() && !matches!(c, '\n' | '\t'))
        || matches!(c, '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}'
            | '\u{180B}'..='\u{180F}' | '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}'
            | '\u{2800}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF0}'..='\u{FFFB}'
            | '\u{1BCA0}'..='\u{1BCA3}' | '\u{1D173}'..='\u{1D17A}' | '\u{E0000}'..='\u{E0FFF}')
}

fn pictograph(c: char) -> bool {
    matches!(c, '©' | '®' | '\u{203C}' | '\u{2049}' | '\u{2122}' | '\u{2139}' | '\u{2190}'..='\u{27BF}'
        | '\u{2900}'..='\u{2BFF}' | '\u{3030}' | '\u{303D}' | '\u{3297}' | '\u{3299}' | '\u{1F000}'..='\u{1FAFF}')
}

/// Whether the text holds a hidden character. The two that emoji are built with are allowed,
/// one at a time and only in their place inside an emoji.
fn hides(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let at = |i: Option<usize>| i.and_then(|i| chars.get(i)).copied();
    chars.iter().enumerate().any(|(i, &c)| {
        let (before, after) = (at(i.checked_sub(1)), at(Some(i + 1)));
        let emoji = |c: Option<char>| c.is_some_and(pictograph);
        let fits = match c {
            '\u{FE0F}' => emoji(before)
                || (after == Some('\u{20E3}') && before.is_some_and(|b| b.is_ascii_digit() || matches!(b, '#' | '*'))),
            '\u{200D}' => emoji(after)
                && (emoji(before) || (before == Some('\u{FE0F}') && emoji(at(i.checked_sub(2))))),
            _ => false,
        };
        hidden(c) && !fits
    })
}

/// Empty lines beyond two in a row are dropped, so they cannot push the rest out of sight. What
/// is stored here is what the window shows and what is sent.
fn close_gaps(text: &str) -> String {
    let mut empty = 0;
    let lines = text.lines().filter(|line| {
        empty = if line.trim().is_empty() { empty + 1 } else { 0 };
        empty <= 2
    });
    lines.collect::<Vec<_>>().join("\n")
}

/// The words of a text without case, spaces and punctuation, to recognise a repeated request.
/// Text without any words is compared as it is.
fn words(text: &str) -> String {
    let words: String = text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
    if words.is_empty() { text.to_owned() } else { words }
}

fn message(text: &str) -> Result<String, String> {
    let text = text.replace("\r\n", "\n");
    let text = close_gaps(text.trim());
    if text.is_empty() || text.chars().count() > MAX_TEXT {
        return Err(format!("The text must have 1 to {MAX_TEXT} characters."));
    }
    if text.starts_with('/') {
        return Err("Slash commands cannot be sent. Write the request in plain words.".into());
    }
    if hides(&text) {
        return Err("The text has control or invisible characters.".into());
    }
    Ok(text)
}

fn stored(dir: &Path) -> Vec<Action> {
    fs::read(dir.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn current(a: &Action, now: i64) -> bool {
    a.at > now - LIFE_MS && a.at <= now + 60_000
}

/// Take requests and replies past their time out of the file. The open app calls this regularly.
pub(crate) fn prune(dir: &Path, now: i64) {
    let old = |rows: &[Action]| rows.iter().any(|a| !current(a, now));
    if old(&stored(dir)) {
        // A file that cannot be written now is tried again at the next call.
        let _ = locked(dir, FILE, || save(dir, &load(dir, now)));
    }
}

pub(crate) fn load(dir: &Path, now: i64) -> Vec<Action> {
    stored(dir)
        .into_iter()
        .filter(|a| current(a, now))
        .map(|mut a| {
            if a.state == State::Running && a.at < now - RUN_MS {
                a.state = State::Unconfirmed;
                a.note = LATE.into();
            }
            a
        })
        .collect()
}

/// How many requests of any kind wait for the person: actions and reads of other chats.
pub(crate) fn waiting(dir: &Path, now: i64) -> usize {
    load(dir, now).iter().filter(|a| a.state == State::Waiting).count()
        + crate::desk_access::load(dir, now).requests.len()
}

fn save(dir: &Path, rows: &[Action]) -> Result<(), String> {
    fn fail<E>(_: E) -> String {
        "The request could not be saved.".into()
    }
    write_private(dir, FILE, &serde_json::to_vec(rows).map_err(fail)?).map_err(fail)
}

/// Refuse words the person declined today. `asker` holds every id the asking chat is known under.
pub(crate) fn refuse_declined(rows: &[Action], asker: &[String], kind: Kind, target: &str, text: &str) -> Result<(), String> {
    let again = |a: &Action| {
        a.state == State::Declined && a.kind == kind && a.target == target && asker.contains(&a.from) && words(&a.text) == words(text)
    };
    if rows.iter().any(again) {
        return Err("The person declined this request in Agent Canvas. Do not ask again today, also not in other words, unless the person tells you to.".into());
    }
    Ok(())
}

/// Record a request. The same request again while it waits or runs returns the first one.
pub(crate) fn ask(
    dir: &Path,
    kind: Kind,
    from: &str,
    target: &str,
    name: &str,
    text: &str,
    now: i64,
) -> Result<Action, String> {
    if from == target {
        return Err("A chat cannot send this to itself.".into());
    }
    if kind == Kind::Start && !HOSTS.contains(&target) {
        return Err(format!("Only these hosts can be started: {}.", HOSTS.join(", ")));
    }
    let text = match kind {
        Kind::Message | Kind::Start => message(text)?,
        Kind::Stop | Kind::PauseSchedule => String::new(),
        Kind::MoveSchedule if LATER.contains(&text) => text.into(),
        Kind::MoveSchedule => return Err(format!("Minutes must be one of: {}.", LATER.join(", "))),
    };
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        let same = |a: &&Action| a.kind == kind && a.from == from && a.target == target && a.text == text;
        if let Some(open) = rows.iter().filter(|a| !a.settled()).find(same) {
            return Ok(open.clone());
        }
        refuse_declined(&rows, &[from.to_owned()], kind, target, &text)?;
        let waiting = || rows.iter().filter(|a| a.state == State::Waiting);
        if waiting().filter(|a| a.from == from).count() >= MAX_WAITING_PER_CHAT || waiting().count() >= MAX_WAITING {
            return Err("Too many requests are already waiting, so this one was not recorded. Stop asking and tell the person: they can answer the waiting requests in Agent Canvas (Handoffs).".into());
        }
        let action = Action {
            id: format!("a:{}", uuid::Uuid::new_v4().simple()),
            kind,
            from: from.into(),
            target: target.into(),
            name: name.into(),
            text: text.clone(),
            at: now,
            state: State::Waiting,
            chat: String::new(),
            note: String::new(),
            result: String::new(),
            pass: false,
        };
        rows.push(action.clone());
        save(dir, &rows)?;
        Ok(action)
    })
}

/// The person's answer. `shown` is the request as the window displayed it: if the stored one
/// differs, nothing is approved. An approved request leaves `Waiting` here, before it runs, so
/// it can run only once however often the button is pressed.
pub(crate) fn decide(dir: &Path, shown: &Action, approve: bool, now: i64) -> Result<Vec<Action>, String> {
    answer(dir, shown, if approve { State::Running } else { State::Declined }, false, "", now)
}

/// The same for a request that a pass covers. Only `desk_passes::claim` calls this.
pub(crate) fn let_through(dir: &Path, shown: &Action, now: i64) -> Result<Vec<Action>, String> {
    answer(dir, shown, State::Running, true, "", now)
}

/// End a covered request without running it. Only `desk_passes::give_back` calls this.
pub(crate) fn give_back(dir: &Path, shown: &Action, now: i64) -> Result<Vec<Action>, String> {
    answer(dir, shown, State::Failed, true, "Not sent and not counted: this chat was working or had new activity after the request. Wait with desk_wait until it is idle, read it, then ask again if it still fits.", now)
}

fn answer(dir: &Path, shown: &Action, state: State, pass: bool, note: &str, now: i64) -> Result<Vec<Action>, String> {
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        let row = rows
            .iter_mut()
            .find(|a| *a == shown && a.state == State::Waiting)
            .ok_or("This request changed or is no longer waiting.")?;
        row.state = state;
        row.pass = pass;
        row.note = note.into();
        // The time an approved action may take counts from the approval.
        row.at = now;
        save(dir, &rows)?;
        Ok(rows)
    })
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Report {
    pub state: Option<State>,
    pub chat: String,
    pub note: String,
    pub result: String,
}

/// What the window reports about an action it runs. A settled action never changes again, except
/// that one which only ran out of time still gets its real end.
pub(crate) fn report(dir: &Path, id: &str, report: Report, now: i64) -> Result<Vec<Action>, String> {
    locked(dir, FILE, || {
        let mut rows = load(dir, now);
        let row = rows
            .iter_mut()
            .find(|a| a.id == id && (a.state == State::Running || (a.state == State::Unconfirmed && a.note == LATE)))
            .ok_or("This action is not running.")?;
        if managed(&report.chat) {
            row.chat = report.chat;
        }
        if let Some(state) = report.state.filter(|s| !matches!(s, State::Waiting | State::Declined)) {
            row.state = state;
        }
        row.note = report.note.chars().take(500).collect();
        row.result = report.result.chars().take(MAX_RESULT).collect();
        save(dir, &rows)?;
        Ok(rows)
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
    pub fn desk_actions(app: AppHandle) -> Result<Vec<Action>, String> {
        let dir = data(&app)?;
        prune(&dir, now());
        Ok(load(&dir, now()))
    }
    #[tauri::command(async)]
    pub fn desk_action_decide(app: AppHandle, action: Action, approve: bool) -> Result<Vec<Action>, String> {
        decide(&data(&app)?, &action, approve, now())
    }
    #[tauri::command(async)]
    pub fn desk_action_report(app: AppHandle, id: String, report: Report) -> Result<Vec<Action>, String> {
        super::report(&data(&app)?, &id, report, now())
    }
}
pub(crate) use commands::*;

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "s:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
    const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const NOW: i64 = 1_800_000_000_000;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            Folder(std::env::temp_dir().join(format!("canvas-actions-{}", uuid::Uuid::new_v4())))
        }
        fn say(&self, from: &str, text: &str, now: i64) -> Result<Action, String> {
            ask(&self.0, Kind::Message, from, B, "", text, now)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn an_action_runs_once_and_only_as_it_was_shown() {
        let f = Folder::new();
        let asked = f.say(A, " Run the tests. ", NOW).unwrap();
        assert_eq!((asked.state, asked.text.as_str()), (State::Waiting, "Run the tests."));
        // Asking again does not add a second one.
        assert_eq!(f.say(A, "Run the tests.", NOW + 1).unwrap().id, asked.id);
        assert_eq!((load(&f.0, NOW).len(), waiting(&f.0, NOW)), (1, 1));
        // Nothing can be reported before a person approves.
        let done = || Report { state: Some(State::Done), result: "All pass.".into(), ..Report::default() };
        assert!(report(&f.0, &asked.id, done(), NOW).is_err());
        // The window showed other text than what is stored.
        let other = Action { text: "Delete the tests.".into(), ..asked.clone() };
        assert!(decide(&f.0, &other, true, NOW).is_err());
        assert_eq!(decide(&f.0, &asked, true, NOW).unwrap()[0].state, State::Running);
        assert_eq!(waiting(&f.0, NOW), 0);
        assert!(decide(&f.0, &asked, true, NOW).is_err(), "a second press runs nothing");
        assert_eq!(report(&f.0, &asked.id, done(), NOW).unwrap()[0].result, "All pass.");
        assert!(report(&f.0, &asked.id, Report::default(), NOW).is_err(), "settled");
        // The same words can be sent again later, as a new request.
        assert_ne!(f.say(A, "Run the tests.", NOW + 2).unwrap().id, asked.id);
    }

    #[test]
    fn a_declined_request_cannot_be_repeated_and_waiting_ones_are_capped() {
        let f = Folder::new();
        let asked = f.say(A, "No", NOW).unwrap();
        decide(&f.0, &asked, false, NOW).unwrap();
        for again in ["No", "no.", " NO !"] {
            assert!(f.say(A, again, NOW + 1).unwrap_err().contains("declined"), "{again}");
        }
        for n in 0..MAX_WAITING_PER_CHAT {
            f.say(A, &format!("m{n}"), NOW).unwrap();
        }
        assert!(f.say(A, "more", NOW).unwrap_err().contains("not recorded"));
        for n in 0..MAX_WAITING - MAX_WAITING_PER_CHAT {
            f.say(&format!("p:{n}"), "m", NOW).unwrap();
        }
        assert!(f.say("p:new", "m", NOW).is_err());
        assert!(load(&f.0, NOW + LIFE_MS + 1).is_empty(), "requests lapse");
    }

    #[test]
    fn text_a_person_could_not_review_is_refused() {
        let f = Folder::new();
        for bad in ["", "  ", "/clear", "a\u{202e}b", "a\u{200b}b", "a\u{0}b", "a\u{e0041}b", &"x".repeat(MAX_TEXT + 1)] {
            assert!(f.say(A, bad, NOW).is_err(), "{bad:?}");
        }
        for c in ['\u{ad}', '\u{34f}', '\u{115f}', '\u{200c}', '\u{2028}', '\u{2800}', '\u{3164}', '\u{fe00}', '\u{fe0f}', '\u{200d}', '\u{e0100}', '\u{e01ef}'] {
            assert!(f.say(A, &format!("a{c}b"), NOW).is_err(), "{c:?}");
            assert!(f.say(A, &format!("{c}/clear"), NOW).is_err(), "{c:?}");
        }
        // Emoji parts are refused outside their place too.
        for bad in ["👍\u{fe0f}\u{fe0f}", "👩\u{200d}\u{200d}💻", "👩\u{200d}", "1\u{fe0f}"] {
            assert!(f.say(A, bad, NOW).is_err(), "{bad:?}");
        }
        assert!(f.say(B, "to myself", NOW).is_err());
        assert!(ask(&f.0, Kind::Start, A, "sh", "", "hi", NOW).is_err());
        assert!(f.say(A, "第一行\n第二行 👩‍💻 ❤️ 👁️‍🗨️ 👩🏽‍💻 1️⃣", NOW).is_ok());
        // Empty lines cannot hide what follows them.
        let gap = f.say(A, &format!("One{}Two\n\nThree", "\n \n".repeat(200)), NOW).unwrap();
        assert_eq!(gap.text, "One\n \n\nTwo\n\nThree");
    }

    #[test]
    fn an_action_without_an_end_becomes_unconfirmed() {
        let f = Folder::new();
        let asked = f.say(A, "Go", NOW).unwrap();
        // Approved late: the time counts from the approval, not from the request.
        let later = NOW + 2 * RUN_MS;
        decide(&f.0, &asked, true, later).unwrap();
        assert_eq!(load(&f.0, later + RUN_MS - 1)[0].state, State::Running);
        let end = later + RUN_MS + 1;
        assert_eq!(load(&f.0, end)[0].state, State::Unconfirmed);
        // The real end may still come, also after the file was written again. It counts once.
        f.say(A, "Next", end).unwrap();
        let done = || Report { state: Some(State::Done), result: "All pass.".into(), ..Report::default() };
        assert_eq!(report(&f.0, &asked.id, done(), end).unwrap()[0].result, "All pass.");
        assert!(report(&f.0, &asked.id, done(), end).is_err());
        // Old replies leave the file, not only the list.
        let text = || fs::read_to_string(f.0.join(FILE)).unwrap();
        prune(&f.0, end);
        assert!(text().contains("All pass."));
        prune(&f.0, end + LIFE_MS);
        assert_eq!(text(), "[]");
    }

    #[test]
    fn a_job_moves_only_by_a_known_step() {
        let f = Folder::new();
        let ask = |minutes: &str| ask(&f.0, Kind::MoveSchedule, A, "job", "Digest", minutes, NOW);
        assert!(["", "7", "-5", "030", "240"].iter().all(|m| ask(m).is_err()));
        assert_eq!(ask("30").unwrap().text, "30");
        assert_ne!(ask("30").unwrap().id, ask("60").unwrap().id);
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let f = Folder::new();
        f.say(A, "Go", NOW).unwrap();
        assert_eq!(fs::metadata(f.0.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
