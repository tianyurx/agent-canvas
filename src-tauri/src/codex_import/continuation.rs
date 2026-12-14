//! A successful import authorizes no model turns. Only an explicit review can
//! open its new thread, and a separate single-use ticket can dispatch once.
pub(crate) mod checkpoint;
use super::{
    checked_files::{digest, optional_file, stamp, Stamp},
    Plan,
};
use crate::{agent_files::trusted_dir, codex_rpc::resume, discovery::uuid, import_links, Shared};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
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

fn context(plan: &Plan) -> Option<Vec<Option<Stamp>>> {
    if plan.workspace.parent().is_none()
        || plan.workspace == plan.base
        || plan.home == plan.workspace
    {
        return None;
    }
    let files = vec![
        Some(stamp(&plan.workspace, true)?),
        Some(stamp(&plan.home, true)?),
        Some(stamp(&plan.binary, false)?),
    ];
    // Plan::preview now verifies the checkout from the original consent onward.
    Some(files)
}

// Users may switch profile *before* opening the review. A settings change
// during or after review invalidates it. Never read the credential file.
#[derive(PartialEq, Serialize)]
struct Profile {
    auth: Option<Stamp>,
    config: [Option<Stamp>; 2],
}
fn profile(plan: &Plan) -> Option<Profile> {
    Some(Profile {
        auth: optional_file(&plan.home.join("auth.json"))?,
        config: [
            optional_file(&plan.home.join("config.toml"))?,
            optional_file(&plan.workspace.join(".codex/config.toml"))?,
        ],
    })
}

struct Grant {
    plan: Plan,
    checkout: Option<super::checkout::View>,
    session: String,
    revision: String,
    source_sha: String,
    issued: Instant,
    rollout: PathBuf,
    original: Stamp,
    prefix: [u8; 32],
    context: Vec<Option<Stamp>>,
    after_turn: Option<String>,
    native_turns: usize,
    saved: Option<checkpoint::Saved>,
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
            checkout: preview.checkout,
            plan,
            session: session.into(),
            revision: revision.into(),
            source_sha: preview.source_sha,
            issued: Instant::now(),
            rollout,
            original,
            after_turn: None,
            native_turns: 0,
            saved: None,
        };
        grant.history(None)?;
        Some(grant)
    }

    // A review can append settings, but no intervening user turn. Advancing
    // the checkpoint requires exactly one new turn with our text and receipt.
    fn history(&self, advance: Option<import_links::ExpectedTurn<'_>>) -> Option<Stamp> {
        let before = stamp(&self.rollout, false)?;
        #[cfg(unix)]
        if before.id != self.original.id {
            return None;
        }
        if before.bytes < self.original.bytes
            || digest(&self.rollout, self.original.bytes) != Some(self.prefix)
            || !import_links::confirmed(
                &self.plan.home,
                &self.session,
                &self.plan.source,
                &self.source_sha,
            )
        {
            return None;
        }
        let record = import_links::inspect_request(&self.rollout, &self.session, advance)?;
        let expected = advance.map(|req| req.id).or(self.after_turn.as_deref());
        let state = match advance.map(|req| req.end) {
            Some(import_links::ExpectedEnd::Reply { .. }) => import_links::State::Replied,
            _ if expected.is_some() => import_links::State::Interrupted,
            _ => import_links::State::Pristine,
        };
        (record.cwd == self.plan.workspace
            && record.state == state
            && record.turn_id.as_deref() == expected
            && record.native_turns == self.native_turns + usize::from(advance.is_some())
            && stamp(&self.rollout, false)? == before)
            .then_some(before)
    }

    fn interrupted(mut self, engine: &Shared, turn: &str, message: &str) -> Option<Self> {
        let boundary = self.history(Some(import_links::ExpectedTurn {
            id: turn,
            message,
            end: import_links::ExpectedEnd::Interrupted,
        }))?;
        let prefix = digest(&self.rollout, boundary.bytes)?;
        if stamp(&self.rollout, false)? != boundary {
            return None;
        }
        // Do not extend the original import lifetime, rebase the checkout or
        // retain the user's text. A fresh account/model review is mandatory.
        self.original = boundary;
        self.prefix = prefix;
        self.after_turn = Some(turn.to_owned());
        self.native_turns += 1;
        self.saved = None;
        self.validate(engine).then_some(self)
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
            && find_rollout(&self.plan.home, &self.session).as_ref() == Some(&self.rollout)
            && self.saved_is_live()
            && self.history(None).is_some()
            && self.issued.elapsed() < IMPORT_TTL
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Review {
    pub(crate) ticket: String,
    draft_scope: Option<String>,
    after_turn: Option<String>,
    checkout: Option<super::checkout::View>,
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
    draft: Option<resume::DraftScope>,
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
        review_available: false,
        account_changed: false,
        recoverable: false,
        history_matched: false,
        answer: None,
        turn: None,
    }
}

impl Controller {
    pub(crate) fn register(&self, plan: Plan, revision: &str, sid: &str) {
        let grant = Grant::capture(plan, revision, sid).map(Arc::new);
        if let Ok(mut slot) = self.0.lock() {
            if !slot.closing && !slot.preparing && slot.active.is_none() && slot.ready.is_none() {
                slot.draft = None;
                slot.grant = grant;
            }
        }
    }
    pub(crate) fn review(
        self: &Arc<Self>,
        engine: &Shared,
        sid: &str,
        model: Option<&str>,
        after_turn: Option<&str>,
    ) -> Result<Review, String> {
        self.review_with_checkpoint(engine, sid, model, after_turn, None)
    }

