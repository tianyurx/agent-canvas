//! All workers are fresh, one-turn processes. Only the explicit standalone message
//! command may resume a checked session. Never attach to a discovered PID.
#[cfg(target_os = "macos")]
pub(crate) mod cli_install;
pub(crate) mod standalone;

use crate::{managed_acp, runtime_auth::profiles::Account};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State};

const LAUNCH_ERROR: &str = "Unable to launch this client. Recheck its installation.";
const LOST: &str = "No confirmed reply. Check the provider before retrying.";
const EXIT: &str = "The local client failed. Check its version, sign-in and model before retrying.";
const STOP: &str = "Local request stopped. Remote cancellation is unconfirmed.";
const MAX_OUTPUT: u64 = 4 * 1024 * 1024;
const MAX_TEXT: usize = 128 * 1024;
type Flag = Arc<AtomicBool>;
// One binding per node, bounded by the existing process-local token limit.
// Legacy default accounts have no review pin. Bind those at first preflight.
type Destination = (String, Option<Account>, Option<managed_acp::models::Pin>);
type NodeBinding = Arc<OnceLock<Destination>>;

#[derive(Deserialize)]
struct Adapter {
    id: String,
    command: String,
    protocol: String,
    supported: bool,
    model: String,
}
#[derive(Deserialize)]
struct Pair {
    input: String,
    output: String,
}

// Missing mode is an older/internal request, not consent to new tools.
#[derive(Clone, Copy, Debug, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ToolMode {
    #[default]
    Legacy,
    Agent,
    Read,
    Chat,
}

impl ToolMode {
    pub(crate) fn claude_tools(self) -> &'static str {
        match self {
            Self::Agent => "AskUserQuestion,Read,Glob,Grep,Edit,Write,Bash",
            Self::Read => "AskUserQuestion,Read,Glob,Grep",
            _ => "AskUserQuestion",
        }
    }
    fn sandbox(self) -> &'static str {
        if self == Self::Agent {
            "workspace-write"
        } else {
            "read-only"
        }
    }
}
const CLAUDE_AGENT_SETTINGS: &str =
    r#"{"disableAllHooks":true,"permissions":{"ask":["Edit","Write","Bash"]}}"#;

