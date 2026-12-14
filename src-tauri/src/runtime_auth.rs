use crate::runtime::{cleanup_provider_cwd, provider_command, Worker};
use serde::{Deserialize, Serialize};
#[path = "provider_identity.rs"]
pub(crate) mod identity;
#[path = "provider_profiles.rs"]
pub(crate) mod profiles;
use profiles::Scope;
use std::{
    io::Read,
    process::{Child, ExitStatus, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const CANCELED: &str = "Provider sign-in was canceled.";
const TIMED_OUT: &str = "Provider sign-in timed out.";
const UNAVAILABLE: &str = "Could not run the provider sign-in command.";
const UNCONFIRMED: &str = "Could not confirm the current sign-in. Check the provider CLI.";
const POLL: Duration = Duration::from_millis(40);
const STATUS_TIMEOUT: Duration = Duration::from_secs(5);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_STATUS_BYTES: u64 = 16 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Provider {
    Codex,
    Claude,
}

impl Provider {
    fn parse(harness: &str) -> Result<Self, String> {
        match harness {
            "codex" => Ok(Self::Codex),
            "claude" => Ok(Self::Claude),
            _ => Err("Unsupported sign-in provider.".into()),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum AuthStatus {
    SignedIn,
    SignedOut,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Method {
    ApiKey,
    Account,
    Subscription,
    Unknown,
}

// Only enums and a process-local comparison marker cross status IPC. CLI output can include key fragments,
// emails, organization identifiers, and local configuration paths.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct ConnectorStatus {
    state: AuthStatus,
    method: Method,
}

impl ConnectorStatus {
    const UNKNOWN: Self = Self {
        state: AuthStatus::Unknown,
        method: Method::Unknown,
    };
    const SIGNED_OUT: Self = Self {
        state: AuthStatus::SignedOut,
        method: Method::Unknown,
    };
    fn signed_in(method: Method) -> Self {
        Self {
            state: AuthStatus::SignedIn,
            method,
        }
    }
}

impl AuthStatus {
    fn as_str(&self) -> &'static str {
        match self {
            Self::SignedIn => "signed-in",
            Self::SignedOut => "signed-out",
            Self::Unknown => "unknown",
        }
    }
}

struct Flows {
    closing: bool,
    active: Option<(Provider, String, Arc<AtomicBool>)>,
    readers: Vec<(Provider, String)>,
}

static FLOWS: Mutex<Flows> = Mutex::new(Flows {
    closing: false,
    active: None,
    readers: Vec::new(),
});
static FINISHED: Condvar = Condvar::new();
static STATUS_LOCKS: [Mutex<()>; 2] = [Mutex::new(()), Mutex::new(())];

struct Login {
    scope: Scope,
    stop: Arc<AtomicBool>,
}

impl Login {
    fn begin(provider: Provider) -> Result<Self, String> {
        Self::scoped(Scope::current(provider))
    }

    fn scoped(scope: Scope) -> Result<Self, String> {
        let mut flows = FLOWS.lock().map_err(|_| UNAVAILABLE)?;
        if flows.closing {
            return Err(CANCELED.into());
        }
        if flows
            .readers
            .iter()
            .any(|(provider, id)| scope.matches(*provider, id))
        {
            return Err("This profile is in use. Wait for the current check or turn.".into());
        }
        if flows.active.is_some() {
            return Err("A provider sign-in is already in progress.".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        flows.active = Some((scope.provider, scope.id.clone(), stop.clone()));
        Ok(Self { scope, stop })
    }
}

impl Drop for Login {
    fn drop(&mut self) {
        if let Ok(mut flows) = FLOWS.lock() {
            flows.active = None;
            FINISHED.notify_all();
        }
    }
}

fn wait_for_exit(
    child: &mut Child,
    deadline: Instant,
    stop: &AtomicBool,
) -> Result<ExitStatus, &'static str> {
    loop {
        if stop.load(Ordering::Acquire) {
            return Err(CANCELED);
        }
        if Instant::now() >= deadline {
            return Err(TIMED_OUT);
        }
        if let Some(status) = child.try_wait().map_err(|_| UNAVAILABLE)? {
            return Ok(status);
        }
        thread::sleep(POLL);
    }
}

fn codex_status(code: Option<i32>, output: &[u8]) -> ConnectorStatus {
    let output = output.trim_ascii();
    if code == Some(1) && output == b"Not logged in" {
        return ConnectorStatus::SIGNED_OUT;
    }
    if code != Some(0) || output.is_empty() || std::str::from_utf8(output).is_err() {
        return ConnectorStatus::UNKNOWN;
    }
    let mut found = None;
    for line in output.split(|&byte| byte == b'\n').map(<[u8]>::trim_ascii) {
        let method = match line {
            b"Not logged in" => return ConnectorStatus::UNKNOWN,
            b"Logged in using ChatGPT" => Method::Account,
            b"Logged in using Amazon Bedrock API key" => Method::ApiKey,
            _ if line.starts_with(b"API key configured - ") => Method::ApiKey,
            _ if line.starts_with(b"Error checking login status")
                || line.starts_with(b"Unexpected error retrieving API key") =>
            {
                return ConnectorStatus::UNKNOWN
            }
            _ if line.starts_with(b"Logged in using ") => Method::Unknown,
            _ => continue,
        };
        if found.replace(method).is_some() {
            return ConnectorStatus::UNKNOWN;
        }
    }
    // A wrapper can exit successfully without reporting any authentication result.
    found
        .map(ConnectorStatus::signed_in)
        .unwrap_or(ConnectorStatus::UNKNOWN)
}

fn claude_status(code: Option<i32>, output: &[u8]) -> ConnectorStatus {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Status {
        logged_in: bool,
        auth_method: Option<String>,
        subscription_type: Option<String>,
    }
    let Ok(status) = serde_json::from_slice::<Status>(output) else {
        return ConnectorStatus::UNKNOWN;
    };
    match (code, status.logged_in, status.auth_method.as_deref()) {
        (Some(1), false, None | Some("none")) => ConnectorStatus::SIGNED_OUT,
        (Some(0), true, method) => ConnectorStatus::signed_in(match method {
            Some("none") => return ConnectorStatus::UNKNOWN,
            Some("api_key" | "api_key_helper") => Method::ApiKey,
            Some("claude.ai")
                if matches!(
                    status.subscription_type.as_deref(),
                    Some("pro" | "max" | "team" | "enterprise")
                ) =>
            {
                Method::Subscription
            }
            Some("claude.ai" | "oauth_token") => Method::Account,
            _ => Method::Unknown,
        }),
        _ => ConnectorStatus::UNKNOWN,
    }
}

fn parse_status(provider: Provider, code: Option<i32>, output: &[u8]) -> ConnectorStatus {
    if output.len() as u64 > MAX_STATUS_BYTES {
        return ConnectorStatus::UNKNOWN;
    }
    match provider {
        Provider::Codex => codex_status(code, output),
        Provider::Claude => claude_status(code, output),
    }
}

#[derive(Serialize)]
pub(crate) struct Observation {
    #[serde(flatten)]
    status: ConnectorStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    identity: Option<String>,
    #[serde(skip)]
    signals: Option<identity::Signals>,
}

impl Observation {
    fn unbound(status: ConnectorStatus) -> Self {
        Self {
            status,
            identity: None,
            signals: None,
        }
    }
    fn from_output(provider: Provider, code: Option<i32>, bytes: &[u8]) -> Self {
        let status = parse_status(provider, code, bytes);
        if provider != Provider::Claude
            || status.state != AuthStatus::SignedIn
            || !matches!(status.method, Method::Subscription | Method::Account)
        {
            return Self::unbound(status);
        }
        match serde_json::from_slice(bytes)
            .ok()
            .and_then(|row| identity::claude_signals(&row).ok())
        {
            Some(signals) => Self {
                status,
                identity: signals.map(identity::Signals::marker),
                signals,
            },
            None => Self::unbound(ConnectorStatus::UNKNOWN),
        }
    }
}

fn collect_status(scope: &Scope, stop: &AtomicBool) -> Option<ConnectorStatus> {
    collect_observation(scope, stop).map(|o| o.status)
}

fn collect_observation(scope: &Scope, stop: &AtomicBool) -> Option<Observation> {
    let provider = scope.provider;
    // Two workers and automatic setup may check the same CLI. Allow the
    // other two checks to finish, but keep cancellation and queue time bounded.
    let until = Instant::now() + 2 * STATUS_TIMEOUT;
    let _lock = loop {
        if stop.load(Ordering::Acquire) || Instant::now() >= until {
            return None;
        }
        match STATUS_LOCKS[provider as usize].try_lock() {
            Ok(guard) => break guard,
            Err(std::sync::TryLockError::WouldBlock) => thread::sleep(POLL),
            Err(std::sync::TryLockError::Poisoned(_)) => return None,
        }
    };
    let cmd = scope.command().ok()?;
    run_status(provider, cmd, stop)
}

fn run_status(
    provider: Provider,
    mut cmd: std::process::Command,
    stop: &AtomicBool,
) -> Option<Observation> {
    cmd.stdin(Stdio::null());
    match provider {
        Provider::Codex => cmd
            .args(["login", "status"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped()),
        Provider::Claude => cmd
            .args(["auth", "status", "--json"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null()),
    };
    let deadline = Instant::now() + STATUS_TIMEOUT;
    let mut worker = Worker(cmd.spawn().ok()?);
    let reader: Box<dyn Read + Send> = match provider {
        Provider::Codex => Box::new(worker.0.stderr.take()?),
        Provider::Claude => Box::new(worker.0.stdout.take()?),
    };
    let (status, bytes) = read_probe(worker, reader, MAX_STATUS_BYTES, deadline, stop)?;
    Some(Observation::from_output(provider, status.code(), &bytes))
}

// The supervisor owns the child until the entire probe finishes. A blocked
// pipe reader cannot hold up Stop or keep the process alive on shutdown.
pub(crate) fn read_probe(
    mut worker: Worker,
    reader: impl Read + Send + 'static,
    limit: u64,
    deadline: Instant,
    stop: &AtomicBool,
) -> Option<(ExitStatus, Vec<u8>)> {
    let (tx, rx) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("provider-probe".into())
        .spawn(move || {
            let mut bytes = Vec::new();
            if reader.take(limit + 1).read_to_end(&mut bytes).is_ok() && bytes.len() as u64 <= limit
            {
                let _ = tx.send(bytes);
            }
        })
        .ok()?;
    while !stop.load(Ordering::Acquire) && Instant::now() < deadline {
        match rx.recv_timeout(POLL) {
            Ok(bytes) => {
                let status = wait_for_exit(&mut worker.0, deadline, stop).ok()?;
                return Some((status, bytes));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    None
}

fn sign_in(login: &Login) -> Result<String, String> {
    let check = || {
        collect_status(&login.scope, &login.stop)
            .unwrap_or(ConnectorStatus::UNKNOWN)
            .state
    };
    let initial = check();
    if login.stop.load(Ordering::Acquire) {
        return Err(CANCELED.into());
    }
    match initial {
        AuthStatus::SignedIn => return Ok(initial.as_str().into()),
        AuthStatus::Unknown => return Err(UNCONFIRMED.into()),
        AuthStatus::SignedOut => {}
    }
    let mut cmd = login.scope.command()?;
    match login.scope.provider {
        Provider::Codex => cmd.arg("login"),
        Provider::Claude => cmd.args(["auth", "login"]),
    };
    if login.stop.load(Ordering::Acquire) {
        return Err(CANCELED.into());
    }
    let mut worker = Worker(
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| UNAVAILABLE)?,
    );
    let waited = wait_for_exit(&mut worker.0, Instant::now() + LOGIN_TIMEOUT, &login.stop);
    drop(worker);
    if login.stop.load(Ordering::Acquire) {
        return Err(CANCELED.into());
    }
    let status = check();
    if login.stop.load(Ordering::Acquire) {
        return Err(CANCELED.into());
    }
    if status != AuthStatus::SignedIn {
        waited?;
    }
    Ok(status.as_str().into())
}

#[tauri::command]
pub(crate) async fn connector_status(harness: String) -> Result<Observation, String> {
    let provider = Provider::parse(&harness)?;
    if crate::ui_smoke() {
        // A synthetic home does not isolate the real client's keychain.
        return Ok(Observation::unbound(ConnectorStatus::UNKNOWN));
    }
    let status = tauri::async_runtime::spawn_blocking(move || {
        let scope = Scope::current(provider);
        let _guard = scope.reserve().ok()?;
        collect_observation(&scope, &AtomicBool::new(false))
    })
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| Observation::unbound(ConnectorStatus::UNKNOWN));
    Ok(status)
}

#[tauri::command]
pub(crate) async fn provider_status(harness: String) -> Result<String, String> {
    Ok(connector_status(harness)
        .await?
        .status
        .state
        .as_str()
        .into())
}

#[tauri::command]
pub(crate) async fn provider_login(harness: String) -> Result<String, String> {
    let login = Login::begin(Provider::parse(&harness)?)?;
    tauri::async_runtime::spawn_blocking(move || sign_in(&login))
        .await
        .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub(crate) fn provider_cancel(harness: String) -> Result<(), String> {
    cancel(Provider::parse(&harness)?, "default")
}

fn cancel(provider: Provider, profile: &str) -> Result<(), String> {
    let flows = FLOWS.lock().map_err(|_| UNAVAILABLE)?;
    let (_, _, stop) = flows
        .active
        .as_ref()
        .filter(|(active, id, _)| *active == provider && id == profile)
        .ok_or("No active sign-in for this provider.")?;
    stop.store(true, Ordering::Release);
    Ok(())
}

pub(crate) fn shutdown() {
    if let Ok(mut flows) = FLOWS.lock() {
        flows.closing = true;
        if let Some((_, _, stop)) = &flows.active {
            stop.store(true, Ordering::Release);
            let _ = FINISHED.wait_timeout_while(flows, Duration::from_secs(1), |flows| {
                flows.active.is_some()
            });
        }
    }
    cleanup_provider_cwd();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_status_distinguishes_signed_out_from_cli_failure() {
        assert_eq!(
            parse_status(Provider::Codex, Some(0), b"fixture"),
            ConnectorStatus::UNKNOWN
        );
        assert_eq!(
            parse_status(Provider::Codex, Some(1), b"Not logged in\r\n"),
            ConnectorStatus::SIGNED_OUT
        );
        assert_eq!(
            parse_status(Provider::Codex, Some(1), b"Error checking login status"),
            ConnectorStatus::UNKNOWN
        );
        assert_eq!(
            parse_status(Provider::Codex, None, b"Not logged in\n"),
            ConnectorStatus::UNKNOWN
        );
    }

    #[test]
    fn claude_status_reads_boolean_and_validates_exit_code() {
        let signed_in =
            br#"{"loggedIn":true,"email":"fixture@example.invalid","orgId":"internal"}"#;
        let signed_out = br#"{"loggedIn":false,"authMethod":"none"}"#;
        assert_eq!(
            parse_status(Provider::Claude, Some(0), signed_in),
            ConnectorStatus::signed_in(Method::Unknown)
        );
        assert_eq!(
            parse_status(Provider::Claude, Some(1), signed_out),
            ConnectorStatus::SIGNED_OUT
        );
        assert_eq!(
            parse_status(Provider::Claude, Some(0), signed_out),
            ConnectorStatus::UNKNOWN
        );
        assert_eq!(
            parse_status(Provider::Claude, Some(1), b"{}"),
            ConnectorStatus::UNKNOWN
        );
        assert_eq!(
            parse_status(
                Provider::Claude,
                Some(0),
                &vec![b' '; MAX_STATUS_BYTES as usize + 1]
            ),
            ConnectorStatus::UNKNOWN
        );
    }

    #[test]
    fn codex_method_is_reduced_to_an_enum_even_for_multiline_output() {
        for (output, method) in [
            ("Logged in using ChatGPT\n", "account"),
            (
                "API key configured - sk-fixture\nBilling notice\n",
                "api-key",
            ),
            ("Logged in using Amazon Bedrock API key\r\n", "api-key"),
            ("Logged in using workload identity", "unknown"),
        ] {
            let result = parse_status(Provider::Codex, Some(0), output.as_bytes());
            assert_eq!(
                serde_json::to_value(result).unwrap(),
                serde_json::json!({"state":"signed-in","method":method})
            );
        }
    }

    #[test]
    fn claude_method_never_exposes_identifiers_or_infers_a_plan_from_an_account() {
        for (auth, plan, method) in [
            ("claude.ai", "max", "subscription"),
            ("claude.ai", "", "account"),
            ("oauth_token", "pro", "account"),
            ("api_key", "pro", "api-key"),
            ("api_key_helper", "", "api-key"),
            ("third_party", "", "unknown"),
            ("unrecognized", "", "unknown"),
        ] {
            let input = serde_json::json!({
                "loggedIn":true, "authMethod":auth, "subscriptionType":plan,
                "email":"fixture@example.invalid", "orgId":"private", "path":"/private"
            });
            let result = parse_status(Provider::Claude, Some(0), input.to_string().as_bytes());
            assert_eq!(
                serde_json::to_value(result).unwrap(),
                serde_json::json!({"state":"signed-in","method":method})
            );
        }
    }

    #[test]
    fn missing_and_contradictory_output_cannot_trigger_a_login_prompt() {
        for (provider, code, output) in [
            (Provider::Codex, 0, b"".as_slice()),
            (Provider::Codex, 0, b"\xff"),
            (Provider::Codex, 0, b"Not logged in"),
            (Provider::Codex, 1, b"Error\nNot logged in"),
            (
                Provider::Codex,
                0,
                b"Logged in using ChatGPT\nAPI key configured - key",
            ),
            (
                Provider::Claude,
                0,
                br#"{"loggedIn":true,"authMethod":"none"}"#,
            ),
            (
                Provider::Claude,
                1,
                br#"{"loggedIn":false,"authMethod":"api_key"}"#,
            ),
            (Provider::Claude, 1, br#"{"loggedIn":"false"}"#),
            (Provider::Claude, 1, b""),
        ] {
            assert_eq!(
                parse_status(provider, Some(code), output),
                ConnectorStatus::UNKNOWN
            );
        }
        assert_eq!(
            serde_json::to_value(ConnectorStatus::SIGNED_OUT).unwrap(),
            serde_json::json!({"state":"signed-out","method":"unknown"})
        );
        assert_eq!(
            serde_json::to_value(ConnectorStatus::UNKNOWN).unwrap(),
            serde_json::json!({"state":"unknown","method":"unknown"})
        );
    }

    #[test]
    fn only_known_providers_can_begin_or_cancel_and_flows_cannot_overlap() {
        for harness in ["", "ollama", "Codex", "codex login", "--help"] {
            assert!(Provider::parse(harness).is_err());
            assert!(provider_cancel(harness.into()).is_err());
        }
        let login = Login::begin(Provider::Codex).unwrap();
        assert!(Login::begin(Provider::Codex).is_err());
        assert!(Login::begin(Provider::Claude).is_err());
        assert!(provider_cancel("claude".into()).is_err());
        assert!(profiles::account_cancel("codex".into(), "a".repeat(32)).is_err());
        assert!(!login.stop.load(Ordering::Acquire));
        assert!(provider_cancel("codex".into()).is_ok());
        assert!(login.stop.load(Ordering::Acquire));
        drop(login);
        assert!(Login::begin(Provider::Claude).is_ok());
        let mut named = Scope::current(Provider::Codex);
        named.id = "a".repeat(32);
        let login = Login::scoped(named.clone()).unwrap();
        assert!(named.reserve().is_err());
        assert!(provider_cancel("codex".into()).is_err());
        assert!(profiles::account_cancel("codex".into(), "b".repeat(32)).is_err());
        assert!(!login.stop.load(Ordering::Acquire));
        profiles::account_cancel("codex".into(), named.id.clone()).unwrap();
        assert!(login.stop.load(Ordering::Acquire));
        drop(login);
        let _first = named.reserve().unwrap();
        let _second = named.reserve().unwrap();
        assert!(Login::scoped(named).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn polling_a_silent_process_obeys_timeout_and_cancellation() {
        use std::{os::unix::process::CommandExt, process::Command};
        let mut child = Worker(
            Command::new("/bin/sleep")
                .process_group(0)
                .arg("5")
                .spawn()
                .unwrap(),
        );
        let stop = AtomicBool::new(false);
        let start = Instant::now();
        assert_eq!(
            wait_for_exit(&mut child.0, start + POLL * 2, &stop).unwrap_err(),
            TIMED_OUT
        );
        stop.store(true, Ordering::Release);
        assert_eq!(
            wait_for_exit(&mut child.0, start + Duration::from_secs(5), &stop).unwrap_err(),
            CANCELED
        );
        drop(child);
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
