//! A successful import authorizes no model turns. Only an explicit review can
//! open its new thread, and a separate single-use ticket can dispatch once.
use super::{Plan, LIMIT};
use crate::{agent_files::trusted_dir, codex_rpc::resume, discovery::uuid, import_links, Shared};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};
use tauri::State;

const REVIEW_TTL: Duration = Duration::from_secs(120);
const IMPORT_TTL: Duration = Duration::from_secs(900);
const CHANGED: &str =
    "The import or workspace changed, or a new turn is already present. Check Codex history.";
const EXPIRED: &str = "This import is no longer available for review. Check the thread in Codex.";
const BUSY: &str = "Another Codex review or turn is already open.";
const UNAVAILABLE: &str = "Could not verify this import. Check the exact thread in Codex.";

// Never take a filesystem path from a command, ledger or conversation. Search
// the dated Codex tree once after import and require a unique native filename.
fn find_rollout(home: &Path, sid: &str) -> Option<PathBuf> {
    if !uuid(sid) {
        return None;
    }
    let suffix = format!("-{sid}.jsonl");
    let mut remaining = 100_000usize;
    let mut pending = vec![(home.join("sessions"), 0)];
    let mut found = None;
    while let Some((root, level)) = pending.pop() {
        if !trusted_dir(&root) {
            return None;
        }
        for item in fs::read_dir(root).ok()? {
            remaining = remaining.checked_sub(1)?;
            let item = item.ok()?;
            let name = item.file_name();
            let Some(name) = name.to_str() else { continue };
            if level < 3 {
                if name.len() == if level == 0 { 4 } else { 2 }
                    && name.bytes().all(|b| b.is_ascii_digit())
                    && item.file_type().ok()?.is_dir()
                {
                    pending.push((item.path(), level + 1));
                }
            } else if name.starts_with("rollout-") && name.ends_with(&suffix) {
                if found.is_some() || !item.file_type().ok()?.is_file() {
                    return None;
                }
                found = Some(item.path());
            }
        }
    }
    found
}

#[derive(PartialEq, Eq)]
struct Stamp {
    #[cfg(unix)]
    id: (u64, u64),
    modified: Option<SystemTime>,
    bytes: u64,
}
fn stamp(path: &Path, directory: bool) -> Option<Stamp> {
    let m = path.symlink_metadata().ok()?;
    if (if directory { !m.is_dir() } else { !m.is_file() }) || path.canonicalize().ok()? != path {
        return None;
    }
    #[cfg(unix)]
    let id = {
        use std::os::unix::fs::MetadataExt;
        (m.dev(), m.ino())
    };
    Some(Stamp {
        #[cfg(unix)]
        id,
        modified: if directory {
            None
        } else {
            Some(m.modified().ok()?)
        },
        bytes: if directory { 0 } else { m.len() },
    })
}

// Reuse the editor's validated .git worktree backlink. Never execute Git
// helpers or open a path named by a transcript.
fn optional_file(path: &Path) -> Option<Option<Stamp>> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Some(None),
        _ => Some(Some(stamp(path, false)?)),
    }
}

fn context(plan: &Plan) -> Option<Vec<Option<Stamp>>> {
    use crate::agent_files::{primary_checkout, small_pointer};
    if plan.workspace.parent().is_none()
        || plan.workspace == plan.base
        || plan.home == plan.workspace
    {
        return None;
    }
    let mut files = vec![
        Some(stamp(&plan.workspace, true)?),
        Some(stamp(&plan.home, true)?),
        Some(stamp(&plan.binary, false)?),
    ];
    let dot = plan.workspace.join(".git");
    if matches!(dot.symlink_metadata(),Err(e) if e.kind()==io::ErrorKind::NotFound) {
        return Some(files);
    }
    let primary = primary_checkout(&plan.workspace)?.join(".git");
    let private = if primary == dot {
        dot
    } else {
        files.push(Some(stamp(&dot, false)?));
        let dir = plan
            .workspace
            .join(small_pointer(&dot)?.strip_prefix("gitdir: ")?)
            .canonicalize()
            .ok()?;
        if dir.parent()? != primary.join("worktrees") {
            return None;
        }
        dir
    };
    let head = private.join("HEAD");
    files.push(Some(stamp(&head, false)?));
    let value = small_pointer(&head)?;
    if let Some(name) = value.strip_prefix("ref: refs/heads/") {
        if name
            .split('/')
            .any(|part| part.is_empty() || part.starts_with('.') || part.contains(['\\', ':']))
        {
            return None;
        }
        files.push(optional_file(&primary.join("refs/heads").join(name))?);
        files.push(optional_file(&primary.join("packed-refs"))?);
    } else if !matches!(value.len(), 40 | 64) || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(files)
}

