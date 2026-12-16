//! One user-selected local root, one turn. No "latest", key presses, log writes
//! or retries. Session paths, account configuration and commands stay native.
use super::*;
use crate::{
    codex_rpc::resume,
    discovery::{self, Engine, Stamp},
    text_io,
};
use std::io::{Seek, SeekFrom};

const CHANGED: &str = "This chat changed or is unavailable. Refresh and review it before sending.";
const UNSUPPORTED: &str =
    "The client could not verify this original chat. Copy the draft or choose a new agent.";

struct Target {
    provider: String,
    sid: String,
    path: PathBuf,
    stamp: Stamp,
    // Cross-surface ACP loads also need corroboration from the replay.
    last_user: Option<String>,
}
impl Target {
    fn unchanged(&self) -> bool {
        text_io::allowed_parent(&self.path) && Stamp::read(&self.path).as_ref() == Some(&self.stamp)
    }
}

// A private scan must not reset the visible history/standalone filters on the shared engine.
fn resolve_target(engine: &mut Engine, id: &str, updated: i64, indexed: &Path) -> Option<Target> {
    let snapshot = engine.scan_with_chat_history(true, true, true);
    let agent = snapshot.agents.iter().find(|a| a.id == id)?;
    let sid = &agent.sid;
    let path = engine.files.get(id)?;
    let stamp = Stamp::read(path)?;
    if agent.kind != "local"
        || !agent.linked
        || agent.parent.is_some()
        || agent.side_of.is_some()
        || agent.history
        || !matches!(agent.status.as_str(), "quiet" | "recent")
        || !discovery::uuid(sid)
        || agent.updated != updated
        || stamp.millis()? != updated
        || path != indexed
        || !text_io::allowed_parent(path)
        || snapshot
            .agents
            .iter()
            .filter(|a| a.provider == agent.provider && a.sid == *sid)
            .count()
            != 1
    {
        return None;
    }
    let cross_surface = match agent.provider.as_str() {
        "antigravity" if crate::antigravity::validate(&engine.home, id, path) => {
            !id.starts_with("l:antigravity:cli:")
        }
        "codex" | "claude" | "muse" | "copilot"
            if id == discovery::standalone_id(&agent.provider, sid) =>
        {
            false
        }
        _ => return None,
    };
    let detail = engine.detail(id, None).ok()?;
    if detail.warning.is_some() || detail.events.is_empty() {
        return None;
    }
    if agent.status == "recent"
        && agent.provider != "codex"
        && detail.events.last()?.kind != "assistant"
    {
        return None;
    }
    let last_user = if cross_surface {
        let user = detail
            .events
            .iter()
            .rev()
            .find(|event| event.kind == "user")?;
        let text = user.text.trim();
        if text.is_empty() {
            return None;
        }
        Some(text.to_owned())
    } else {
        None
    };
    Some(Target {
        provider: agent.provider.clone(),
        sid: sid.clone(),
        path: path.clone(),
        stamp,
        last_user,
    })
}

fn checked_workspace(cwd: &Path, mode: ToolMode) -> Result<(), TurnFailure> {
    if mode == ToolMode::Agent
        && (cwd.parent().is_none()
            || !cwd.is_dir()
            || !text_io::allowed_parent(&cwd.join("project"))
            || ["HOME", "USERPROFILE"]
                .iter()
                .filter_map(env::var_os)
                .any(|home| Path::new(&home).starts_with(cwd)))
    {
        return Err(TurnFailure::before(
            "Select a verified project folder for Agent mode.",
        ));
    }
    Ok(())
}

// A message may request a model only on transports that can pin it on resume.
// Keep the provider, session, project, account and tool policy independent.
fn check_model(provider: &str, model: Option<&str>) -> Result<(), TurnFailure> {
    let Some(id) = model else { return Ok(()) };
    let lower = id.to_ascii_lowercase();
    let claude =
        matches!(lower.as_str(), "opus" | "sonnet" | "haiku") || lower.starts_with("claude-");
    let allowed = match provider {
        "claude" => claude,
        "codex" => !claude,
        _ => false,
    };
    if !allowed
        || id.len() > 128
        || !id.starts_with(|c: char| c.is_ascii_alphanumeric())
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.:+-".contains(&c))
        || ["sk-", "ghp_", "github_pat_", "http:", "https:"]
            .iter()
            .any(|p| lower.starts_with(p))
    {
        return Err(TurnFailure::before("Check the model ID for this chat."));
    }
    Ok(())
}

