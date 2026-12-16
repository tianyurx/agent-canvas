// Local Conductor main sessions only. No app database writes, terminal input,
// clipboard replacement or synthetic Return. The macOS adapter invokes one
// bound Send control. A successful accessibility call alone is not a receipt.
use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Outcome {
    Posted,
    Unconfirmed,
    Blocked { reason: String },
}

pub fn access(prompt: bool) -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        return mac::canvas_conductor_access(prompt);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = prompt;
        false
    }
}

pub fn send(
    shared: &crate::Shared,
    id: &str,
    revision: &str,
    text: &str,
    model: Option<&str>,
) -> Outcome {
    #[cfg(target_os = "macos")]
    let result = local::submit(shared, id, revision, text, model);
    #[cfg(not(target_os = "macos"))]
    let result: Result<Outcome, String> = {
        let _ = (shared, id, revision, text, model);
        Err("Direct Conductor messages require macOS.".into())
    };
    result.unwrap_or_else(|reason| Outcome::Blocked { reason })
}

#[cfg(any(target_os = "macos", test))]
pub(crate) mod local {
    use super::Outcome;
    use crate::{
        discovery::{uuid, Engine},
        handoff::{route_revision, route_sql, OPEN_CHAT},
    };
    use rusqlite::{params, Connection};

    #[derive(Debug, PartialEq)]
    pub(crate) struct Target {
        pub project: String,
        pub workspace: String,
        pub session: String,
        pub provider: String,
        pub model: String,
        cursor: i64,
    }

    pub(crate) fn validate(text: &str) -> Result<(), String> {
        if text.is_empty()
            || text.chars().count() > 8000
            || text.contains('\0')
            || text.contains('\r')
            || text.trim() != text
            || text.starts_with('/')
        {
            return Err(
                "Use 1–8,000 characters of plain text. Use Copy & open for slash commands.".into(),
            );
        }
        Ok(())
    }

    pub(crate) fn target(db: &Connection, session: &str, revision: &str) -> Result<Target, String> {
        let (_, route) = route_sql(db);
        let sql = format!(
            "SELECT w.project_id,w.id,s.status,{route},
            COALESCE((SELECT max(session_index) FROM session_events WHERE session_id=s.id),-1),
            lower(s.agent_type),coalesce(s.model,'')
            {OPEN_CHAT}"
        );
        let (target, status, current) = db
            .query_row(&sql, [session], |r| {
                Ok((
                    Target {
                        project: r.get(0)?,
                        workspace: r.get(1)?,
                        session: session.to_owned(),
                        cursor: r.get(4)?,
                        provider: r.get(5)?,
                        model: r.get(6)?,
                    },
                    r.get::<_, String>(2)?,
                    route_revision(r, 3)?,
                ))
            })
            .map_err(|_| "This chat is closed or unavailable. Refresh and reselect it.")?;
        if !uuid(&target.project)
            || !uuid(&target.workspace)
            || !uuid(session)
            || current != revision
        {
            return Err("The destination changed. Refresh and review this chat.".into());
        }
        if status != "idle" {
            return Err("Wait for this chat to be idle, or open it in Conductor.".into());
        }
        Ok(target)
    }

