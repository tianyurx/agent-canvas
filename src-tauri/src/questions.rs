//! One-use routes to live, Canvas-owned transports. No path, command or
//! provider request identifier is accepted from the renderer.
pub(crate) mod portable;
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use uuid::Uuid;

const CLOSED: &str = "This request is no longer available. Check the active turn.";
const INVALID: &str = "The question or response is invalid. Review the request again.";
const UNKNOWN: &str =
    "Delivery is unconfirmed. Check the original turn before doing anything else.";
static MAIN: OnceLock<tauri::AppHandle> = OnceLock::new();
pub(crate) fn install(app: tauri::AppHandle) {
    let _ = MAIN.set(app);
}
fn changed() {
    if let Some(window) = MAIN.get().and_then(|app| app.get_webview_window("main")) {
        // The signal carries no prompts or answers. The main window requests
        // current rows separately, including after a WebView reload.
        let _ = window.eval("window.dispatchEvent(new Event('canvas-questions-changed'))");
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct Choice {
    pub(crate) label: String,
    pub(crate) description: String,
    pub(crate) grant: bool,
}
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Field {
    pub(crate) question: String,
    pub(crate) options: Vec<Choice>,
    pub(crate) multi: bool,
    pub(crate) free: bool,
}
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Prompt {
    pub(crate) title: String,
    pub(crate) detail: String,
    pub(crate) fields: Vec<Field>,
    pub(crate) permission: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PendingView {
    pub(crate) id: String,
    pub(crate) node: String,
    pub(crate) harness: String,
    pub(crate) expires_at: u64,
    pub(crate) prompt: Prompt,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Response {
    pub(crate) picks: Vec<usize>,
    pub(crate) text: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Answer {
    pub(crate) cancel: bool,
    pub(crate) fields: Vec<Response>,
}
fn plain(s: &str) -> bool {
    !s.chars().any(|c| {
        (c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
            || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
    })
}
fn bounded(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.len() <= max && plain(s)
}
impl Prompt {
    fn valid(&self) -> bool {
        bounded(&self.title, 256)
            && self.detail.len() <= 8192
            && plain(&self.detail)
            && (1..=8).contains(&self.fields.len())
            && (!self.permission || self.fields.len() == 1)
            && self.fields.iter().all(|f| {
                bounded(&f.question, 2048)
                    && f.options.len() <= 12
                    && (!f.options.is_empty() || f.free)
                    && (!self.permission || (!f.multi && !f.free))
                    && f.options.iter().enumerate().all(|(i, o)| {
                        (!o.grant || self.permission)
                            && bounded(&o.label, 256)
                            && o.description.len() <= 1024
                            && plain(&o.description)
                            && !f.options[..i]
                                .iter()
                                .any(|prev| prev.label.trim() == o.label.trim())
                    })
            })
    }
    fn accepts(&self, answer: &Answer) -> bool {
        if answer.cancel {
            return answer.fields.is_empty();
        }
        self.fields.len() == answer.fields.len()
            && self.fields.iter().zip(&answer.fields).all(|(f, r)| {
                if r.picks.is_empty() {
                    f.free
                        && !r.text.trim().is_empty()
                        && r.text.encode_utf16().count() <= 1000
                        && plain(&r.text)
                } else {
                    r.text.is_empty()
                        && (f.multi || r.picks.len() == 1)
                        && r.picks.len() <= f.options.len()
                        && r.picks.iter().all(|i| *i < f.options.len())
                        && r.picks.windows(2).all(|w| w[0] < w[1])
                }
            })
    }
}

#[derive(Clone)]
pub(crate) struct Route {
    key: Uuid,
    node: String,
    harness: String,
    retired: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    deadline: Instant,
}
struct Row {
    view: PendingView,
    route: Route,
    claimed: bool,
    submission: Option<Submission>,
}
static ROWS: Mutex<Vec<Row>> = Mutex::new(Vec::new());
pub(crate) struct Pending {
    id: String,
}
pub(crate) struct Submission {
    pub(crate) answer: Answer,
    ack: mpsc::Sender<()>,
}
impl Submission {
    pub(crate) fn submitted(self) {
        let _ = self.ack.send(());
    }
}
impl Route {
    pub(crate) fn new(node: &str, harness: &str, stop: Arc<AtomicBool>, deadline: Instant) -> Self {
        Self {
            key: Uuid::new_v4(),
            node: node.to_owned(),
            harness: harness.to_owned(),
            retired: Arc::new(AtomicBool::new(false)),
            stop,
            deadline,
        }
    }
    fn live(&self) -> bool {
        !self.retired.load(Ordering::Acquire)
            && !self.stop.load(Ordering::Acquire)
            && Instant::now() < self.deadline
    }
    pub(crate) fn open(&self, prompt: Prompt) -> Result<Pending, String> {
        if !prompt.valid() {
            return Err(INVALID.into());
        }
        let id = Uuid::new_v4().simple().to_string();
        let expires_at = (SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            + self.deadline.saturating_duration_since(Instant::now()))
        .as_millis() as u64;
        let view = PendingView {
            id: id.clone(),
            node: self.node.clone(),
            harness: self.harness.clone(),
            expires_at,
            prompt,
        };
        {
            let mut rows = ROWS.lock().map_err(|_| CLOSED)?;
            rows.retain(|r| r.route.live());
            if !self.live()
                || rows.len() >= 64
                || rows.iter().filter(|r| r.route.key == self.key).count() >= 8
            {
                return Err(CLOSED.into());
            }
            rows.push(Row {
                view,
                route: self.clone(),
                claimed: false,
                submission: None,
            });
        }
        changed();
        Ok(Pending { id })
    }
    pub(crate) fn invalidate(&self) {
        self.retired.store(true, Ordering::Release);
        if let Ok(mut rows) = ROWS.lock() {
            let before = rows.len();
            rows.retain(|row| row.route.key != self.key);
            if rows.len() != before {
                drop(rows);
                changed()
            }
        }
    }
}
impl Pending {
    pub(crate) fn try_answer(&self) -> Result<Option<Submission>, String> {
        let mut rows = ROWS.lock().map_err(|_| CLOSED)?;
        let row = rows
            .iter_mut()
            .find(|row| row.view.id == self.id && row.route.live())
            .ok_or(CLOSED)?;
        Ok(row.submission.take())
    }
}
impl Drop for Pending {
    fn drop(&mut self) {
        if let Ok(mut rows) = ROWS.lock() {
            rows.retain(|row| row.view.id != self.id);
        }
        changed()
    }
}
fn list(route: Option<Uuid>) -> Result<Vec<PendingView>, String> {
    Ok(ROWS
        .lock()
        .map_err(|_| CLOSED)?
        .iter()
        .filter(|row| {
            route.is_none_or(|key| row.route.key == key) && !row.claimed && row.route.live()
        })
        .map(|r| r.view.clone())
        .collect())
}
fn claim(route: Option<Uuid>, id: &str, answer: Answer) -> Result<mpsc::Receiver<()>, String> {
    let mut rows = ROWS.lock().map_err(|_| CLOSED)?;
    let row = rows
        .iter_mut()
        .find(|r| {
            r.view.id == id
                && route.is_none_or(|key| r.route.key == key)
                && !r.claimed
                && r.route.live()
        })
        .ok_or(CLOSED)?;
    if !row.view.prompt.accepts(&answer) {
        return Err(INVALID.into());
    }
    let (ack, rx) = mpsc::channel();
    row.claimed = true;
    row.submission = Some(Submission { answer, ack });
    Ok(rx)
}

#[tauri::command]
pub(crate) fn pending_questions(window: tauri::WebviewWindow) -> Result<Vec<PendingView>, String> {
    if window.label() != "main" {
        return Err(CLOSED.into());
    }
    list(None)
}
#[tauri::command]
pub(crate) async fn answer_question(
    window: tauri::WebviewWindow,
    id: String,
    answer: Answer,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(CLOSED.into());
    }
    let rx = claim(None, &id, answer)?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(5)))
        .await
        .map_err(|_| UNKNOWN)?
        .map_err(|_| UNKNOWN.to_owned())
}
#[cfg(test)]
pub(crate) mod testing {
    use super::*;
    pub(crate) fn by_node(node: &str) -> Option<PendingView> {
        super::list(None)
            .unwrap()
            .into_iter()
            .find(|item| item.node == node)
    }
    pub(crate) fn submit(id: &str, answer: Answer) -> mpsc::Receiver<()> {
        super::claim(None, id, answer).unwrap()
    }
    pub(crate) fn list(route: &Route) -> Vec<PendingView> {
        super::list(Some(route.key)).unwrap()
    }
    pub(crate) fn reply(route: &Route, id: &str, answer: Answer) -> Result<(), String> {
        super::claim(Some(route.key), id, answer).map(|_| ())
    }
}

#[cfg(test)]
mod tests;
