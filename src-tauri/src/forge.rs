//! Reviewed branch operations. The WebView cannot choose a URL, executable,
//! directory, credential or Git flag. Writes consume one reviewed ticket.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;

#[path = "forge_git.rs"]
mod git;
#[path = "forge_github.rs"]
mod github;

const FAILED: &str = "Could not confirm the request. Check access and refresh the repository.";
const CHANGED: &str = "The branch or review changed. Reload and review again.";
const UNCONFIRMED: &str =
    "Result unconfirmed. Check the repository and agent tasks before trying again.";
const BAD: &str = "Review the account, repository, branch and action.";
const GITHUB: &str = "github.com";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Target {
    host: String,
    repo: String,
    account: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Branch {
    name: String,
    sha: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Pull {
    number: u64,
    title: String,
    head: String,
    base: String,
    sha: String,
    base_sha: String,
    state: String,
    review: String,
    draft: bool,
}
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    branches: Vec<Branch>,
    pulls: Vec<Pull>,
    default_branch: String,
    owner_type: String,
    private: bool,
    truncated: bool,
}
#[derive(Serialize)]
pub(crate) struct Inventory {
    key: String,
    snapshot: Snapshot,
}
#[derive(Serialize)]
pub(crate) struct Account {
    login: String,
    active: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Repository {
    repo: String,
    private: bool,
    owner_type: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Action {
    Checkout,
    Push,
    Create,
    Merge,
    Agent,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Intent {
    action: Action,
    target: Target,
    branch: Branch,
    base: Option<Branch>,
    pr: Option<Pull>,
    message: Option<String>,
    local_sha: Option<String>,
}
#[derive(Serialize, Clone)]
pub(crate) struct Ticket {
    id: String,
    intent: Intent,
    path: String,
}
#[derive(Serialize)]
pub(crate) struct Receipt {
    outcome: String,
    reference: String,
}
#[derive(Serialize)]
pub(crate) struct Local {
    path: String,
    sha: String,
}

fn valid_login(s: &str) -> bool {
    (1..=39).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('-')
        && !s.contains("--")
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn valid_repo(host: &str, s: &str) -> bool {
    let parts: Vec<_> = s.split('/').collect();
    matches!(
        host,
        "github.com" | "gitlab.com" | "bitbucket.org" | "gitee.com"
    ) && s.len() <= 320
        && (parts.len() == 2 || host == "gitlab.com" && (3..=10).contains(&parts.len()))
        && (host != GITHUB || valid_login(parts[0]))
        && parts.iter().all(|p| {
            (1..=100).contains(&p.len())
                && !p.starts_with('-')
                && !p.ends_with('.')
                && !p.to_ascii_lowercase().ends_with(".git")
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        })
}
pub(crate) fn origin(url: &str) -> Option<(String, String)> {
    for host in [GITHUB, "gitlab.com", "gitee.com", "bitbucket.org"] {
        for prefix in [
            format!("https://{host}/"),
            format!("ssh://git@{host}/"),
            format!("git@{host}:"),
        ] {
            if !url
                .get(..prefix.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(&prefix))
            {
                continue;
            }
            let slug = &url[prefix.len()..];
            let slug = slug.strip_suffix('/').unwrap_or(slug);
            let clean = if host == GITHUB {
                slug.to_ascii_lowercase()
            } else {
                slug.to_string()
            };
            let slug = clean.strip_suffix(".git").unwrap_or(&clean);
            if !valid_repo(host, slug) {
                return None;
            }
            let target = Target {
                host: host.into(),
                repo: slug.into(),
                account: String::new(),
            };
            return Some((target.key(), target.repo));
        }
    }
    None
}

fn valid_sha(s: &str) -> bool {
    matches!(s.len(), 40 | 64)
        && !s.bytes().all(|b| b == b'0')
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn valid_branch(s: &str) -> bool {
    (1..=512).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('.')
        && !s.contains("..")
        && !s.eq_ignore_ascii_case("HEAD")
        && s.split('/')
            .all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with(".lock"))
        && s.chars()
            .all(|c| c.is_alphanumeric() || "/-._+".contains(c))
}
impl Target {
    fn validate(&self) -> Result<(), String> {
        if !valid_repo(&self.host, &self.repo)
            || if self.host == GITHUB {
                !valid_login(&self.account) || self.repo != self.repo.to_ascii_lowercase()
            } else {
                !self.account.is_empty()
            }
        {
            return Err(BAD.into());
        }
        Ok(())
    }
    fn key(&self) -> String {
        let prefix = self.host.split('.').next().unwrap_or_default();
        format!(
            "{prefix}:{}",
            crate::agent_files::digest(self.repo.as_bytes())
        )
    }
}

// Cap both output and elapsed time. Provider diagnostics can contain source
// paths and account details, so stderr is never returned or recorded.
fn run(
    cmd: &mut Command,
    input: Option<&[u8]>,
    limit: usize,
    seconds: u64,
) -> Result<Vec<u8>, String> {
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
    let mut child = cmd
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let mut stdout = child.stdout.take().ok_or(FAILED)?;
    if let Some(mut stdin) = child.stdin.take() {
        let buf = input.unwrap_or_default().to_vec();
        thread::spawn(move || {
            let _ = stdin.write_all(&buf);
        });
    }
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        let ok = stdout
            .by_ref()
            .take(limit as u64 + 1)
            .read_to_end(&mut buf)
            .is_ok()
            && buf.len() <= limit;
        let _ = tx.send(ok.then_some(buf));
    });
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let result = rx
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
        .flatten();
    if let Some(data) = result {
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(status)) => {
                    return if status.success() {
                        Ok(data)
                    } else {
                        Err(FAILED.into())
                    }
                }
                Ok(None) => thread::sleep(Duration::from_millis(20)),
                Err(_) => break,
            }
        }
    }
    #[cfg(unix)]
    if let Ok(pid) = i32::try_from(child.id()) {
        // SAFETY: the child started in its own process group and has not been reaped.
        if pid > 1 {
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(FAILED.into())
}
fn gh_path() -> Result<&'static str, String> {
    let candidates = if cfg!(windows) {
        &[r"C:\Program Files\GitHub CLI\gh.exe"][..]
    } else {
        &[
            "/opt/homebrew/bin/gh",
            "/usr/local/bin/gh",
            "/usr/bin/gh",
            "/snap/bin/gh",
        ][..]
    };
    candidates
        .iter()
        .copied()
        .find(|p| Path::new(p).is_file())
        .ok_or_else(|| "Install GitHub CLI and sign in with gh auth login.".into())
}
fn gh() -> Result<Command, String> {
    let mut cmd = Command::new(gh_path()?);
    cmd.env_clear();
    for key in [
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "SystemRoot",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_CONFIG_HOME",
        "XDG_RUNTIME_DIR",
        "GH_CONFIG_DIR",
        "TMPDIR",
        "TEMP",
        "TMP",
    ] {
        if let Some(v) = env::var_os(key) {
            cmd.env(key, v);
        }
    }
    #[cfg(unix)]
    cmd.current_dir("/")
        .env("PATH", "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin");
    #[cfg(windows)]
    cmd.current_dir(r"C:\Windows")
        .env("PATH", r"C:\Windows\System32;C:\Program Files\Git\cmd");
    cmd.env("GH_HOST", GITHUB)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
        .env("GH_PAGER", "")
        .env("NO_COLOR", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    Ok(cmd)
}
#[cfg(test)]
type Mock = Box<dyn Fn(&[&str], Option<&[u8]>) -> Result<Value, String>>;
struct Client {
    token: Option<String>,
    #[cfg(test)]
    mock: Option<Mock>,
}
impl Client {
    fn public() -> Self {
        Self {
            token: None,
            #[cfg(test)]
            mock: None,
        }
    }
    #[cfg(test)]
    fn fake(f: Mock) -> Self {
        Self {
            token: None,
            mock: Some(f),
        }
    }
    fn for_target(target: &Target) -> Result<Self, String> {
        target.validate()?;
        if target.host == GITHUB {
            Self::user(&target.account)
        } else {
            Ok(Self::public())
        }
    }
    fn user(login: &str) -> Result<Self, String> {
        if !valid_login(login) {
            return Err(BAD.into());
        }
        let token = run(
            gh()?.args(["auth", "token", "--hostname", GITHUB, "--user", login]),
            None,
            4096,
            15,
        )
        .map_err(|_| "Sign in to the selected account with GitHub CLI and try again.")?;
        let secret = String::from_utf8(token).map_err(|_| FAILED)?;
        let secret = secret.trim();
        if secret.is_empty() || !secret.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(FAILED.into());
        }
        let client = Self {
            token: Some(secret.to_owned()),
            ..Self::public()
        };
        let me = client.api(&["user"], None)?;
        if me["login"].as_str() != Some(login) {
            return Err("The GitHub account changed. Choose the account again.".into());
        }
        Ok(client)
    }
    fn gh(&self) -> Result<Command, String> {
        let mut cmd = gh()?;
        cmd.env("GH_TOKEN", self.token.as_ref().ok_or(BAD)?);
        Ok(cmd)
    }
    fn api(&self, args: &[&str], input: Option<&[u8]>) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(f) = &self.mock {
            return f(args, input);
        }
        let bytes = run(
            self.gh()?.args(["api", "--hostname", GITHUB]).args(args),
            input,
            8 * 1024 * 1024,
            30,
        )?;
        serde_json::from_slice(&bytes).map_err(|_| FAILED.into())
    }
    fn git_auth(&self, cmd: &mut Command) -> Result<(), String> {
        if let Some(token) = &self.token {
            let bin = gh_path()?.replace('\\', "/");
            // The Git child has a deliberately invalid HOME. Give gh an
            // isolated configuration path so it uses only this request's login.
            cmd.env(
                "GH_CONFIG_DIR",
                env::temp_dir().join(format!("canvas-gh-{}", uuid::Uuid::new_v4())),
            )
            .env("GH_TOKEN", token)
            .env("GH_HOST", GITHUB)
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("GIT_CONFIG_COUNT", "3")
            .env("GIT_CONFIG_KEY_0", "credential.helper")
            .env("GIT_CONFIG_VALUE_0", "")
            .env("GIT_CONFIG_KEY_1", "credential.https://github.com.helper")
            .env(
                "GIT_CONFIG_VALUE_1",
                format!("!\"{bin}\" auth git-credential"),
            )
            .env("GIT_CONFIG_KEY_2", "http.followRedirects")
            .env("GIT_CONFIG_VALUE_2", "false");
        }
        Ok(())
    }
}