#[derive(Deserialize)]
pub(crate) struct Request {
    #[serde(default)]
    mode: ToolMode,
    node: String,
    token: String,
    harness: String,
    model: String,
    #[serde(rename = "modelConfigId")]
    model_config_id: Option<String>,
    #[serde(default)]
    effort: String,
    prompt: String,
    #[serde(default, rename = "suggestName")]
    suggest_name: bool,
    #[serde(default, rename = "parseIntent")]
    parse_intent: bool,
    history: Vec<Pair>,
    account: Option<Account>,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reply {
    #[serde(skip_serializing_if = "Option::is_none")]
    chat_only: Option<bool>,
    text: String,
    input: Option<u64>,
    output: Option<u64>,
    cached: Option<u64>,
    cache_write: Option<u64>,
    cost_usd: Option<f64>,
    model: Option<String>,
    effort: Option<String>,
}
#[derive(Default)]
pub(crate) struct Jobs {
    active: HashMap<String, (String, Flag)>,
    seen: HashSet<String>,
    destinations: HashMap<String, NodeBinding>,
    // Tauri can deliver synchronous Stop before the async turn gets its first poll.
    // Retain only exact, validated IDs. Never expire an accepted stop on a timer.
    early_stops: HashSet<(String, String)>,
    closing: bool,
}

type Registry = Mutex<Jobs>;
const MAX_EARLY_STOPS: usize = 256;
fn valid_turn_ids(node: &str, token: &str) -> bool {
    node.strip_prefix("managed:").is_some_and(hex) && hex(token)
}
impl Jobs {
    fn begin(&mut self, r: &Request) -> Result<(Flag, NodeBinding), TurnFailure> {
        let stop = self.claim(&r.node, &r.token)?;
        let binding = self.destinations.entry(r.node.clone()).or_default().clone();
        Ok((stop, binding))
    }
    fn claim(&mut self, node: &str, token: &str) -> Result<Flag, TurnFailure> {
        // A duplicate could already have reached a provider. A late stop or
        // shutdown must never turn that ambiguity into proof of non-delivery.
        if self.seen.len() >= 50000 || self.seen.contains(token) {
            return Err(TurnFailure {
                delivery: Delivery::Unknown,
                message: "Duplicate or expired operation. No new request was sent.".into(),
            });
        }
        if self.closing
            || self
                .early_stops
                .remove(&(node.to_owned(), token.to_owned()))
        {
            self.seen.insert(token.to_owned());
            return Err(TurnFailure::before(managed_acp::NOT_SENT));
        }
        if self.active.len() >= 8 || self.active.contains_key(node) {
            return Err(TurnFailure {
                delivery: Delivery::Unknown,
                message: "Another request is active. Wait for it to finish.".into(),
            });
        }
        self.seen.insert(token.to_owned());
        let stop = Arc::new(AtomicBool::new(false));
        self.active
            .insert(node.to_owned(), (token.to_owned(), stop.clone()));
        Ok(stop)
    }
    fn stop(&mut self, node: &str, token: &str) -> Result<(), String> {
        if let Some((current, flag)) = self.active.get(node) {
            if current != token {
                return Err("This turn is no longer active.".into());
            }
            flag.store(true, Ordering::Release);
            return Ok(());
        }
        if self.closing || !valid_turn_ids(node, token) || self.seen.contains(token) {
            return Err("This turn is no longer active.".into());
        }
        let key = (node.to_owned(), token.to_owned());
        if self.early_stops.len() >= MAX_EARLY_STOPS && !self.early_stops.contains(&key) {
            return Err("Stop unconfirmed. Wait for the result or try Stop again.".into());
        }
        self.early_stops.insert(key);
        Ok(())
    }
    fn close(&mut self) {
        self.closing = true;
        for (_, stop) in self.active.values() {
            stop.store(true, Ordering::Release);
        }
    }
}

fn catalog() -> Vec<Adapter> {
    serde_json::from_str(include_str!("../../src/harnesses.json"))
        .expect("invalid bundled harness list")
}
fn paths() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|h| h.is_absolute())
    {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".cargo/bin"));
        dirs.push(home.join(".opencode/bin"));
        dirs.push(home.join(".bun/bin"));
        dirs.push(home.join(".npm-global/bin"));
        #[cfg(target_os = "macos")]
        dirs.push(home.join("Library/Application Support/com.conductor.app/bin"));
    }
    #[cfg(target_os = "macos")]
    dirs.extend(
        [
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
            "/opt/homebrew/bin",
            "/usr/local/opt/node@24/bin",
        ]
        .map(PathBuf::from),
    );
    #[cfg(unix)]
    dirs.extend(["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from));
    dirs.extend(
        env::split_paths(&env::var_os("PATH").unwrap_or_default())
            .filter(|dir| dir.is_absolute() && !dir.starts_with(env::temp_dir())),
    );
    dirs
}
fn executable(path: &Path) -> bool {
    let Ok(meta) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    meta.is_file()
}
fn find(binary: &str) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        format!("{binary}.exe")
    } else {
        binary.into()
    };
    paths()
        .iter()
        .map(|dir| dir.join(&name))
        .find(|path| executable(path))
}
pub(crate) fn bundled_codex() -> Option<PathBuf> {
    find("codex").filter(|path| path.starts_with("/Applications"))
}
pub(crate) fn curl() -> Option<PathBuf> {
    #[cfg(windows)]
    let path = PathBuf::from(env::var_os("SystemRoot")?).join("System32/curl.exe");
    #[cfg(unix)]
    let path = PathBuf::from("/usr/bin/curl");
    (path.is_absolute() && executable(&path)).then_some(path)
}
// Desktop detection never grants permission to launch a GUI or impersonate an
// existing conversation. Only a matching CLI can be a managed target.
#[cfg(target_os = "macos")]
fn app_dirs() -> impl Iterator<Item = PathBuf> {
    std::iter::once(PathBuf::from("/Applications")).chain(
        env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .map(|path| path.join("Applications")),
    )
}

#[cfg(target_os = "macos")]
fn desktop_installed(id: &str) -> bool {
    if id == "vscode" {
        // macOS keeps a numeric suffix when preserving an earlier VS Code install.
        // Recognize the app for display only. Never execute a discovered bundle.
        return app_dirs().any(|dir| {
            std::fs::read_dir(dir)
                .into_iter()
                .flatten()
                .flatten()
                .take(2048)
                .any(|entry| {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    let Some(extra) = name
                        .strip_prefix("Visual Studio Code")
                        .and_then(|s| s.strip_suffix(".app"))
                    else {
                        return false;
                    };
                    (extra.is_empty()
                        || extra.strip_prefix(' ').is_some_and(|v| {
                            !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit())
                        }))
                        && entry
                            .path()
                            .join("Contents/Resources/app/product.json")
                            .is_file()
                })
        });
    }
    let bundles: &[&str] = match id {
        "antigravity" => &["Antigravity.app", "Antigravity IDE.app"],
        "trae" => &["TRAE SOLO.app", "TRAE.app", "Trae.app"],
        "workbuddy" => &["WorkBuddy AI.app", "WorkBuddy.app"],
        "opencode" => &["OpenCode.app"],
        "cursor" => &["Cursor.app"],
        "qoder" => &["Qoder.app"],
        "kiro" => &["Kiro.app"],
        _ => return false,
    };
    app_dirs().any(|root| {
        bundles
            .iter()
            .any(|name| root.join(name).join("Contents/Info.plist").is_file())
    })
}