// Users may switch profile *before* opening the review. A settings change
// during or after review invalidates it. Never read the credential file.
type Profile = [Option<Stamp>; 3];
fn profile(plan: &Plan) -> Option<Profile> {
    Some([
        optional_file(&plan.home.join("auth.json"))?,
        optional_file(&plan.home.join("config.toml"))?,
        optional_file(&plan.workspace.join(".codex/config.toml"))?,
    ])
}

fn digest(path: &Path, n: u64) -> Option<[u8; 32]> {
    if n == 0 || n > LIMIT {
        return None;
    }
    let mut file = crate::text_io::open_read(path).ok()?.take(n);
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        let read = file.read(&mut buffer).ok()?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    (file.limit() == 0).then(|| hash.finalize().into())
}

struct Grant {
    plan: Plan,
    session: String,
    revision: String,
    source_sha: String,
    issued: Instant,
    rollout: PathBuf,
    original: Stamp,
    prefix: [u8; 32],
    context: Vec<Option<Stamp>>,
}

impl Grant {
    fn capture(plan: Plan, revision: &str, session: &str) -> Option<Self> {
        let preview = plan.preview().ok()?;
        if preview.revision != revision {
            return None;
        }
        let rollout = find_rollout(&plan.home, session)?;
        let original = stamp(&rollout, false)?;
        let grant = Self {
            prefix: digest(&rollout, original.bytes)?,
            context: context(&plan)?,
            plan,
            session: session.into(),
            revision: revision.into(),
            source_sha: preview.source_sha,
            issued: Instant::now(),
            rollout,
            original,
        };
        grant.pristine().then_some(grant)
    }

