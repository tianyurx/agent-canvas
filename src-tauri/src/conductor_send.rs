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

pub fn send(shared: &crate::Shared, id: &str, revision: &str, text: &str) -> Outcome {
    #[cfg(target_os = "macos")]
    let result = local::submit(shared, id, revision, text);
    #[cfg(not(target_os = "macos"))]
    let result: Result<Outcome, String> = {
        let _ = (shared, id, revision, text);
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
            COALESCE((SELECT max(session_index) FROM session_events WHERE session_id=s.id),-1)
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

    #[cfg(target_os = "macos")]
    pub(super) fn submit(
        shared: &crate::Shared,
        id: &str,
        revision: &str,
        text: &str,
    ) -> Result<Outcome, String> {
        use std::sync::Mutex;
        // One visible composer for all windows. No delayed queue and no lock
        // on discovery while waiting for the UI or the local event log.
        static ACTIVE: Mutex<()> = Mutex::new(());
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
        fn canvas_press_message(handle: *mut c_void) -> bool;
        fn canvas_release_message(handle: *mut c_void);
    }

    pub struct Control(*mut c_void);
    impl Control {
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