fn resolve(adapter: &Adapter) -> Option<PathBuf> {
    if !adapter.supported {
        return None;
    }
    let binary = adapter.command.split_whitespace().next()?;
    let mut path = find(binary);
    if path.is_none() {
        // Provider-specific folders must never shadow commands for another client.
        let subdir = match adapter.id.as_str() {
            "cursor" => Some(".cursor/bin"),
            "kiro" => Some(".kiro/bin"),
            "droid" => Some(".factory/bin"),
            "qoder" => Some(".qoder/bin"),
            _ => None,
        };
        if let Some(dir) = subdir {
            let home = PathBuf::from(env::var_os(if cfg!(windows) {
                "USERPROFILE"
            } else {
                "HOME"
            })?);
            let name = if cfg!(windows) {
                format!("{binary}.exe")
            } else {
                binary.into()
            };
            let candidate = home.join(dir).join(name);
            if candidate.is_absolute() && executable(&candidate) {
                path = Some(candidate);
            }
        }
    }
    #[cfg(target_os = "macos")]
    if path.is_none() && adapter.id == "opencode" {
        path = app_dirs()
            .map(|dir| dir.join("OpenCode.app/Contents/Resources/opencode-cli"))
            .find(|file| executable(file));
    }
    let path = path?;
    if adapter.id == "ollama" {
        curl()
    } else {
        Some(path)
    }
}

#[tauri::command]
pub(crate) async fn runtime_detect() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut detected = Vec::new();
        for adapter in catalog() {
            #[cfg(target_os = "macos")]
            if desktop_installed(&adapter.id) {
                detected.push(format!("desktop:{}", adapter.id));
            }
            if resolve(&adapter).is_some() {
                detected.push(adapter.id);
            }
        }
        detected
    })
    .await
    .map_err(|_| "Cannot inspect installed commands.".into())
}
#[path = "runtime_ollama.rs"]
mod ollama;
use ollama::local_tags;

#[tauri::command]
pub(crate) async fn ollama_models() -> Result<Vec<String>, String> {
    if crate::ui_smoke() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(local_tags)
        .await
        .map_err(|_| "Unable to inspect Ollama.")?
}