fn accounts() -> Result<Vec<Account>, String> {
    let bytes = run(
        gh()?.args([
            "auth",
            "status",
            "--hostname",
            GITHUB,
            "--json",
            "hosts",
            "--jq",
            r#"[.hosts["github.com"][]|select(.state=="success")|{login,active}]"#,
        ]),
        None,
        32768,
        35,
    )
    .map_err(|_| "Connect an account using gh auth login, then check again.")?;
    let rows: Vec<Value> = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    let mut out = Vec::new();
    for r in rows.into_iter().take(50) {
        let login = r["login"]
            .as_str()
            .filter(|s| valid_login(s))
            .ok_or(FAILED)?;
        if out.iter().any(|a: &Account| a.login == login) {
            return Err(FAILED.into());
        }
        out.push(Account {
            login: login.to_owned(),
            active: r["active"].as_bool().ok_or(FAILED)?,
        });
    }
    out.sort_by_key(|a| !a.active);
    Ok(out)
}
fn repos(client: &Client, page: u32) -> Result<Vec<Repository>, String> {
    if !(1..=100).contains(&page) {
        return Err(BAD.into());
    }
    let data=client.api(&[&format!("user/repos?per_page=50&page={page}&sort=updated&affiliation=owner,collaborator,organization_member")],None)?;
    let mut out = Vec::new();
    for r in data.as_array().ok_or(FAILED)?.iter().take(50) {
        if let Some(name) = r["full_name"].as_str().filter(|s| valid_repo(GITHUB, s)) {
            let kind = match r["owner"]["type"].as_str() {
                Some("Organization") => "Organization",
                Some("User") => "User",
                _ => "Unknown",
            };
            out.push(Repository {
                repo: name.to_ascii_lowercase(),
                private: r["private"].as_bool().unwrap_or(true),
                owner_type: kind.into(),
            })
        }
    }
    Ok(out)
}
fn read(client: &Client, target: &Target) -> Result<Snapshot, String> {
    target.validate()?;
    if target.host == GITHUB {
        return github::read(client, target);
    }
    let (branches, truncated) = git::branches(client, target)?;
    Ok(Snapshot {
        branches,
        truncated,
        default_branch: String::new(),
        owner_type: "Public".into(),
        private: false,
        pulls: Vec::new(),
    })
}
fn location(root: &Path, target: &Target, name: &str) -> Result<PathBuf, String> {
    target.validate()?;
    if !valid_branch(name) || !root.is_absolute() {
        return Err(BAD.into());
    }
    let identity = serde_json::to_vec(&(target, name)).map_err(|_| BAD)?;
    let parent = root.join("branch-checkouts");
    if !crate::text_io::allowed_parent(&parent) {
        return Err("Check the Canvas data directory.".into());
    }
    let dest = parent.join(crate::agent_files::digest(&identity));
    match parent.symlink_metadata() {
        Ok(m) if m.is_dir() && crate::text_io::allowed_parent(&dest) => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                // SAFETY: geteuid has no arguments and only returns the current user ID.
                if m.mode() & 0o077 != 0 || m.uid() != unsafe { libc::geteuid() } {
                    return Err(BAD.into());
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        _ => return Err("Check permissions on the branch checkout directory.".into()),
    }
    Ok(dest)
}
fn local(root: &Path, target: &Target, name: &str) -> Result<Option<Local>, String> {
    let dest = location(root, target, name)?;
    if !dest.try_exists().map_err(|_| FAILED)? {
        return Ok(None);
    }
    let sha = git::local(&dest, name)?;
    Ok(Some(Local {
        path: dest.to_str().ok_or(BAD)?.into(),
        sha,
    }))
}

impl Intent {
    fn validate(&self) -> Result<(), String> {
        self.target.validate()?;
        let ok = |b: &Branch| valid_branch(&b.name) && valid_sha(&b.sha);
        if !ok(&self.branch)
            || (self.target.host != GITHUB && self.action != Action::Checkout)
            || self.base.is_some() != matches!(self.action, Action::Create | Action::Merge)
            || self.pr.is_some() != (self.action == Action::Merge)
            || self.message.is_some() != matches!(self.action, Action::Create | Action::Agent)
            || self.local_sha.is_some() != (self.action == Action::Push)
            || self
                .local_sha
                .as_ref()
                .is_some_and(|v| !valid_sha(v) || v == &self.branch.sha)
            || self
                .base
                .as_ref()
                .is_some_and(|b| !ok(b) || b.name == self.branch.name || b.sha == self.branch.sha)
        {
            return Err(BAD.into());
        }
        if let Some(s) = &self.message {
            let create = self.action == Action::Create;
            if s.trim() != s
                || s.is_empty()
                || s.chars().count() > if create { 180 } else { 4000 }
                || s.chars()
                    .any(|c| c.is_control() && (create || !matches!(c, '\n' | '\t')))
            {
                return Err(BAD.into());
            }
        }
        Ok(())
    }
    fn verify(&self, s: &Snapshot) -> Result<(), String> {
        self.validate()?;
        let matches = |b: &Branch| {
            s.branches.iter().filter(|r| r.name == b.name).count() == 1 && s.branches.contains(b)
        };
        if !matches(&self.branch) || self.base.as_ref().is_some_and(|b| !matches(b)) {
            return Err(CHANGED.into());
        }
        match self.action {
            Action::Checkout | Action::Agent => (),
            Action::Push if self.branch.name == s.default_branch || s.default_branch.is_empty() => {
                return Err("Choose a non-default branch to push.".into())
            }
            Action::Create => {
                let base = self.base.as_ref().ok_or(BAD)?;
                if s.truncated
                    || s.pulls
                        .iter()
                        .any(|p| p.head == self.branch.name && p.base == base.name)
                {
                    return Err("Check open requests before creating another.".into());
                }
            }
            Action::Merge => {
                let p = self.pr.as_ref().ok_or(BAD)?;
                let b = self.base.as_ref().ok_or(BAD)?;
                if !s.pulls.contains(p)
                    || p.head != self.branch.name
                    || p.base != b.name
                    || p.sha != self.branch.sha
                    || p.base_sha != b.sha
                    || p.draft
                    || p.state != "CLEAN"
                    || !matches!(p.review.as_str(), "APPROVED" | "UNKNOWN")
                {
                    return Err(CHANGED.into());
                }
            }
            _ => (),
        }
        Ok(())
    }
    fn recheck(&self, root: &Path, client: &Client) -> Result<PathBuf, String> {
        self.verify(&read(client, &self.target)?)?;
        let dest = location(root, &self.target, &self.branch.name)?;
        match self.action {
            Action::Checkout if dest.symlink_metadata().is_ok() => {
                return Err(
                    "A separate checkout already exists. Canvas will not overwrite it.".into(),
                )
            }
            Action::Push
                if self.local_sha.as_ref() != Some(&git::local(&dest, &self.branch.name)?) =>
            {
                return Err(CHANGED.into())
            }
            _ => (),
        }
        Ok(dest)
    }
}
fn agent_reference(data: &[u8], repo: &str) -> Result<String, String> {
    // Never forward arbitrary CLI output or URL parameters to the renderer.
    let text = std::str::from_utf8(data).map_err(|_| UNCONFIRMED)?;
    let prefix = format!("https://github.com/{repo}/");
    for word in text.split_whitespace() {
        if !word.to_ascii_lowercase().starts_with(&prefix) {
            continue;
        }
        let suffix = &word[prefix.len()..];
        let parts: Vec<_> = suffix.split('/').collect();
        let number = |v: &str| v.parse::<u32>().is_ok_and(|n| n > 0);
        if match parts.as_slice() {
            ["pull", n] => number(n),
            ["pull", n, "agent-sessions", id] => {
                number(n)
                    && !id.is_empty()
                    && id.len() <= 80
                    && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            }
            _ => false,
        } {
            return Ok(word.to_owned());
        }
    }
    Err(UNCONFIRMED.into())
}
fn execute(root: &Path, intent: Intent) -> Result<Receipt, String> {
    use Action::*;
    intent.validate()?;
    let t = &intent.target;
    let b = &intent.branch;
    let client = Client::for_target(t)?;
    let dest = intent.recheck(root, &client)?;
    let (outcome, reference) = match intent.action {
        Checkout => {
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder
                .recursive(true)
                .create(dest.parent().ok_or(BAD)?)
                .map_err(|_| "Cannot create the checkout directory.")?;
            location(root, t, &b.name)?;
            git::checkout(&client, t, b, &dest)?;
            let copy = local(root, t, &b.name)?.ok_or(UNCONFIRMED)?;
            if copy.sha != b.sha {
                return Err(CHANGED.into());
            }
            ("Checked out", copy.path)
        }
        Push => {
            let oid = intent.local_sha.as_ref().ok_or(BAD)?;
            git::push(&client, t, b, &dest, oid)?;
            let updated = read(&client, t).map_err(|_| UNCONFIRMED)?;
            if !updated
                .branches
                .iter()
                .any(|r| r.name == b.name && r.sha == *oid)
            {
                return Err(UNCONFIRMED.into());
            }
            ("Push verified", oid.clone())
        }
        Create => {
            let n = github::create(
                &client,
                t,
                b,
                intent.base.as_ref().ok_or(BAD)?,
                intent.message.as_deref().ok_or(BAD)?,
            )?;
            (
                "Pull request created",
                format!("https://github.com/{}/pull/{n}", t.repo),
            )
        }
        Merge => (
            "Merge verified",
            github::merge(&client, t, intent.pr.as_ref().ok_or(BAD)?)?,
        ),
        Agent => {
            let result = run(
                client.gh()?.args([
                    "agent-task",
                    "create",
                    "--repo",
                    &t.repo,
                    "--base",
                    &b.name,
                    "--from-file",
                    "-",
                ]),
                Some(intent.message.as_deref().ok_or(BAD)?.as_bytes()),
                16384,
                90,
            )
            .map_err(|_| UNCONFIRMED)?;
            ("GitHub task submitted", agent_reference(&result, &t.repo)?)
        }
    };
    Ok(Receipt {
        outcome: outcome.into(),
        reference,
    })
}

#[derive(Default)]
struct Reviews {
    pending: Option<(Instant, Ticket)>,
}
impl Reviews {
    fn issue(&mut self, intent: Intent, path: String) -> Ticket {
        let ticket = Ticket {
            id: uuid::Uuid::new_v4().to_string(),
            intent,
            path,
        };
        self.pending = Some((Instant::now(), ticket.clone()));
        ticket
    }
    fn take(&mut self, id: &str) -> Result<Intent, String> {
        let (at, t) = self.pending.take().ok_or(CHANGED)?;
        if t.id != id || at.elapsed() >= Duration::from_secs(120) {
            return Err(CHANGED.into());
        }
        Ok(t.intent)
    }
}
static REVIEWS: Mutex<Reviews> = Mutex::new(Reviews { pending: None });
static WRITE: Mutex<()> = Mutex::new(());
async fn spawn<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if crate::ui_smoke() {
        return Err(BAD.into());
    }
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| FAILED.to_string())?
}
fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|_| BAD.into())
}
#[tauri::command]
pub(crate) async fn forge_accounts() -> Result<Vec<Account>, String> {
    spawn(accounts).await
}
#[tauri::command]
pub(crate) async fn forge_repos(account: String, page: u32) -> Result<Vec<Repository>, String> {
    spawn(move || repos(&Client::user(&account)?, page)).await
}
#[tauri::command]
pub(crate) async fn forge_read(target: Target) -> Result<Inventory, String> {
    spawn(move || {
        let client = Client::for_target(&target)?;
        Ok(Inventory {
            key: target.key(),
            snapshot: read(&client, &target)?,
        })
    })
    .await
}
#[derive(Serialize)]
pub(crate) struct Activity {
    number: u64,
    state: String,
    id: String,
}
fn filter_activity(rows: &Value, t: &Target) -> Result<Vec<Activity>, String> {
    let mut out = Vec::new();
    for row in rows.as_array().ok_or(FAILED)?.iter().take(100) {
        if !row["repository"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(&t.repo))
        {
            continue;
        }
        let Some(number) = row["pullRequestNumber"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= i32::MAX as u64)
        else {
            continue;
        };
        let Some(id) = row["id"].as_str().filter(|s| {
            !s.is_empty()
                && s.len() <= 80
                && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        }) else {
            continue;
        };
        let state = row["state"]
            .as_str()
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 50
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_- ".contains(&c))
            })
            .unwrap_or("unknown");
        out.push(Activity {
            number,
            state: state.into(),
            id: id.into(),
        })
    }
    Ok(out)
}
#[tauri::command]
pub(crate) async fn forge_activity(target: Target) -> Result<Vec<Activity>, String> {
    spawn(move || {
        if target.host != GITHUB {
            return Err(BAD.into());
        }
        let client = Client::for_target(&target)?;
        let bytes = run(
            client.gh()?.args([
                "agent-task",
                "list",
                "--limit",
                "100",
                "--json",
                "repository,pullRequestNumber,id,state",
            ]),
            None,
            512 * 1024,
            45,
        )
        .map_err(|_| "Check GitHub Copilot access and GitHub CLI agent-task support.")?;
        filter_activity(
            &serde_json::from_slice(&bytes).map_err(|_| FAILED)?,
            &target,
        )
    })
    .await
}
#[tauri::command]
pub(crate) async fn forge_reveal(
    app: tauri::AppHandle,
    target: Target,
    branch: String,
) -> Result<(), String> {
    let root = root(&app)?;
    spawn(move || {
        let item = local(&root, &target, &branch)?.ok_or(BAD)?;
        #[cfg(target_os = "macos")]
        let mut cmd = Command::new("/usr/bin/open");
        #[cfg(target_os = "linux")]
        let mut cmd = Command::new("/usr/bin/xdg-open");
        #[cfg(windows)]
        let mut cmd = Command::new(r"C:\Windows\explorer.exe");
        cmd.arg(item.path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|mut c| {
                thread::spawn(move || {
                    let _ = c.wait();
                });
            })
            .map_err(|_| "Open the checkout folder manually.".into())
    })
    .await
}
#[tauri::command]
pub(crate) async fn forge_local(
    app: tauri::AppHandle,
    target: Target,
    branch: String,
) -> Result<Option<Local>, String> {
    let root = root(&app)?;
    spawn(move || local(&root, &target, &branch)).await
}
#[tauri::command]
pub(crate) async fn forge_preview(app: tauri::AppHandle, intent: Intent) -> Result<Ticket, String> {
    let root = root(&app)?;
    spawn(move || {
        let _guard = WRITE
            .try_lock()
            .map_err(|_| "Another operation is in progress.")?;
        let mut deny = REVIEWS.lock().map_err(|_| BAD)?;
        deny.pending = None;
        drop(deny);
        intent.validate()?;
        let client = Client::for_target(&intent.target)?;
        if intent.action == Action::Agent {
            run(
                client.gh()?.args(["agent-task", "create", "--help"]),
                None,
                65536,
                8,
            )
            .map_err(|_| "Install GitHub CLI with agent-task support.")?;
        }
        let dest = intent.recheck(&root, &client)?;
        let path = if matches!(intent.action, Action::Checkout | Action::Push) {
            dest.to_str().ok_or(BAD)?.to_string()
        } else {
            String::new()
        };
        Ok(REVIEWS.lock().map_err(|_| BAD)?.issue(intent, path))
    })
    .await
}
#[tauri::command]
pub(crate) fn forge_cancel(id: String) {
    if let Ok(mut queue) = REVIEWS.lock() {
        if queue.pending.as_ref().is_some_and(|(_, t)| t.id == id) {
            queue.pending = None
        }
    }
}
#[tauri::command]
pub(crate) async fn forge_apply(app: tauri::AppHandle, id: String) -> Result<Receipt, String> {
    let root = root(&app)?;
    spawn(move || {
        let _guard = WRITE
            .try_lock()
            .map_err(|_| "Another operation is in progress.")?;
        let intent = REVIEWS.lock().map_err(|_| BAD)?.take(&id)?;
        execute(&root, intent)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Intent, Snapshot) {
        let target = Target {
            host: GITHUB.into(),
            repo: "studio/relay".into(),
            account: "studio".into(),
        };
        let branch = Branch {
            name: "fix/icons".into(),
            sha: "a".repeat(40),
        };
        let base = Branch {
            name: "main".into(),
            sha: "b".repeat(40),
        };
        let pr = Pull {
            number: 123,
            head: branch.name.clone(),
            base: base.name.clone(),
            sha: branch.sha.clone(),
            base_sha: base.sha.clone(),
            title: "Small change".into(),
            draft: false,
            state: "CLEAN".into(),
            review: "APPROVED".into(),
        };
        let s = Snapshot {
            branches: vec![branch.clone(), base.clone()],
            pulls: vec![pr.clone()],
            default_branch: "main".into(),
            owner_type: "User".into(),
            private: true,
            truncated: false,
        };
        (
            Intent {
                target,
                action: Action::Merge,
                branch,
                base: Some(base),
                pr: Some(pr),
                message: None,
                local_sha: None,
            },
            s,
        )
    }
    #[test]
    fn only_known_targets_and_branch_names() {
        let a = origin("https://github.com/Team/Foo.git").unwrap();
        assert_eq!(a, origin("git@github.com:team/foo").unwrap());
        assert_ne!(a.0, origin("git@gitee.com:team/foo").unwrap().0);
        assert!(origin("https://login@gitlab.com/team/foo").is_none());
        assert!(origin("https://bitbucket.org/team/foo?key=demo").is_none());
        assert_eq!(
            origin("ssh://git@gitlab.com/team/clients/API.git")
                .unwrap()
                .1,
            "team/clients/API"
        );
        for host in ["github.com", "gitlab.com", "gitee.com", "bitbucket.org"] {
            assert!(valid_repo(host, "team/project"));
            for bad in [
                "-org/o",
                "x/.",
                "user/o.git",
                "/x/y",
                "org/../o",
                "org/a%2Fb",
                "name@host/repo",
                "org/.git",
                "org/a?b",
            ] {
                assert!(!valid_repo(host, bad))
            }
        }
        assert!(valid_repo("gitlab.com", "org/sub/repo"));
        assert!(!valid_repo("github.com.other", "a/b"));
        for b in [
            "-f",
            "../ref",
            "a..b",
            "a@{2}",
            "HEAD",
            "a/.git",
            "a:b",
            "ref.lock",
            "feature\\name",
            "a\nb",
            "a/",
        ] {
            assert!(!valid_branch(b))
        }
        assert!(valid_branch("特性/工作台"));
        let (mut req, _) = fixture();
        req.target.host = "gitee.com".into();
        req.target.account.clear();
        assert!(req.validate().is_err());
        req.action = Action::Checkout;
        req.base = None;
        req.pr = None;
        req.validate().unwrap();
    }
    #[test]
    fn mutation_reviews_pin_tips_state_and_exact_scope() {
        let (mut req, s) = fixture();
        req.verify(&s).unwrap();
        for edit in 0..6 {
            let mut now = s.clone();
            match edit {
                0 => now.branches[0].sha = "d".repeat(40),
                1 => now.branches[1].sha = "e".repeat(40),
                2 => now.pulls[0].review = "CHANGES_REQUESTED".into(),
                3 => now.pulls[0].draft = true,
                4 => now.pulls[0].state = "DIRTY".into(),
                _ => now.pulls.clear(),
            }
            assert!(req.verify(&now).is_err())
        }
        req.action = Action::Create;
        req.pr = None;
        req.message = Some("New request".into());
        assert!(req.verify(&s).is_err());
        let mut next = s.clone();
        next.pulls.clear();
        req.verify(&next).unwrap();
        next.truncated = true;
        assert!(req.verify(&next).is_err());
        req.action = Action::Push;
        req.base = None;
        req.message = None;
        req.local_sha = Some("f".repeat(40));
        req.verify(&s).unwrap();
        req.branch = s.branches[1].clone();
        assert!(req.verify(&s).is_err());
    }
    #[test]
    fn no_stale_replayed_or_swapped_tickets() {
        let (req, _) = fixture();
        let mut r = Reviews::default();
        let t = r.issue(req.clone(), String::new());
        assert_eq!(r.take(&t.id).unwrap(), req);
        assert!(r.take(&t.id).is_err());
        let stale = r.issue(req.clone(), String::new());
        r.pending.as_mut().unwrap().0 = Instant::now() - Duration::from_secs(121);
        assert!(r.take(&stale.id).is_err());
        r.issue(req, String::new());
        assert!(r.take(&t.id).is_err())
    }
    #[test]
    fn cancelling_merge_prevents_apply_without_cancelling_a_newer_review() {
        let (req, _) = fixture();
        let issue = || REVIEWS.lock().unwrap().issue(req.clone(), String::new());
        let first = issue();
        forge_cancel(first.id.clone());
        assert!(REVIEWS.lock().unwrap().take(&first.id).is_err());
        let replacement = issue();
        forge_cancel(first.id);
        let mut reviews = REVIEWS.lock().unwrap();
        assert_eq!(reviews.take(&replacement.id).unwrap(), req);
        assert!(reviews.take(&replacement.id).is_err());
    }
    #[test]
    fn checkout_scopes_are_independent_but_repo_keys_match() {
        let (req, _) = fixture();
        let root = env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(uuid::Uuid::new_v4().to_string());
        let t = req.target;
        // Windows requires an existing local data directory with no reparse points.
        // Only the fixture creates it. A preview must leave the directory empty.
        #[cfg(windows)]
        assert!(location(&root, &t, "one").is_err());
        fs::create_dir(&root).unwrap();
        let dest = location(&root, &t, "one").unwrap();
        let other = Target {
            account: "Another".into(),
            ..t.clone()
        };
        assert_ne!(dest, location(&root, &other, "one").unwrap());
        assert_ne!(dest, location(&root, &t, "One").unwrap());
        assert_eq!(t.key(), other.key());
        fs::remove_dir(root).expect("preview must not create any checkout files")
    }
    #[test]
    fn only_an_exact_repository_receipt_can_confirm_a_task() {
        let (req, _) = fixture();
        let rows = serde_json::json!([
            {"repository":"other/relay","id":"1","state":"pending","pullRequestNumber":12},
            {"repository":"studio/relay","id":"2","state":"active","pullRequestNumber":12,"body":"private"},
            {"repository":"studio/relay","id":"bad/url","state":"active","pullRequestNumber":12}
        ]);
        let filtered = filter_activity(&rows, &req.target).unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, "2");
        let good = b"Created https://github.com/Studio/relay/pull/123\n";
        assert!(agent_reference(good, "studio/relay").is_ok());
        assert!(agent_reference(good, "studio/other").is_err());
        assert!(agent_reference(
            b"https://github.com/studio/relay/pull/1?token=fake",
            "studio/relay"
        )
        .is_err());
    }
    #[cfg(unix)]
    #[test]
    fn clipped_commands_do_not_leak_provider_output() {
        let result = run(Command::new("/bin/echo").arg("diagnostic"), None, 3, 2);
        assert!(!result.unwrap_err().contains("diagnostic"));
        let start = Instant::now();
        assert!(run(Command::new("/bin/sleep").arg("10"), None, 5, 1).is_err());
        assert!(start.elapsed().as_secs() < 4);
    }
    #[test]
    #[ignore = "Reads a single selected GitHub repository through the active GitHub CLI login"]
    fn selected_repository_read_only() {
        let selected = accounts().unwrap().into_iter().find(|a| a.active).unwrap();
        let target = Target {
            host: GITHUB.into(),
            repo: env::var("CANVAS_READ_REPOSITORY").expect("Select the repository"),
            account: selected.login,
        };
        let client = Client::for_target(&target).unwrap();
        let s = read(&client, &target).unwrap();
        let (branches, _) = git::branches(&client, &target).unwrap();
        assert!(s
            .branches
            .iter()
            .any(|b| b.name == s.default_branch && branches.contains(b)));
    }
}