fn codex(
    cmd: &mut Command,
    home: &Path,
    target: &Target,
    text: &str,
    stop: &Flag,
    mode: ToolMode,
    model: Option<&str>,
) -> Result<String, TurnFailure> {
    check_model("codex", model)?;
    let meta = crate::detail::open_log(&target.path)
        .ok()
        .and_then(|file| discovery::line_header(&file))
        .filter(|row| row["type"] == "session_meta" && row["payload"]["id"] == target.sid)
        .ok_or_else(|| TurnFailure::before(CHANGED))?;
    let cwd = meta["payload"]["cwd"]
        .as_str()
        .map(Path::new)
        .filter(|p| p.is_absolute())
        .ok_or_else(|| TurnFailure::before(CHANGED))?;
    checked_workspace(cwd, mode)?;
    cmd.env("CODEX_HOME", home).args([
        "app-server",
        "-c",
        "analytics.enabled=false",
        "-c",
        "check_for_update_on_startup=false",
        "-c",
        "web_search=\"disabled\"",
        "-c",
        &format!("sandbox_mode=\"{}\"", mode.sandbox()),
        "-c",
        "sandbox_workspace_write.network_access=false",
        "-c",
        "sandbox_workspace_write.writable_roots=[]",
        "-c",
        "approval_policy=\"never\"",
    ]);
    let server = resume::prepare_scoped(
        cmd,
        &target.sid,
        cwd,
        &target.path,
        model,
        mode == ToolMode::Agent,
    )
    .map_err(TurnFailure::before)?;
    let outcome = server
        .send(text, stop, |_| {}, || target.unchanged())
        .map_err(|_| TurnFailure::before(CHANGED))?;
    match outcome.status {
        "replied" | "completed" => Ok(outcome.answer.unwrap_or_default()),
        _ => Err(TurnFailure::unknown()),
    }
}

// Claude locates transcripts relative to the project. Never run the CLI in
// a directory supplied by the renderer or picked by the current shell.
fn claude_project(path: &Path, sid: &str) -> Option<PathBuf> {
    let mut file = crate::detail::open_log(path).ok()?;
    let mut data = Vec::new();
    let start = file.metadata().ok()?.len().saturating_sub(MAX_OUTPUT);
    file.seek(SeekFrom::Start(start)).ok()?;
    file.take(MAX_OUTPUT).read_to_end(&mut data).ok()?;
    let dir = path.parent()?.file_name()?.to_str()?;
    let mut rows = data.split(|b| *b == b'\n');
    if start > 0 {
        rows.next();
    }
    for line in rows.rev() {
        let Ok(row) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if !matches!(row["type"].as_str(), Some("user" | "assistant")) {
            continue;
        }
        if row["sessionId"] != sid || row["isSidechain"] == true {
            return None;
        }
        let cwd = row["cwd"].as_str()?;
        let project: String = cwd
            .encode_utf16()
            .map(|unit| {
                if unit <= 127 && (unit as u8).is_ascii_alphanumeric() {
                    unit as u8 as char
                } else {
                    '-'
                }
            })
            .collect();
        let cwd = PathBuf::from(cwd);
        if project == dir
            && cwd.is_absolute()
            && text_io::allowed_parent(&cwd.join("project"))
            && cwd.is_dir()
        {
            return Some(cwd);
        }
    }
    None
}

fn claude_reply(output: impl Read, sid: &str) -> Result<String, TurnFailure> {
    let mut data = Vec::new();
    output
        .take(MAX_OUTPUT + 1)
        .read_to_end(&mut data)
        .map_err(|_| TurnFailure::unknown())?;
    if data.len() as u64 > MAX_OUTPUT {
        return Err(TurnFailure::unknown());
    }
    let row: Value = serde_json::from_slice(&data).map_err(|_| TurnFailure::unknown())?;
    if row["type"] != "result"
        || row["subtype"] != "success"
        || row["is_error"] != false
        || row["session_id"] != sid
    {
        return Err(TurnFailure::unknown());
    }
    row["result"]
        .as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= MAX_TEXT)
        .map(str::to_owned)
        .ok_or_else(TurnFailure::unknown)
}