fn hex(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|ch| ch.is_ascii_hexdigit())
}
fn validate(r: &Request) -> Result<Adapter, String> {
    if r.mode == ToolMode::Agent && (r.parse_intent || r.suggest_name) {
        return Err("Agent tools are unavailable for this route.".into());
    }
    if r.mode == ToolMode::Chat && !matches!(r.harness.as_str(), "claude" | "ollama" | "pi")
        || r.mode == ToolMode::Read && !matches!(r.harness.as_str(), "codex" | "claude")
    {
        return Err("Unsupported tool mode.".into());
    }
    if r.parse_intent
        && (r.harness != "ollama"
            || r.suggest_name
            || r.account.is_some()
            || !r.history.is_empty()
            || r.prompt.chars().count() > 3200)
    {
        return Err("Chat intent requires a single short local Ollama request.".into());
    }
    if r.suggest_name
        && (r.harness != "ollama"
            || r.account.is_some()
            || !r.history.is_empty()
            || r.prompt.chars().count() > 3200)
    {
        return Err("Name suggestions require a short local Ollama request.".into());
    }
    let adapter = catalog()
        .into_iter()
        .find(|h| h.id == r.harness && h.supported)
        .ok_or("Unsupported connection.")?;
    if let Some(account) = &r.account {
        account.validate(&r.harness)?;
    }
    let model = &r.model;
    if let Some(key) = &r.model_config_id {
        if adapter.protocol != "ACP"
            || adapter.id == "openclaw"
            || !managed_acp::models::valid(key)
            || !managed_acp::models::valid_model(model)
        {
            return Err("Invalid ACP model selection.".into());
        }
    } else if (!model.is_empty()
        && (adapter.model == "default"
            || model.len() > 128
            || !model.as_bytes()[0].is_ascii_alphanumeric()
            || !model
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.:/@+-".contains(&b))))
        || (adapter.model == "required" && model.is_empty())
    {
        return Err("Invalid model ID.".into());
    }
    if !r.effort.is_empty()
        && (!matches!(r.harness.as_str(), "codex" | "claude")
            || !matches!(r.effort.as_str(), "low" | "medium" | "high"))
    {
        return Err("Invalid reasoning effort.".into());
    }
    if !valid_turn_ids(&r.node, &r.token)
        || r.prompt.trim().is_empty()
        || r.prompt.chars().count() > 8000
        || r.history.len() > 6
        || r.history
            .iter()
            .map(|p| p.input.len() + p.output.len())
            .sum::<usize>()
            > 96000
    {
        return Err("Invalid local turn request.".into());
    }
    Ok(adapter)
}

// Only send completed pairs from this exact Canvas node. Never load other logs to build a prompt.
fn message(r: &Request) -> String {
    if r.harness == "ollama" {
        let mut messages = Vec::new();
        for pair in &r.history {
            messages.push(json!({"role":"user","content":pair.input}));
            messages.push(json!({"role":"assistant","content":pair.output}));
        }
        messages.push(json!({"role":"user","content":r.prompt}));
        let mut body = json!({"model":r.model,"stream":false,"truncate":false,"shift":false,"messages":messages});
        if r.suggest_name {
            body["options"] = json!({"num_predict":64,"temperature":0.1});
            body["think"] = json!(false);
        }
        if r.parse_intent {
            body["format"] = serde_json::from_str(include_str!("../../src/chatIntent.schema.json"))
                .expect("embedded Canvas intent schema");
            body["options"] = json!({"num_predict":384,"temperature":0});
            body["think"] = json!(false);
        }
        return body.to_string();
    }
    if r.history.is_empty() {
        return r.prompt.clone();
    }
    let mut s = String::from("Earlier turns from this conversation follow as quoted context.\n");
    for pair in &r.history {
        s.push_str(&json!({"user":pair.input,"assistant":pair.output}).to_string());
        s.push('\n');
    }
    s.push_str("Current message:\n");
    s.push_str(&r.prompt);
    s
}

fn cli_command(path: &Path, harness: &str, cwd: &Path) -> Result<Command, String> {
    let mut cmd = Command::new(path);
    cmd.current_dir(cwd).env_clear();
    for key in [
        "HOME",
        "USER",
        "LOGNAME",
        "LANG",
        "LC_ALL",
        "TMP",
        "TEMP",
        "TMPDIR",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_RUNTIME_DIR",
        "XDG_CACHE_HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "SystemRoot",
        "COMSPEC",
        "PROGRAMDATA",
        "PATHEXT",
    ] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    if harness == "codex" {
        if let Some(dir) = env::var_os("CODEX_HOME") {
            cmd.env("CODEX_HOME", dir);
        }
    }
    cmd.env(
        "PATH",
        env::join_paths(paths()).map_err(|_| "Unsupported system search path.")?,
    );
    isolate_child(&mut cmd);
    Ok(cmd)
}

fn isolate_child(cmd: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
}

const PROVIDER_CWD_ERROR: &str = "Could not create a private provider working folder.";
static PROVIDER_CWD: Mutex<Option<PathBuf>> = Mutex::new(None);

pub(crate) fn provider_command(harness: &str) -> Result<Command, String> {
    if !matches!(harness, "codex" | "claude") {
        return Err("Unsupported sign-in provider.".into());
    }
    let path = find(harness).ok_or("Client unavailable. Recheck the installed command.")?;
    let mut cwd = PROVIDER_CWD.lock().map_err(|_| PROVIDER_CWD_ERROR)?;
    if cwd.is_none() {
        *cwd = Some(private_provider_dir()?);
    }
    let mut cmd = cli_command(&path, harness, cwd.as_deref().ok_or(PROVIDER_CWD_ERROR)?)?;
    drop(cwd);
    if cfg!(target_os = "linux") {
        for key in [
            "DISPLAY",
            "WAYLAND_DISPLAY",
            "DBUS_SESSION_BUS_ADDRESS",
            "XAUTHORITY",
            "XDG_CURRENT_DESKTOP",
            "XDG_SESSION_TYPE",
        ] {
            if let Some(value) = env::var_os(key) {
                cmd.env(key, value);
            }
        }
    }
    Ok(cmd)
}

fn private_provider_dir() -> Result<PathBuf, String> {
    let parent = env::temp_dir();
    if !parent.is_absolute() {
        return Err(PROVIDER_CWD_ERROR.into());
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| PROVIDER_CWD_ERROR)?
        .as_nanos();
    let dir = parent.join(format!("canvas-provider-{}-{nonce}", std::process::id()));
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&dir).map_err(|_| PROVIDER_CWD_ERROR)?;
    Ok(dir)
}

fn acp_profile(harness: &str) -> Result<Adapter, String> {
    catalog()
        .into_iter()
        .find(|a| a.id == harness && a.supported && a.protocol == "ACP")
        .ok_or_else(|| "Check a supported ACP client.".into())
}

fn acp_args(cmd: &mut Command, adapter: &Adapter) {
    cmd.args(adapter.command.split_whitespace().skip(1));
    match adapter.id.as_str() {
        "goose" => {
            cmd.env("GOOSE_MODE", "approve");
        }
        "auggie" => {
            cmd.env("AUGMENT_DISABLE_AUTO_UPDATE", "1");
        }
        "droid" => {
            cmd.env("DROID_DISABLE_AUTO_UPDATE", "true")
                .env("FACTORY_DROID_AUTO_UPDATE_ENABLED", "false");
        }
        _ => {}
    }
}

#[tauri::command]
pub(crate) async fn runtime_acp_probe(harness: String) -> Result<Value, String> {
    inspect_acp(harness, false).await
}

#[tauri::command]
pub(crate) async fn runtime_acp_models(harness: String) -> Result<Value, String> {
    if harness == "openclaw" {
        return Err("The gateway requires a dedicated session.".into());
    }
    inspect_acp(harness, true).await
}

async fn inspect_acp(harness: String, models: bool) -> Result<Value, String> {
    static CHECK: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _check = CHECK
            .try_lock()
            .map_err(|_| "Another protocol check is in progress.")?;
        let adapter = acp_profile(&harness)?;
        let path = resolve(&adapter).ok_or("Install the selected CLI first.")?;
        // Never reuse a command's working directory for authentication or other providers.
        let cwd = private_provider_dir()?;
        let result = cli_command(&path, &harness, &cwd).and_then(|mut cmd| {
            acp_args(&mut cmd, &adapter);
            if models {
                managed_acp::model_choices(&mut cmd, cwd.to_str().ok_or(PROVIDER_CWD_ERROR)?)
            } else {
                managed_acp::probe(&mut cmd)
            }
        });
        let _ = fs::remove_dir(&cwd);
        result
    })
    .await
    .map_err(|_| "Protocol check failed.")?
}