    fn pristine(&self) -> bool {
        let Some(before) = stamp(&self.rollout, false) else {
            return false;
        };
        #[cfg(unix)]
        if before.id != self.original.id {
            return false;
        }
        // thread/resume may append settings. No other activity is admissible.
        before.bytes >= self.original.bytes
            && digest(&self.rollout, self.original.bytes) == Some(self.prefix)
            && import_links::confirmed(
                &self.plan.home,
                &self.session,
                &self.plan.source,
                &self.source_sha,
            )
            && import_links::inspect(&self.rollout, &self.session).is_some_and(|p| {
                p.state == import_links::State::Pristine && p.cwd == self.plan.workspace
            })
            && stamp(&self.rollout, false) == Some(before)
    }
    fn validate(&self, engine: &Shared) -> bool {
        let current = engine
            .lock()
            .ok()
            .and_then(|e| e.import_plan(&self.plan.key).ok());
        current.as_ref() == Some(&self.plan)
            && self
                .plan
                .preview()
                .is_ok_and(|p| p.revision == self.revision)
            && context(&self.plan).as_ref() == Some(&self.context)
            && self.pristine()
            && self.issued.elapsed() < IMPORT_TTL
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Review {
    pub(crate) ticket: String,
    account: String,
    provider: String,
    model: String,
    workspace: PathBuf,
    expires_at: i64,
}
#[derive(Serialize)]
pub(crate) struct Status {
    pub(crate) phase: &'static str,
    pub(crate) turn: Option<String>,
}

struct Ready {
    ticket: String,
    deadline: Instant,
    process: resume::Prepared,
    profile: Profile,
    _expiry: std::sync::mpsc::Sender<()>,
}
struct Active {
    ticket: String,
    cancel: Arc<AtomicBool>,
    turn: Option<String>,
}
#[derive(Default)]
struct Slot {
    grant: Option<Arc<Grant>>,
    preparing: bool,
    ready: Option<Box<Ready>>,
    active: Option<Active>,
    closing: bool,
}
#[derive(Default)]
pub(crate) struct Controller(Mutex<Slot>);

fn not_sent() -> resume::Outcome {
    resume::Outcome {
        status: "notSent",
        answer: None,
        turn: None,
    }
}

impl Controller {
    pub(crate) fn register(&self, plan: Plan, revision: &str, sid: &str) {
        let grant = Grant::capture(plan, revision, sid).map(Arc::new);
        if let Ok(mut slot) = self.0.lock() {
            if !slot.closing && !slot.preparing && slot.active.is_none() && slot.ready.is_none() {
                slot.grant = grant;
            }
        }
    }
    pub(crate) fn review(
        self: &Arc<Self>,
        engine: &Shared,
        sid: &str,
        model: Option<&str>,
    ) -> Result<Review, String> {
        let grant = {
            let mut slot = self.0.lock().map_err(|_| UNAVAILABLE)?;
            if slot.closing {
                return Err(EXPIRED.into());
            }
            if slot.preparing || slot.ready.is_some() || slot.active.is_some() {
                return Err(BUSY.into());
            }
            let grant = slot
                .grant
                .as_ref()
                .filter(|g| g.session == sid)
                .cloned()
                .ok_or(EXPIRED)?;
            slot.preparing = true;
            grant
        };
        let prepare = || {
            if !grant.validate(engine) {
                return Err(CHANGED.to_owned());
            }
            let settings = profile(&grant.plan).ok_or(CHANGED)?;
            let mut cmd = grant.plan.command();
            cmd.args([
                "-c",
                "web_search=\"disabled\"",
                "-c",
                "sandbox_mode=\"read-only\"",
                "-c",
                "approval_policy=\"never\"",
            ]);
            let process =
                resume::prepare(&mut cmd, sid, &grant.plan.workspace, &grant.rollout, model)?;
            if !grant.validate(engine) || profile(&grant.plan).as_ref() != Some(&settings) {
                return Err(CHANGED.into());
            }
            Ok((process, settings))
        };
        let result = prepare();
        let mut slot = self.0.lock().map_err(|_| UNAVAILABLE)?;
        slot.preparing = false;
        let (process, settings) = result?;
        if slot.closing {
            return Err(EXPIRED.into());
        }
        let ticket = uuid::Uuid::new_v4().to_string();
        let ttl = REVIEW_TTL.min(IMPORT_TTL.saturating_sub(grant.issued.elapsed()));
        if ttl.is_zero() {
            return Err(EXPIRED.into());
        }
        let deadline = Instant::now() + ttl;
        let response = Review {
            ticket: ticket.clone(),
            account: process.account.clone(),
            model: process.model.clone(),
            provider: process.provider.clone(),
            workspace: grant.plan.workspace.clone(),
            expires_at: chrono::Utc::now().timestamp_millis() + ttl.as_millis() as i64,
        };
        // Never leave an abandoned preview's app-server running if the UI reloads.
        let weak = Arc::downgrade(self);
        let token = ticket.clone();
        let (expiry, closed) = std::sync::mpsc::channel();
        thread::Builder::new()
            .name("canvas-review-expiry".into())
            .spawn(move || {
                if !matches!(
                    closed.recv_timeout(deadline.saturating_duration_since(Instant::now())),
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout)
                ) {
                    return;
                }
                if let Some(service) = weak.upgrade() {
                    service.cancel_inner(&token, false);
                }
            })
            .map_err(|_| UNAVAILABLE)?;
        slot.ready = Some(Box::new(Ready {
            ticket,
            deadline,
            process,
            profile: settings,
            _expiry: expiry,
        }));
        Ok(response)
    }
    pub(crate) fn send(&self, engine: &Shared, ticket: &str, message: &str) -> resume::Outcome {
        if message.trim().is_empty()
            || message.encode_utf16().count() > 4000
            || message.contains('\0')
        {
            return not_sent();
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let (ready, grant) = {
            let Ok(mut slot) = self.0.lock() else {
                return not_sent();
            };
            if slot.closing
                || !slot
                    .ready
                    .as_ref()
                    .is_some_and(|r| r.ticket == ticket && Instant::now() < r.deadline)
            {
                return not_sent();
            }
            let (Some(ready), Some(grant)) = (slot.ready.take(), slot.grant.take()) else {
                return not_sent();
            };
            slot.active = Some(Active {
                ticket: ticket.to_owned(),
                cancel: cancel.clone(),
                turn: None,
            });
            (*ready, grant)
        };
        let result = ready.process.send(
            message,
            &cancel,
            |id| {
                if let Ok(mut slot) = self.0.lock() {
                    if let Some(active) = slot.active.as_mut() {
                        active.turn = Some(id.into())
                    }
                }
            },
            || {
                grant.validate(engine)
                    && profile(&grant.plan).as_ref() == Some(&ready.profile)
                    && Instant::now() < ready.deadline
            },
        );
        if let Ok(mut slot) = self.0.lock() {
            slot.active = None
        }
        result.unwrap_or_else(|_| not_sent())
    }
    pub(crate) fn cancel(&self, ticket: &str) -> bool {
        self.cancel_inner(ticket, true)
    }
    fn cancel_inner(&self, ticket: &str, stop_active: bool) -> bool {
        let Ok(mut slot) = self.0.lock() else {
            return false;
        };
        if stop_active {
            if let Some(active) = slot.active.as_ref().filter(|a| a.ticket == ticket) {
                active.cancel.store(true, Ordering::Release);
                return true;
            }
        }
        if !slot.ready.as_ref().is_some_and(|r| r.ticket == ticket) {
            return false;
        }
        let process = slot.ready.take();
        drop(slot);
        drop(process);
        true
    }
    pub(crate) fn status(&self, ticket: &str) -> Status {
        if let Ok(slot) = self.0.lock() {
            if let Some(active) = slot.active.as_ref().filter(|a| a.ticket == ticket) {
                let phase = if active.cancel.load(Ordering::Acquire) {
                    "stopping"
                } else if active.turn.is_some() {
                    "started"
                } else {
                    "sending"
                };
                return Status {
                    phase,
                    turn: active.turn.clone(),
                };
            }
        }
        Status {
            phase: "unknown",
            turn: None,
        }
    }
    pub(crate) fn shutdown(&self) {
        if let Ok(mut slot) = self.0.lock() {
            slot.closing = true;
            slot.grant = None;
            if let Some(active) = slot.active.as_ref() {
                active.cancel.store(true, Ordering::Release)
            }
            let idle = slot.ready.take();
            drop(slot);
            drop(idle);
            for _ in 0..40 {
                if self
                    .0
                    .lock()
                    .is_ok_and(|slot| slot.active.is_none() && !slot.preparing)
                {
                    break;
                }
                thread::sleep(Duration::from_millis(40));
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn codex_continue_review(
    state: State<'_, Shared>,
    control: State<'_, Arc<Controller>>,
    session: String,
    model: Option<String>,
) -> Result<Review, String> {
    let (engine, controller) = (state.inner().clone(), control.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        controller.review(&engine, &session, model.as_deref())
    })
    .await
    .map_err(|_| UNAVAILABLE.to_owned())?
}
#[tauri::command]
pub(crate) async fn codex_continue_send(
    state: State<'_, Shared>,
    control: State<'_, Arc<Controller>>,
    ticket: String,
    message: String,
) -> Result<resume::Outcome, String> {
    let (engine, controller) = (state.inner().clone(), control.inner().clone());
    tauri::async_runtime::spawn_blocking(move || controller.send(&engine, &ticket, &message))
        .await
        .map_err(|_| "Turn outcome unknown. Check Codex before retrying.".to_owned())
}
#[tauri::command]
pub(crate) async fn codex_continue_cancel(
    control: State<'_, Arc<Controller>>,
    ticket: String,
) -> Result<bool, String> {
    let controller = control.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.cancel(&ticket))
        .await
        .map_err(|_| UNAVAILABLE.to_owned())
}
#[tauri::command]
pub(crate) fn codex_continue_status(control: State<'_, Arc<Controller>>, ticket: String) -> Status {
    control.status(&ticket)
}
