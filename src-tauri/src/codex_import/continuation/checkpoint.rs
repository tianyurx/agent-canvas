//! A user may save one verified interruption for a new review after restart.
//! The opaque receipt carries no IDs, paths, message, credentials or send ticket.
//! Only the importer and the verified local history can reconstruct the grant.
use super::{
    context, digest, find_rollout, stamp, Controller, Grant, Plan, Shared, BUSY, CHANGED,
    UNAVAILABLE,
};
use crate::{
    agent_files::hex,
    codex_import::Preview,
    discovery::uuid,
    import_links::{self, Prior, Progress, State},
    text_io::{self, Document},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Instant,
};

const LIFETIME_MS: i64 = 24 * 60 * 60 * 1000;
const DIRECTORY: &str = "Library/Application Support/dev.tianyurx.agentcanvas/Checkpoints";
const STORAGE: &str =
    "Could not save a private checkpoint. Check folder access and available space.";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Saved {
    pub(crate) proof: String,
    pub(crate) expires_at: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Reopen {
    pub(crate) id: String,
    pub(crate) revision: String,
    pub(crate) proof: String,
}

#[derive(Serialize)]
pub(crate) struct Previous {
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    checkpoint: Option<Saved>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    proof: String,
    bytes: u64,
    expires_at: i64,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn location(base: &Path, key: &str, session: &str) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") || !uuid(key.strip_prefix("s:")?) || !uuid(session) {
        return None;
    }
    let name = hex(&Sha256::digest(format!("v1/{key}/{session}")));
    Some(base.join(DIRECTORY).join(format!("stop-v1-{name}.toml")))
}

fn private(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: geteuid takes no arguments and returns our own effective UID.
        let owner = unsafe { libc::geteuid() };
        let restricted = |p: &Path, dir: bool| {
            p.symlink_metadata().is_ok_and(|m| {
                m.uid() == owner
                    && m.mode() & 0o077 == 0
                    && if dir {
                        m.is_dir()
                    } else {
                        m.is_file() && m.nlink() == 1 && m.len() <= 512
                    }
            })
        };
        path.parent().is_some_and(|d| restricted(d, true)) && restricted(path, false)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        false
    }
}

fn empty() -> Document {
    Document {
        text: String::new(),
        exists: false,
    }
}

fn load(path: &Path) -> Option<(Receipt, Document)> {
    if !private(path) {
        return None;
    }
    let doc = text_io::read(path).ok()?;
    let saved: Receipt = toml::from_str(&doc.text).ok()?;
    if saved.proof.len() != 64
        || !saved.proof.bytes().all(|c| c.is_ascii_hexdigit())
        || saved.bytes == 0
        || saved.bytes > 16 * 1024 * 1024
    {
        return None;
    }
    Some((saved, doc))
}

fn valid(expiry: i64) -> bool {
    matches!(expiry.checked_sub(now()), Some(1..=LIFETIME_MS))
}

fn forget(path: &Path, proof: &str) -> bool {
    let Some((saved, before)) = load(path) else {
        return false;
    };
    saved.proof == proof && text_io::publish(path, &before, &empty(), || Ok(())).is_ok()
}

// A preview is read-only. Sweep only this feature's well-formed expired
// receipts after an explicit save. An inaccessible file is never followed.
fn prune(folder: &Path) {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return;
    };
    let time = now();
    for item in entries.take(256).flatten() {
        let path = item.path();
        let ours = item
            .file_name()
            .to_str()
            .and_then(|s| s.strip_prefix("stop-v1-")?.strip_suffix(".toml"))
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
        if !ours {
            continue;
        }
        if let Some((r, before)) = load(&path) {
            if r.expires_at <= time {
                let _ = text_io::publish(&path, &before, &empty(), || Ok(()));
            }
        }
    }
}