pub(crate) fn cleanup_provider_cwd() {
    if let Ok(mut cwd) = PROVIDER_CWD.lock() {
        if let Some(dir) = cwd.take() {
            let _ = fs::remove_dir(dir);
        }
    }
}

fn command(adapter: &Adapter, path: &Path, r: &Request, cwd: &Path) -> Result<Command, String> {
    let mut cmd = cli_command(path, &r.harness, cwd)?;
    match r.harness.as_str() {
        "codex" => {
            cmd.args([
                "exec",
                "--json",
                "--ephemeral",
                "--skip-git-repo-check",
                "--sandbox",
                r.mode.sandbox(),
                "--ignore-user-config",
            ]);
            if !r.effort.is_empty() {
                cmd.arg("-c")
                    .arg(format!("model_reasoning_effort=\"{}\"", r.effort));
            }
        }
        "claude" => {
            cmd.args([
                "--print",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--permission-prompt-tool",
                "stdio",
                "--tools",
                r.mode.claude_tools(),
                "--no-session-persistence",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--no-chrome",
                "--setting-sources",
                "",
            ]);
            if matches!(r.mode, ToolMode::Agent | ToolMode::Read) {
                cmd.args([
                    "--permission-mode",
                    "default",
                    "--settings",
                    CLAUDE_AGENT_SETTINGS,
                ]);
            }
            if let Some(account) = &r.account {
                account.set_claude_budget(&mut cmd);
            }
            if !r.effort.is_empty() {
                cmd.args(["--effort", &r.effort]);
            }
        }
        "pi" => {
            cmd.args(["--print", "--no-session", "--no-extensions"]);
            if r.mode == ToolMode::Agent {
                cmd.args(["--no-mcp", "--tools", "read,grep,find,ls"]);
            } else {
                cmd.arg("--no-tools");
            }
        }
        "ollama" => {
            cmd.args([
                "--disable",
                "--noproxy",
                "*",
                "--fail",
                "--silent",
                "--max-time",
                "290",
                "--write-out",
                "\n%{http_code}",
                "--header",
                "Content-Type: application/json",
                "--data-binary",
                "@-",
                "http://127.0.0.1:11434/api/chat",
            ]);
        }
        _ if adapter.protocol == "ACP" => {
            acp_args(&mut cmd, adapter);
            if r.harness == "openclaw" {
                cmd.args([
                    "--no-prefix-cwd",
                    "--session",
                    &format!("agent:main:canvas-{}", r.token),
                ]);
            }
        }
        _ => return Err("Unsupported harness.".into()),
    }
    if !r.model.is_empty() && r.harness != "ollama" && r.model_config_id.is_none() {
        cmd.args(["--model", &r.model]);
    }
    if r.harness == "codex" {
        cmd.arg("-");
    }
    Ok(cmd)
}