    // Match only the first non-reverted user event after our preflight.
    // Ignore metadata, agent relays, older copies and unrelated senders.
    pub(crate) fn posted(db: &Connection, t: &Target, text: &str) -> bool {
        db.query_row(
            "WITH next AS (
           SELECT CASE WHEN json_valid(content) THEN content END v FROM session_events
           WHERE session_id=?1 AND session_index>?2 AND event_type='userMessage'
             AND reverted_at IS NULL ORDER BY session_index LIMIT 1)
           SELECT json_extract(v,'$.type')='userMessage'
             AND json_type(v,'$.message')='text' AND json_extract(v,'$.message')=?3
             AND json_extract(v,'$.senderSessionId') IS NULL
             AND json_extract(v,'$.senderSource') IS NULL
             AND json_extract(v,'$.senderApiKeyName') IS NULL
             AND json_extract(v,'$.inboxHandoff') IS NULL
             AND json_extract(v,'$.continuation') IS NULL
             AND json_extract(v,'$.isMeta') IS NOT 1
             AND json_extract(v,'$.isCompactSummary') IS NOT 1 FROM next",
            params![t.session, t.cursor, text],
            |r| r.get::<_, bool>(0),
        )
        .unwrap_or(false)
    }

    // Keep the check immediately before pressing the original control. Once
    // attempted, even a timeout can mean success. Never retry automatically.
    pub(crate) fn finish(
        db: &Connection,
        original: &Target,
        revision: &str,
        text: &str,
        press: impl FnOnce() -> Result<(), String>,
        polls: usize,
    ) -> Result<Outcome, String> {
        if target(db, &original.session, revision).as_ref() != Ok(original) {
            return Err("The chat changed before sending. Review the draft in Conductor.".into());
        }
        press()?;
        for i in 0..polls {
            if i > 0 {
                std::thread::sleep(std::time::Duration::from_millis(175));
            }
            if posted(db, original, text) {
                return Ok(Outcome::Posted);
            }
        }
        Ok(Outcome::Unconfirmed)
    }

    // The host picker can contain settings and account-specific values. Only
    // recognized same-provider model keys leave this bounded reader.
    pub(crate) fn model_id(provider: &str, id: &str) -> bool {
        let prefixes: &[&str] = match provider {
            "claude" => &["claude-", "sonnet-", "opus-", "haiku-", "fable-"],
            "codex" => &["gpt-", "codex-"],
            _ => return false,
        };
        id.len() <= 96
            && id
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b".-".contains(&c))
            && prefixes
                .iter()
                .any(|p| id.strip_prefix(p).is_some_and(|s| !s.is_empty()))
    }

    pub(crate) fn picker_models(home: &std::path::Path, provider: &str) -> Vec<String> {
        use std::{collections::BTreeMap, io::Read};
        let path = home.join("Library/Application Support/com.conductor.app/local-storage.subsystem.model-picker-configs-v1.json");
        let Ok(file) = crate::text_io::open_read(&path) else {
            return vec![];
        };
        let Ok(meta) = file.metadata() else {
            return vec![];
        };
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.nlink() != 1 || meta.mode() & 0o7111 != 0 {
                return vec![];
            }
        }
        let mut raw = String::new();
        if !meta.is_file()
            || meta.len() > 65536
            || file.take(65537).read_to_string(&mut raw).is_err()
            || raw.len() > 65536
        {
            return vec![];
        }
        serde_json::from_str::<BTreeMap<String, serde::de::IgnoredAny>>(&raw)
            .unwrap_or_default()
            .into_keys()
            .filter(|id| model_id(provider, id))
            .take(64)
            .collect()
    }

    pub(crate) fn require_model(t: &Target, model: Option<&str>) -> Result<(), String> {
        if model.is_some_and(|id| id.is_empty() || id != t.model) {
            return Err("Model changed. Check the selected Conductor chat.".into());
        }
        Ok(())
    }

    // Compute the only acceptable next revision before invoking the host. The
    // fifth component of uac-route-v1 is the model. SQL is read only.
    pub(crate) fn model_revision(
        db: &Connection,
        t: &Target,
        revision: &str,
        model: &str,
    ) -> Result<String, String> {
        if !model_id(&t.provider, model) || !model_id(&t.provider, &t.model) || t.model == model {
            return Err("Use the model picker in Conductor.".into());
        }
        let (_, route) = route_sql(db);
        let sql = format!("SELECT {route},json_set({route},'$[4]',?2) {OPEN_CHAT}");
        let (current, next) = db
            .query_row(&sql, params![t.session, model], |r| {
                Ok((route_revision(r, 0)?, route_revision(r, 1)?))
            })
            .map_err(|_| "Check the original chat.")?;
        if current != revision || target(db, &t.session, revision).as_ref() != Ok(t) {
            return Err("The destination changed.".into());
        }
        Ok(next)
    }

    #[cfg(target_os = "macos")]
    static ACTIVE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[cfg(target_os = "macos")]
    pub(crate) fn select_model(
        shared: &crate::Shared,
        id: &str,
        revision: &str,
        model: &str,
    ) -> Result<String, String> {
        let _busy = ACTIVE.try_lock().map_err(|_| "Conductor is busy.")?;
        if crate::ui_smoke() || !super::access(false) {
            return Err("Choose the model in Conductor.".into());
        }
        let (db, t) = {
            let e = shared.lock().map_err(|_| "Session index unavailable.")?;
            resolve(&e, id, revision)?
        };
        let next = model_revision(&db, &t, revision, model)?;
        let control = super::mac::Control::prepare_model(&t, model)?;
        if target(&db, &t.session, revision).as_ref() != Ok(&t) || !control.select() {
            return Err("Choose the model in Conductor.".into());
        }
        for _ in 0..16 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if let Ok(updated) = target(&db, &t.session, &next) {
                if updated.cursor == t.cursor && updated.model == model {
                    return Ok(next);
                }
                break;
            }
        }
        Err("Refresh and verify the Conductor model.".into())
    }

    #[cfg(target_os = "macos")]
    pub(super) fn submit(
        shared: &crate::Shared,
        id: &str,
        revision: &str,
        text: &str,
        model: Option<&str>,
    ) -> Result<Outcome, String> {
        // One visible composer for all windows. No delayed queue and no lock
        // on discovery while waiting for the UI or the local event log.
        let _busy = ACTIVE
            .try_lock()
            .map_err(|_| "Another Conductor message is pending.")?;
        validate(text)?;
        if !super::access(false) {
            return Err("Allow Accessibility for this Canvas app, then check again.".into());
        }
        let (db, target) = {
            let e = shared.lock().map_err(|_| "Session index unavailable.")?;
            resolve(&e, id, revision)?
        };
        require_model(&target, model)?;
        let control = super::mac::Control::prepare(&target, text)?;
        finish(&db, &target, revision, text, || control.press(), 32)
    }

    pub(crate) fn resolve(
        e: &Engine,
        id: &str,
        revision: &str,
    ) -> Result<(Connection, Target), String> {
        let cid = e
            .chat_id(id)
            .filter(|cid| id.strip_prefix("s:") == Some(cid))
            .ok_or("Choose an open local Conductor chat.")?;
        let db = e.db().map_err(|_| "Conductor session index unavailable.")?;
        let t = target(&db, cid, revision)?;
        Ok((db, t))
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_char, c_void, CString};
    unsafe extern "C" {
        pub fn canvas_conductor_access(prompt: bool) -> bool;
        fn canvas_prepare_message(
            project: *const c_char,
            workspace: *const c_char,
            session: *const c_char,
            text: *const c_char,
            reason: *mut i32,
        ) -> *mut c_void;
        fn canvas_prepare_model(
            project: *const c_char,
            workspace: *const c_char,
            session: *const c_char,
            current: *const c_char,
            model: *const c_char,
        ) -> *mut c_void;
        fn canvas_press_model(handle: *mut c_void) -> bool;
        fn canvas_press_message(handle: *mut c_void) -> bool;
        fn canvas_release_message(handle: *mut c_void);
    }

    pub struct Control(*mut c_void);
    impl Control {
        pub fn prepare_model(t: &super::local::Target, model: &str) -> Result<Self, String> {
            let [project, workspace, session, current, model] = [
                t.project.as_str(),
                &t.workspace,
                &t.session,
                &t.model,
                model,
            ]
            .map(|s| CString::new(s).expect("validated IDs"));
            let ptr = unsafe {
                canvas_prepare_model(
                    project.as_ptr(),
                    workspace.as_ptr(),
                    session.as_ptr(),
                    current.as_ptr(),
                    model.as_ptr(),
                )
            };
            if ptr.is_null() {
                return Err("Choose the model in Conductor.".into());
            }
            Ok(Self(ptr))
        }
        pub fn select(&self) -> bool {
            unsafe { canvas_press_model(self.0) }
        }
        pub fn prepare(t: &super::local::Target, text: &str) -> Result<Self, String> {
            let [project, workspace, session, text] =
                [t.project.as_str(), &t.workspace, &t.session, text]
                    .map(|v| CString::new(v).expect("validated IDs and text"));
            let mut reason = 0;
            let ptr = unsafe {
                canvas_prepare_message(
                    project.as_ptr(),
                    workspace.as_ptr(),
                    session.as_ptr(),
                    text.as_ptr(),
                    &mut reason,
                )
            };
            if ptr.is_null() {
                return Err(match reason{
                    1=>"Open the signed Conductor desktop app and try again.",
                    2=>"Could not verify the selected Conductor tab. Use Copy & open.",
                    3=>"This chat has a draft, attachment or pending action. Review it in Conductor.",
                    4=>"The text could not be verified. Check the composer in Conductor before continuing.",
                    _=>"The Conductor controls are unavailable. Use Copy & open.",
                }.into());
            }
            Ok(Self(ptr))
        }
        pub fn press(&self) -> Result<(), String> {
            if unsafe { canvas_press_message(self.0) } {
                Ok(())
            } else {
                Err("The tab, composer or message changed. Check Conductor before sending.".into())
            }
        }
    }
    impl Drop for Control {
        fn drop(&mut self) {
            unsafe { canvas_release_message(self.0) }
        }
    }
}