    pub(crate) fn review_with_checkpoint(
        self: &Arc<Self>,
        engine: &Shared,
        sid: &str,
        model: Option<&str>,
        after_turn: Option<&str>,
        reopen: Option<&checkpoint::Reopen>,
    ) -> Result<Review, String> {
        let current = {
            let mut slot = self.0.lock().map_err(|_| UNAVAILABLE)?;
            if slot.closing {
                return Err(EXPIRED.into());
            }
            if slot.preparing || slot.ready.is_some() || slot.active.is_some() {
                return Err(BUSY.into());
            }
            slot.preparing = true;
            slot.grant
                .as_ref()
                .filter(|g| {
                    g.saved.is_none() && g.session == sid && g.after_turn.as_deref() == after_turn
                })
                .cloned()
        };
        let prepare = || {
            let grant = match reopen {
                Some(request) => request.restore(engine, sid, after_turn)?,
                None => current.ok_or(EXPIRED)?,
            };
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
            Ok((process, settings, grant))
        };
        let result = prepare();
        let mut slot = self.0.lock().map_err(|_| UNAVAILABLE)?;
        slot.preparing = false;
        let (process, settings, grant) = result?;
        if slot.closing {
            return Err(EXPIRED.into());
        }
        let ticket = uuid::Uuid::new_v4().to_string();
        let mut ttl = REVIEW_TTL.min(IMPORT_TTL.saturating_sub(grant.issued.elapsed()));
        if let Some(saved) = &grant.saved {
            let remaining = saved
                .expires_at
                .saturating_sub(chrono::Utc::now().timestamp_millis())
                .max(0) as u64;
            ttl = ttl.min(Duration::from_millis(remaining));
        }
        if ttl.is_zero() {
            return Err(EXPIRED.into());
        }
        let deadline = Instant::now() + ttl;
        let previous = slot.draft.take();
        if grant.saved.is_none() {
            slot.draft =
                process.draft_scope((&grant.revision, &grant.after_turn, &settings), previous);
        }
        let response = Review {
            ticket: ticket.clone(),
            draft_scope: slot.draft.as_ref().map(|scope| scope.label.clone()),
            after_turn: grant.after_turn.clone(),
            checkout: grant.checkout.clone(),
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
        slot.grant = Some(grant);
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
            slot.draft = None;
            slot.active = Some(Active {
                ticket: ticket.to_owned(),
                cancel: cancel.clone(),
                turn: None,
            });
            (*ready, grant)
        };
        let mut started = None;
        let mut claiming = false;
        let mut auth_changed = false;
        let model = ready.process.model.clone();
        let result = ready.process.send(
            message,
            &cancel,
            |id| {
                started = Some(id.to_owned());
                if let Ok(mut slot) = self.0.lock() {
                    if let Some(active) = slot.active.as_mut() {
                        active.turn = Some(id.into())
                    }
                }
            },
            || {
                if !grant.validate(engine) || Instant::now() >= ready.deadline {
                    return false;
                }
                let Some(current) = profile(&grant.plan) else {
                    return false;
                };
                if current != ready.profile {
                    auth_changed = current.auth != ready.profile.auth
                        && current.config == ready.profile.config;
                    return false;
                }
                // Even an unsuccessful claim can leave the checkpoint uncertain.
                claiming = true;
                grant.consume()
            },
        );
        let mut outcome = result.unwrap_or_else(|reason| resume::Outcome {
            account_changed: auth_changed || reason == resume::NotSent::AccountChanged,
            ..not_sent()
        });
        // A missing or delayed local write never invalidates an RPC reply,
        // restores a consumed ticket or triggers another send.
        if let ("replied", Some(id), Some(answer)) = (
            outcome.status,
            outcome.turn.as_deref(),
            outcome.answer.as_deref(),
        ) {
            outcome.history_matched = started.as_deref() == Some(id)
                && grant
                    .history(Some(import_links::ExpectedTurn {
                        id,
                        message,
                        end: import_links::ExpectedEnd::Reply {
                            model: &model,
                            answer,
                        },
                    }))
                    .is_some();
        }
        // Only the original, still-valid evidence can survive an account switch
        // before dispatch. Discard the server, draft and ticket in every case.
        let can_review = outcome.status == "notSent"
            && outcome.account_changed
            && started.is_none()
            && !claiming
            && !cancel.load(Ordering::Acquire)
            && Instant::now() < ready.deadline
            && grant.validate(engine)
            && profile(&grant.plan).is_some_and(|current| current.config == ready.profile.config);
        let next = if can_review {
            Some(grant)
        } else if outcome.status == "interrupted" && started == outcome.turn {
            started
                .and_then(|id| {
                    Arc::try_unwrap(grant)
                        .ok()?
                        .interrupted(engine, &id, message)
                })
                .map(Arc::new)
        } else {
            None
        };
        if let Ok(mut slot) = self.0.lock() {
            slot.active = None;
            if !slot.closing {
                outcome.review_available = can_review
                    && !cancel.load(Ordering::Acquire)
                    && Instant::now() < ready.deadline;
                slot.grant = next.filter(|_| !can_review || outcome.review_available);
                outcome.recoverable = outcome.status == "interrupted" && slot.grant.is_some();
            }
        }
        outcome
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
            slot.draft = None;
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
    after_turn: Option<String>,
    reopen: Option<checkpoint::Reopen>,
) -> Result<Review, String> {
    let (engine, controller) = (state.inner().clone(), control.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(req) = reopen {
            controller.review_with_checkpoint(
                &engine,
                &session,
                model.as_deref(),
                after_turn.as_deref(),
                Some(&req),
            )
        } else {
            controller.review(&engine, &session, model.as_deref(), after_turn.as_deref())
        }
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