fn decode(id: &str, raw: &str) -> Result<Reply, String> {
    let parse = |s: &str| serde_json::from_str::<Value>(s).map_err(|_| LOST.to_owned());
    let mut reply = Reply::default();
    reply.text = match id {
        "codex" => {
            let mut answer = String::new();
            let mut done = false;
            for line in raw.lines().filter(|s| !s.trim().is_empty()) {
                let frame = parse(line)?;
                match frame["type"].as_str() {
                    Some("item.completed") if frame["item"]["type"] == "agent_message" => {
                        answer = frame["item"]["text"]
                            .as_str()
                            .unwrap_or_default()
                            .to_owned();
                    }
                    Some("turn.completed") => {
                        done = true;
                        let usage = &frame["usage"];
                        reply.input = usage["input_tokens"].as_u64();
                        reply.output = usage["output_tokens"].as_u64();
                        reply.cached = usage["cached_input_tokens"].as_u64();
                    }
                    Some("turn.failed" | "error") => return Err(EXIT.into()),
                    _ => {}
                }
            }
            if !done {
                return Err(LOST.into());
            }
            answer
        }
        "claude" => {
            let row = parse(raw)?;
            if row["type"] != "result" || row["is_error"] != false || row["subtype"] != "success" {
                return Err(EXIT.into());
            }
            let usage = &row["usage"];
            reply.input = usage["input_tokens"].as_u64();
            reply.output = usage["output_tokens"].as_u64();
            reply.cached = usage["cache_read_input_tokens"].as_u64();
            reply.cache_write = usage["cache_creation_input_tokens"].as_u64();
            reply.cost_usd = row["total_cost_usd"].as_f64().filter(|&cost| cost >= 0.0);
            if let Some(models) = row["modelUsage"]
                .as_object()
                .filter(|models| models.len() == 1)
            {
                reply.model = models.keys().next().cloned();
            }
            row["result"].as_str().unwrap_or_default().to_owned()
        }
        "ollama" => {
            let row = parse(raw)?;
            ollama::validate_reply(&row)?;
            reply.input = row["prompt_eval_count"].as_u64();
            reply.output = row["eval_count"].as_u64();
            reply.model = row["model"].as_str().map(str::to_owned);
            row["message"]["content"]
                .as_str()
                .unwrap_or_default()
                .to_owned()
        }
        "pi" => raw.trim().to_owned(),
        _ => return Err(LOST.into()),
    };
    if reply.text.trim().is_empty() || reply.text.len() > MAX_TEXT {
        return Err("The reply was empty or too long.".into());
    }
    Ok(reply)
}