fn configure(
    cmd: &mut Command,
    target: &Target,
    mode: ToolMode,
    model: Option<&str>,
) -> Result<(), TurnFailure> {
    check_model(&target.provider, model)?;
    if target.provider == "claude" {
        let cwd = claude_project(&target.path, &target.sid)
            .ok_or_else(|| TurnFailure::before("Cannot verify the original Claude project folder. Copy this draft or choose a new agent."))?;
        checked_workspace(&cwd, mode)?;
        let interactive = matches!(mode, ToolMode::Read | ToolMode::Agent);
        cmd.current_dir(cwd).args([
            "--print",
            "--resume",
            &target.sid,
            "--output-format",
            if interactive { "stream-json" } else { "json" },
            "--tools",
            if interactive { mode.claude_tools() } else { "" },
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--no-chrome",
            "--permission-mode",
            if interactive { "default" } else { "dontAsk" },
            "--setting-sources",
            "",
            "--settings",
            if interactive {
                CLAUDE_AGENT_SETTINGS
            } else {
                r#"{"disableAllHooks":true}"#
            },
        ]);
        if let Some(id) = model {
            cmd.args(["--model", id]);
        }
        if interactive {
            cmd.args([
                "--input-format",
                "stream-json",
                "--verbose",
                "--permission-prompt-tool",
                "stdio",
            ]);
        }
    } else {
        acp_args(
            cmd,
            &acp_profile(&target.provider).map_err(TurnFailure::before)?,
        );
    }
    Ok(())
}