fn fingerprint(grant: &Grant, expires_at: i64) -> Option<String> {
    #[cfg(unix)]
    let file = grant.original.id;
    #[cfg(not(unix))]
    let file = ();
    // Settings-only appends during review are allowed. The saved byte
    // boundary, file identity, turn count and immutable prefix must all match.
    let fields = serde_json::to_vec(&(
        "canvas-stop-v1",
        &grant.revision,
        &grant.session,
        &grant.after_turn,
        grant.native_turns,
        &grant.rollout,
        file,
        grant.original.bytes,
        grant.prefix,
        &grant.context,
        import_links::confirmed_at(
            &grant.plan.home,
            &grant.session,
            &grant.plan.source,
            &grant.source_sha,
        )?,
        expires_at,
    ))
    .ok()?;
    Some(hex(&Sha256::digest(fields)))
}

impl Grant {
    fn persist(&self) -> Result<Saved, String> {
        if self.after_turn.is_none() || self.saved.is_some() {
            return Err(CHANGED.into());
        }
        let path = location(&self.plan.base, &self.plan.key, &self.session).ok_or(STORAGE)?;
        let expires_at = now() + LIFETIME_MS;
        let proof = fingerprint(self, expires_at).ok_or(STORAGE)?;
        let after = Document {
            exists: true,
            text: format!(
                "proof = \"{proof}\"\nbytes = {}\nexpires_at = {expires_at}\n",
                self.original.bytes
            ),
        };
        let before = text_io::read(&path).map_err(|_| STORAGE)?;
        if before.exists && !load(&path).is_some_and(|(old, _)| old.expires_at <= now()) {
            return Err(STORAGE.into());
        }
        text_io::publish(&path, &before, &after, || {
            if private(&path) {
                Ok(())
            } else {
                Err(STORAGE.into())
            }
        })
        .map_err(|_| STORAGE)?;
        if let Some(folder) = path.parent() {
            prune(folder);
        }
        Ok(Saved { proof, expires_at })
    }

    pub(super) fn saved_is_live(&self) -> bool {
        let Some(saved) = &self.saved else {
            return true;
        };
        valid(saved.expires_at)
            && fingerprint(self, saved.expires_at).as_ref() == Some(&saved.proof)
            && location(&self.plan.base, &self.plan.key, &self.session)
                .and_then(|path| load(&path))
                .is_some_and(|(r, _)| {
                    r.proof == saved.proof
                        && r.expires_at == saved.expires_at
                        && r.bytes == self.original.bytes
                })
            && matches!(import_links::prior(&self.plan.home,&self.plan.source,&self.source_sha),
                Prior::Exact(sid) if sid==self.session)
    }

    // Consume before the RPC write. An uncertain send can never recover
    // a second time by reopening the old checkpoint in another process.
    pub(super) fn consume(&self) -> bool {
        let Some(saved) = &self.saved else {
            return true;
        };
        valid(saved.expires_at)
            && location(&self.plan.base, &self.plan.key, &self.session)
                .is_some_and(|p| forget(&p, &saved.proof))
    }

    fn restore(
        plan: &Plan,
        preview: &Preview,
        sid: &str,
        progress: &Progress,
        rollout: PathBuf,
    ) -> Option<Self> {
        if progress.state != State::Interrupted
            || progress.cwd != plan.workspace
            || progress.native_turns == 0
        {
            return None;
        }
        let path = location(&plan.base, &plan.key, sid)?;
        let (r, _) = load(&path)?;
        if !valid(r.expires_at) {
            return None;
        }
        let mut original = stamp(&rollout, false)?;
        if original.bytes < r.bytes {
            return None;
        }
        original.bytes = r.bytes;
        let grant = Self {
            plan: plan.clone(),
            checkout: preview.checkout.clone(),
            session: sid.into(),
            revision: preview.revision.clone(),
            source_sha: preview.source_sha.clone(),
            issued: Instant::now(),
            prefix: digest(&rollout, r.bytes)?,
            rollout,
            original,
            context: context(plan)?,
            after_turn: Some(progress.turn_id.clone()?),
            native_turns: progress.native_turns,
            saved: Some(Saved {
                proof: r.proof.clone(),
                expires_at: r.expires_at,
            }),
        };
        if fingerprint(&grant, r.expires_at)? != r.proof {
            return None;
        }
        grant.history(None)?;
        Some(grant)
    }
}