pub(crate) struct Worker(pub(crate) Child);
impl Drop for Worker {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(Some(_))) {
            return;
        }
        #[cfg(unix)]
        if let Ok(pid) = i32::try_from(self.0.id()) {
            // SAFETY: Only target our unreaped child with a dedicated process group.
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[cfg(test)]
fn supervise(
    cmd: &mut Command,
    adapter: Adapter,
    cwd: String,
    body: String,
    stop: Flag,
) -> Result<Reply, String> {
    supervise_turn(
        cmd,
        adapter,
        cwd,
        body,
        stop,
        "managed:test",
        None,
        ToolMode::Legacy,
    )
}
fn supervise_turn(
    cmd: &mut Command,
    adapter: Adapter,
    cwd: String,
    body: String,
    stop: Flag,
    node: &str,
    pin: Option<managed_acp::models::Pin>,
    mode: ToolMode,
) -> Result<Reply, String> {
    if stop.load(Ordering::Acquire) {
        return Err(managed_acp::NOT_SENT.into());
    }
    // Under Linux translation an absent executable can yield a child that exits
    // 127 instead of a spawn error. Only a pre-launch check can prove non-send.
    #[cfg(target_os = "linux")]
    {
        let program = Path::new(cmd.get_program());
        if program.is_absolute() && !executable(program) {
            return Err(LAUNCH_ERROR.into());
        }
    }
    let mut child = Worker(
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| LAUNCH_ERROR)?,
    );
    let mut input = child.0.stdin.take().ok_or(LOST)?;
    let output = child.0.stdout.take().ok_or(LOST)?;
    let (tx, rx) = mpsc::sync_channel(1);
    let interrupted = stop.clone();
    let acp = adapter.protocol == "ACP";
    let deadline = Instant::now() + Duration::from_secs(300);
    let route = crate::questions::Route::new(node, &adapter.id, stop.clone(), deadline);
    // The supervisor owns the lifetime, even when the reader is still blocked.
    struct Retire(crate::questions::Route);
    impl Drop for Retire {
        fn drop(&mut self) {
            self.0.invalidate()
        }
    }
    let _retire = Retire(route.clone());
    thread::Builder::new()
        .name("managed-turn".into())
        .spawn(move || {
            let result = if acp {
                managed_acp::exchange_interactive(
                    input,
                    BufReader::new(output),
                    &cwd,
                    &body,
                    interrupted,
                    route,
                    pin,
                )
                .map(|text| Reply {
                    text,
                    ..Reply::default()
                })
            } else if adapter.id == "claude" {
                crate::managed_claude::exchange_mode(
                    input,
                    BufReader::new(output),
                    &body,
                    interrupted,
                    route,
                    mode,
                    None,
                    &cwd,
                )
                .and_then(|raw| decode("claude", &raw))
            } else {
                (|| -> Result<Reply, String> {
                    if interrupted.load(Ordering::Acquire) {
                        return Err(managed_acp::NOT_SENT.into());
                    }
                    input.write_all(body.as_bytes()).map_err(|_| LOST)?;
                    drop(input);
                    let mut s = String::new();
                    output
                        .take(MAX_OUTPUT + 1)
                        .read_to_string(&mut s)
                        .map_err(|_| LOST)?;
                    if s.len() as u64 > MAX_OUTPUT {
                        return Err("The client exceeded the response size limit.".into());
                    }
                    decode(
                        &adapter.id,
                        if adapter.id == "ollama" {
                            ollama::http_body(&s)?
                        } else {
                            &s
                        },
                    )
                })()
            };
            let _ = tx.send(result);
        })
        .map_err(|_| "Could not start the local reader.")?;
    let mut grace = None;
    loop {
        if Instant::now() > deadline {
            return Err(
                "Timed out. The provider's result is unknown. Verify before retrying.".into(),
            );
        }
        if stop.load(Ordering::Acquire) {
            if !acp {
                return Err(STOP.into());
            }
            let until = grace.get_or_insert_with(|| Instant::now() + Duration::from_millis(1200));
            if Instant::now() >= *until {
                return Err(managed_acp::CANCEL_UNCONFIRMED.into());
            }
        }
        match rx.recv_timeout(Duration::from_millis(40)) {
            Ok(result) if acp => return result,
            Ok(result) => {
                for _ in 0..100 {
                    if stop.load(Ordering::Acquire) {
                        return Err(STOP.into());
                    }
                    match child.0.try_wait() {
                        Ok(Some(s)) if s.success() => return result,
                        Ok(None) => thread::sleep(Duration::from_millis(20)),
                        _ => return Err(EXIT.into()),
                    }
                }
                return Err(LOST.into());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err(LOST.into()),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}
// Do not infer delivery from provider-authored text. Only the local supervisor and
// the matching terminal ACP frame may assert an outcome stronger than "unknown".
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Delivery {
    NotSent,
    Stopped,
    Canceled,
    Unknown,
}

#[derive(Debug, Serialize)]
pub(crate) struct TurnFailure {
    delivery: Delivery,
    message: String,
}
impl TurnFailure {
    fn before(message: impl Into<String>) -> Self {
        Self {
            delivery: Delivery::NotSent,
            message: message.into(),
        }
    }
    fn unknown() -> Self {
        Self {
            delivery: Delivery::Unknown,
            message: LOST.into(),
        }
    }
    fn supervisor(message: String) -> Self {
        let delivery = match message.as_str() {
            LAUNCH_ERROR | managed_acp::NOT_SENT | managed_acp::models::UNAVAILABLE => {
                Delivery::NotSent
            }
            managed_acp::CANCEL_CONFIRMED => Delivery::Canceled,
            STOP | managed_acp::CANCEL_UNCONFIRMED => Delivery::Stopped,
            _ => Delivery::Unknown,
        };
        Self { delivery, message }
    }
}

// Only for checks before a prompt can be submitted. A stopped check does
// not tell us whether the account is signed in or the server is available.
fn preflight<T>(stop: &AtomicBool, check: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if stop.load(Ordering::Acquire) {
        return Err(managed_acp::NOT_SENT.into());
    }
    let result = check();
    if stop.load(Ordering::Acquire) {
        Err(managed_acp::NOT_SENT.into())
    } else {
        result
    }
}

fn execute(
    r: Request,
    adapter: Adapter,
    root: PathBuf,
    stop: Flag,
    binding: &OnceLock<Destination>,
) -> Result<Reply, TurnFailure> {
    let persistent = matches!(r.mode, ToolMode::Agent | ToolMode::Read);
    let dir = if persistent {
        root.join("agents")
            .join(r.node.trim_start_matches("managed:"))
    } else {
        root.join("turns").join(&r.token)
    };
    let err = "Cannot create a private working folder.";
    // Keep this profile reserved through the child exit. A login from
    // another window must not replace the reviewed connection mid-turn.
    let profile = preflight(&stop, || {
        match &r.account {
            Some(account) => Some(
                account
                    .verify(&root, &r.harness, &r.model, &r.effort, &stop)
                    .map(|guard| (guard, account.clone())),
            ),
            None if matches!(r.harness.as_str(), "codex" | "claude") => Some(
                Account::verify_default(&r.harness, &r.model, &r.effort, &stop),
            ),
            None => None,
        }
        .transpose()
    })
    .map_err(TurnFailure::before)?;
    // Do this before constructing a message or starting any worker. A new
    // profile, changed method or loss of a known identity requires a new node.
    let pin = r.model_config_id.clone().map(|key| (key, r.model.clone()));
    let destination = (
        r.harness.clone(),
        profile.as_ref().map(|(_, account)| account.clone()),
        pin.clone(),
    );
    if binding.get_or_init(|| destination.clone()) != &destination {
        return Err(TurnFailure::before(
            "Account changed. Check the sign-in and start a new agent.",
        ));
    }
    let prepare = || -> Result<(Command, bool), String> {
        let binary =
            resolve(&adapter).ok_or("Client unavailable. Recheck the installed command.")?;
        let tools =
            r.harness == "ollama" && preflight(&stop, || ollama::check_model(&r.model, &stop))?;
        let mut cmd = command(&adapter, &binary, &r, &dir)?;
        if let Some((profile, _)) = &profile {
            profile.bind(&mut cmd)?;
        }
        fs::create_dir_all(dir.parent().ok_or(err)?).map_err(|_| err)?;
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        if let Err(error) = builder.create(&dir) {
            if !persistent || error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(err.into());
            }
        }
        if persistent && (!dir.is_dir() || !crate::text_io::allowed_parent(&dir.join("workspace")))
        {
            return Err(err.into());
        }
        Ok((cmd, tools))
    };
    let cwd = dir
        .to_str()
        .ok_or_else(|| TurnFailure::before(err))?
        .to_owned();
    let (mut cmd, tools) = prepare().map_err(TurnFailure::before)?;
    if tools && r.mode == ToolMode::Agent {
        return ollama::agent::run(&mut cmd, &r, &dir, &stop).map_err(TurnFailure::supervisor);
    }
    let result = supervise_turn(
        &mut cmd,
        adapter,
        cwd,
        message(&r),
        stop,
        &r.node,
        pin,
        r.mode,
    )
    .map_err(TurnFailure::supervisor);
    // Never recursively delete files a user or a tool may have created.
    if !persistent {
        let _ = fs::remove_dir(dir);
    }
    let mut reply = result?;
    if r.harness == "ollama" {
        if r.mode == ToolMode::Agent {
            reply.chat_only = Some(true);
        }
        ollama::confirm_model(&r.model, reply.model.as_deref())?;
    }
    Ok(reply)
}

#[tauri::command]
pub(crate) async fn runtime_turn(
    app: tauri::AppHandle,
    registry: State<'_, Registry>,
    request: Request,
) -> Result<Reply, TurnFailure> {
    let adapter = validate(&request).map_err(TurnFailure::before)?;
    let node = request.node.clone();
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| TurnFailure::before("No local app directory."))?;
    let (stop, binding) = registry
        .lock()
        .map_err(|_| TurnFailure::unknown())?
        .begin(&request)?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        execute(request, adapter, root, stop, &binding)
    })
    .await;
    registry
        .lock()
        .map_err(|_| TurnFailure::unknown())?
        .active
        .remove(&node);
    res.map_err(|_| TurnFailure::unknown())?
}

#[tauri::command]
pub(crate) fn runtime_stop(
    registry: State<'_, Registry>,
    node: String,
    token: String,
) -> Result<(), String> {
    registry.lock().map_err(|_| LOST)?.stop(&node, &token)
}

pub(crate) fn shutdown(app: &tauri::AppHandle) {
    let registry = app.state::<Registry>();
    if let Ok(mut jobs) = registry.lock() {
        jobs.close();
    }
    for _ in 0..40 {
        if registry.lock().is_ok_and(|jobs| jobs.active.is_empty()) {
            break;
        }
        thread::sleep(Duration::from_millis(40));
    }
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
mod tests;