fn client(
    mut cmd: Command,
    target: Target,
    text: String,
    stop: Flag,
    mode: ToolMode,
    model: Option<&str>,
) -> Result<String, TurnFailure> {
    configure(&mut cmd, &target, mode, model)?;
    let cwd = cmd
        .get_current_dir()
        .and_then(Path::to_str)
        .ok_or_else(|| TurnFailure::before(CHANGED))?
        .to_owned();
    let mut worker = Worker(
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| TurnFailure::before(LAUNCH_ERROR))?,
    );
    let mut input = worker
        .0
        .stdin
        .take()
        .ok_or_else(|| TurnFailure::before(LAUNCH_ERROR))?;
    let output = worker
        .0
        .stdout
        .take()
        .ok_or_else(|| TurnFailure::before(LAUNCH_ERROR))?;
    let (tx, rx) = mpsc::sync_channel(1);
    let cancel = stop.clone();
    let claude = target.provider == "claude";
    let deadline = Instant::now() + Duration::from_secs(300);
    let route = crate::questions::Route::new(
        &discovery::standalone_id(&target.provider, &target.sid),
        &target.provider,
        stop.clone(),
        deadline,
    );
    struct Retire(crate::questions::Route);
    impl Drop for Retire {
        fn drop(&mut self) {
            self.0.invalidate()
        }
    }
    let _retire = Retire(route.clone());
    thread::Builder::new()
        .name("session-message".into())
        .spawn(move || {
            let run = || {
                if cancel.load(Ordering::Acquire) || !target.unchanged() {
                    return Err(TurnFailure::before(CHANGED));
                }
                if claude && matches!(mode, ToolMode::Agent | ToolMode::Read) {
                    let raw = crate::managed_claude::exchange_mode(
                        input,
                        BufReader::new(output),
                        &text,
                        cancel,
                        route,
                        mode,
                        Some(&target.sid),
                        &cwd,
                    )
                    .map_err(TurnFailure::supervisor)?;
                    claude_reply(raw.as_bytes(), &target.sid)
                } else if claude {
                    input
                        .write_all(text.as_bytes())
                        .map_err(|_| TurnFailure::unknown())?;
                    drop(input);
                    claude_reply(output, &target.sid)
                } else {
                    managed_acp::resume_interactive(
                        input,
                        BufReader::new(output),
                        &cwd,
                        &target.sid,
                        &text,
                        cancel,
                        |replay| {
                            target.unchanged()
                                && target
                                    .last_user
                                    .as_deref()
                                    .is_none_or(|s| replay.map(str::trim) == Some(s))
                        },
                        (mode == ToolMode::Agent).then_some(route),
                    )
                    .map_err(|e| {
                        if e == managed_acp::NOT_SENT {
                            TurnFailure::before(UNSUPPORTED)
                        } else {
                            TurnFailure::unknown()
                        }
                    })
                }
            };
            let _ = tx.send(run());
        })
        .map_err(|_| TurnFailure::before(LAUNCH_ERROR))?;
    // Dropping the worker also tears down a stuck handshake or blocked pipe.
    while !stop.load(Ordering::Acquire) && Instant::now() < deadline {
        match rx.recv_timeout(Duration::from_millis(40)) {
            Ok(result) => {
                let reply = result?;
                if !claude {
                    return Ok(reply);
                }
                for _ in 0..100 {
                    match worker.0.try_wait() {
                        Ok(Some(status)) if status.success() => return Ok(reply),
                        Ok(None) => thread::sleep(Duration::from_millis(20)),
                        _ => break,
                    }
                }
                break;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    Err(TurnFailure::unknown())
}

#[tauri::command]
pub(crate) async fn session_message(
    state: State<'_, crate::Shared>,
    registry: State<'_, Registry>,
    id: String,
    updated: i64,
    text: String,
    token: String,
    mode: Option<ToolMode>,
    model: Option<String>,
) -> Result<String, TurnFailure> {
    let mode = mode.unwrap_or_default();
    if crate::ui_smoke()
        || !id.starts_with("l:")
        || id.len() > 100
        || !hex(&token)
        || text.trim().is_empty()
        || text.contains('\0')
        || text.len() > 32 * 1024
    {
        return Err(TurnFailure::before("Check the chat and message."));
    }
    let path = state
        .lock()
        .ok()
        .and_then(|e| e.files.get(&id).cloned())
        .ok_or_else(|| TurnFailure::before(CHANGED))?;
    let stop = registry
        .lock()
        .map_err(|_| TurnFailure::unknown())?
        .claim(&id, &token)?;
    let key = id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut engine = Engine::new();
        let target = resolve_target(&mut engine, &id, updated, &path)
            .ok_or_else(|| TurnFailure::before(CHANGED))?;
        if mode == ToolMode::Chat && target.provider != "claude"
            || mode == ToolMode::Read && !matches!(target.provider.as_str(), "codex" | "claude")
        {
            return Err(TurnFailure::before(
                "Tool mode unavailable for this client.",
            ));
        }
        if stop.load(Ordering::Acquire) || !target.unchanged() {
            return Err(TurnFailure::before(CHANGED));
        }
        if target.provider == "codex" {
            let home = engine
                .codex_home
                .unwrap_or_else(|| engine.home.join(".codex"));
            let mut cmd = provider_command("codex").map_err(TurnFailure::before)?;
            return codex(
                &mut cmd,
                &home,
                &target,
                &text,
                &stop,
                mode,
                model.as_deref(),
            );
        }
        let adapter = catalog()
            .into_iter()
            .find(|a| a.id == target.provider)
            .ok_or_else(|| TurnFailure::before(UNSUPPORTED))?;
        let binary = resolve(&adapter).ok_or_else(|| TurnFailure::before(LAUNCH_ERROR))?;
        // Do not share a working directory with sign-in or another CLI.
        let cwd = private_provider_dir().map_err(TurnFailure::before)?;
        let result = cli_command(&binary, &target.provider, &cwd)
            .map_err(TurnFailure::before)
            .and_then(|cmd| client(cmd, target, text, stop, mode, model.as_deref()));
        let _ = fs::remove_dir(cwd);
        result
    })
    .await;
    registry
        .lock()
        .map_err(|_| TurnFailure::unknown())?
        .active
        .remove(&key);
    result.map_err(|_| TurnFailure::unknown())?
}

#[cfg(test)]
mod tests;