fn inspect(plan: &Plan, preview: &Preview) -> Option<(Previous, Option<Grant>)> {
    let mut previous = Previous {
        status: "unverified",
        session: None,
        turn: None,
        checkpoint: None,
    };
    match import_links::prior(&plan.home, &plan.source, &preview.source_sha) {
        Prior::None => return None,
        Prior::Unverified => {}
        Prior::Changed => previous.status = "changed",
        Prior::Ambiguous => previous.status = "ambiguous",
        Prior::Exact(sid) => {
            if let Some((path, progress)) = find_rollout(&plan.home, &sid)
                .and_then(|path| Some((path.clone(), import_links::inspect(&path, &sid)?)))
                .filter(|(_, p)| {
                    p.cwd == plan.workspace
                        && import_links::confirmed_at(
                            &plan.home,
                            &sid,
                            &plan.source,
                            &preview.source_sha,
                        )
                        .is_some_and(|at| {
                            p.state == State::Pristine || p.started >= at.saturating_mul(1000)
                        })
                })
            {
                previous.session = Some(sid.clone());
                previous.turn = progress.turn_id.clone();
                previous.status = match progress.state {
                    State::Pristine => "pristine",
                    State::Started => "started",
                    State::Interrupted => "interrupted",
                    State::Failed => "failed",
                    State::Replied => "replied",
                };
                let grant = Grant::restore(plan, preview, &sid, &progress, path);
                previous.checkpoint = grant.as_ref().and_then(|g| g.saved.clone());
                return Some((previous, grant));
            }
        }
    }
    Some((previous, None))
}

impl Plan {
    pub(crate) fn import_preview(&self) -> Result<Preview, String> {
        let mut preview = self.preview()?;
        preview.previous = inspect(self, &preview).map(|p| p.0);
        Ok(preview)
    }
}

impl Reopen {
    pub(super) fn restore(
        &self,
        engine: &Shared,
        session: &str,
        turn: Option<&str>,
    ) -> Result<Arc<Grant>, String> {
        let plan = engine
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .import_plan(&self.id)?;
        let preview = plan.preview()?;
        if preview.revision != self.revision {
            return Err(CHANGED.into());
        }
        let (_, Some(grant)) = inspect(&plan, &preview).ok_or(CHANGED)? else {
            return Err(CHANGED.into());
        };
        if grant.session != session
            || grant.after_turn.as_deref() != turn
            || grant.saved.as_ref().is_none_or(|s| s.proof != self.proof)
        {
            return Err(CHANGED.into());
        }
        Ok(Arc::new(grant))
    }
}

impl Controller {
    pub(crate) fn save(&self, engine: &Shared, session: &str, turn: &str) -> Result<Saved, String> {
        let mut slot = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if slot.closing || slot.active.is_some() || slot.preparing || slot.ready.is_some() {
            return Err(BUSY.into());
        }
        let grant = slot
            .grant
            .as_ref()
            .filter(|g| g.session == session && g.after_turn.as_deref() == Some(turn))
            .ok_or(CHANGED)?;
        if !grant.validate(engine) {
            return Err(CHANGED.into());
        }
        let saved = grant.persist()?;
        // Further review now requires the single-use saved copy, even here.
        slot.grant = None;
        Ok(saved)
    }
}

#[tauri::command]
pub(crate) async fn codex_checkpoint_save(
    state: tauri::State<'_, Shared>,
    control: tauri::State<'_, Arc<Controller>>,
    session: String,
    turn: String,
) -> Result<Saved, String> {
    let (engine, control) = (state.inner().clone(), control.inner().clone());
    tauri::async_runtime::spawn_blocking(move || control.save(&engine, &session, &turn))
        .await
        .map_err(|_| UNAVAILABLE.to_owned())?
}

#[tauri::command]
pub(crate) async fn codex_checkpoint_forget(
    state: tauri::State<'_, Shared>,
    id: String,
    session: String,
    proof: String,
) -> Result<bool, String> {
    crate::blocking(&state, move |e| {
        Ok(location(&e.home, &id, &session).is_some_and(|p| forget(&p, &proof)))
    })
    .await
}

#[cfg(all(test, target_os = "macos"))]
mod tests;
