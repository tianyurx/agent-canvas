//! A profile is an opaque, provider-specific CLI home. The provider owns its
//! credentials. Canvas never inspects their contents or accepts a home path.
use super::{
    cancel, collect_observation, collect_status, provider_command, sign_in, ConnectorStatus, Login,
    Method, Provider, CANCELED, FLOWS, UNAVAILABLE,
};
#[path = "profile_review.rs"]
mod review;
use crate::codex_rpc::{routing_info_for_home, RoutingInfo};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const PROFILE: &str = "Check the selected account profile.";
const STORAGE: &str = "The account profile folder is missing or unsafe.";
const CHANGED: &str = "This profile's sign-in changed. Check Accounts & usage.";
const LIMIT: &str = "Check this profile's Codex limits and model in Accounts & usage.";
const DISALLOWED: &str = "This billing method is not approved for the requested turn.";

fn validate_id(id: &str) -> Result<(), String> {
    if id == "default"
        || (id.len() == 32
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
    {
        Ok(())
    } else {
        Err(PROFILE.into())
    }
}

fn directory(path: &Path, create: bool, private: bool) -> Result<bool, String> {
    if create {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        // Only the platform-provided root may require ancestor creation.
        if let Err(err) = builder.recursive(!private).create(path) {
            if err.kind() != ErrorKind::AlreadyExists {
                return Err(STORAGE.into());
            }
        }
    }
    let metadata = match path.symlink_metadata() {
        Ok(m) if m.is_dir() => m,
        Err(e) if !create && e.kind() == ErrorKind::NotFound => return Ok(false),
        _ => return Err(STORAGE.into()),
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: geteuid reads the current effective uid and has no arguments.
        if private && (metadata.mode() & 0o077 != 0 || metadata.uid() != unsafe { libc::geteuid() })
        {
            return Err(STORAGE.into());
        }
    }
    #[cfg(windows)]
    {
        let _ = metadata;
        if !crate::platform::trusted_directory(path) {
            return Err(STORAGE.into());
        }
    }
    Ok(true)
}

#[derive(Clone)]
pub(super) struct Scope {
    pub(super) provider: Provider,
    pub(super) id: String,
    root: PathBuf,
}

impl Scope {
    pub(super) fn current(provider: Provider) -> Self {
        Self {
            provider,
            id: "default".into(),
            root: PathBuf::new(),
        }
    }
    fn new(provider: Provider, id: String, root: PathBuf) -> Result<Self, String> {
        validate_id(&id)?;
        if id == "default" {
            return Ok(Self::current(provider));
        }
        if !root.is_absolute() {
            return Err(STORAGE.into());
        }
        Ok(Self { provider, id, root })
    }
    pub(super) fn matches(&self, provider: Provider, id: &str) -> bool {
        self.provider == provider && self.id == id
    }
    // An absent named home is signed out, never a reason to fall back to the
    // ambient CLI. Only an explicit sign-in may create profile directories.
    fn home(&self, create: bool) -> Result<Option<PathBuf>, String> {
        if self.id == "default" {
            return Ok(None);
        }
        let mut path = self.root.clone();
        if !directory(&path, create, false)? {
            return Ok(None);
        }
        for segment in ["provider-profiles", self.provider.name(), self.id.as_str()] {
            path.push(segment);
            if !directory(&path, create, true)? {
                return Ok(None);
            }
        }
        for name in [
            "auth.json",
            "config.toml",
            ".credentials.json",
            ".claude.json",
            "settings.json",
        ] {
            match path.join(name).symlink_metadata() {
                Ok(m) if m.is_file() => {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::MetadataExt;
                        if m.nlink() != 1 {
                            return Err(STORAGE.into());
                        }
                    }
                    #[cfg(windows)]
                    if !crate::platform::regular_file(&m) {
                        return Err(STORAGE.into());
                    }
                }
                Err(e) if e.kind() == ErrorKind::NotFound => (),
                _ => return Err(STORAGE.into()),
            }
        }
        Ok(Some(path))
    }
    fn bind(&self, cmd: &mut Command) -> Result<(), String> {
        if self.id != "default" {
            let path = self.home(false)?.ok_or(STORAGE)?;
            cmd.env(
                match self.provider {
                    Provider::Codex => "CODEX_HOME",
                    Provider::Claude => "CLAUDE_CONFIG_DIR",
                },
                path,
            );
        }
        Ok(())
    }
    pub(super) fn command(&self) -> Result<Command, String> {
        let mut cmd = provider_command(self.provider.name())?;
        self.bind(&mut cmd)?;
        Ok(cmd)
    }
    pub(super) fn reserve(&self) -> Result<Reservation, String> {
        let mut flows = FLOWS.lock().map_err(|_| UNAVAILABLE)?;
        if flows.closing
            || flows
                .active
                .as_ref()
                .is_some_and(|(provider, id, _)| self.matches(*provider, id))
        {
            return Err("A sign-in is in progress. Check the account after it finishes.".into());
        }
        flows.readers.push((self.provider, self.id.clone()));
        Ok(Reservation(self.clone()))
    }
    fn inspect(&self, stop: &AtomicBool) -> Result<Report, String> {
        if crate::ui_smoke() {
            return Ok(Report::new(ConnectorStatus::UNKNOWN));
        }
        if self.id != "default" && self.home(false)?.is_none() {
            return Ok(Report::new(ConnectorStatus::SIGNED_OUT));
        }
        let observed = collect_observation(self, stop)
            .unwrap_or_else(|| super::Observation::unbound(ConnectorStatus::UNKNOWN));
        let status = observed.status;
        if stop.load(Ordering::Acquire) {
            return Err(CANCELED.into());
        }
        let mut report = Report::new(status);
        report.identity = observed.identity;
        report.signals = observed.signals;
        if self.provider == Provider::Codex && status == ConnectorStatus::signed_in(Method::Account)
        {
            let mut cmd = self.command()?;
            let home = self.home(false)?;
            if self.id != "default" && home.is_none() {
                return Err(STORAGE.into());
            }
            report.info = routing_info_for_home(cmd.arg("app-server"), home)
                .ok()
                .filter(|info| info.chatgpt);
            report.identity = report.info.as_ref().and_then(|info| info.identity.clone());
            report.signals = report.info.as_ref().and_then(|info| info.signals);
        }
        if stop.load(Ordering::Acquire) {
            return Err(CANCELED.into());
        }
        Ok(report)
    }
    // Only a profile review can obtain a restart comparison. Dispatch,
    // external status probes and automatic default discovery stay read-only.
    fn review(&self, stop: &AtomicBool) -> Result<Report, String> {
        let mut report = self.inspect(stop)?;
        report.auto_binding = self.binding(&report);
        Ok(report)
    }
}

pub(crate) struct Reservation(Scope);
impl Reservation {
    pub(crate) fn bind(&self, cmd: &mut Command) -> Result<(), String> {
        self.0.bind(cmd)
    }
}
impl Drop for Reservation {
    fn drop(&mut self) {
        if let Ok(mut flows) = FLOWS.lock() {
            if let Some(index) = flows
                .readers
                .iter()
                .position(|(provider, id)| self.0.matches(*provider, id))
            {
                flows.readers.swap_remove(index);
            }
        }
    }
}

#[derive(Serialize)]
pub(crate) struct Report {
    #[serde(flatten)]
    status: ConnectorStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    identity: Option<String>,
    #[serde(skip)]
    signals: Option<super::identity::Signals>,
    #[serde(rename = "autoBinding", skip_serializing_if = "Option::is_none")]
    auto_binding: Option<String>,
    info: Option<RoutingInfo>,
}
impl Report {
    fn new(status: ConnectorStatus) -> Self {
        Self {
            status,
            info: None,
            identity: None,
            signals: None,
            auto_binding: None,
        }
    }
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Account {
    identity: Option<String>,
    profile: String,
    method: Method,
    budget_cents: Option<u32>,
    #[serde(default)]
    api_consent: bool,
}
impl Account {
    // Legacy default-CLI requests, including Canvas assistant, carry no paid
    // approval. They must never inherit a newly configured API key.
    pub(crate) fn verify_default(
        harness: &str,
        model: &str,
        effort: &str,
        stop: &AtomicBool,
    ) -> Result<(Reservation, Self), String> {
        let provider = Provider::parse(harness)?;
        let scope = Scope::current(provider);
        let guard = scope.reserve()?;
        let report = scope.inspect(stop)?;
        let mut account = Self::unpaid_default(harness, report.status)?;
        account.identity = report.identity.clone();
        account.compare(provider, model, effort, &report)?;
        if provider == Provider::Codex && collect_status(&scope, stop) != Some(report.status) {
            return Err(CHANGED.into());
        }
        Ok((guard, account))
    }
    fn unpaid_default(harness: &str, status: ConnectorStatus) -> Result<Self, String> {
        if status.method == Method::ApiKey {
            return Err("Auto excludes API billing. In New agent, select a supported profile and review the spending stop.".into());
        }
        let account = Self {
            profile: "default".into(),
            identity: None,
            method: status.method,
            api_consent: false,
            budget_cents: None,
        };
        account.validate(harness).map_err(|_| CHANGED.to_string())?;
        Ok(account)
    }

    pub(crate) fn validate(&self, harness: &str) -> Result<(), String> {
        validate_id(&self.profile)?;
        if self.identity.as_ref().is_some_and(|id| {
            self.method == Method::ApiKey
                || id.len() != 64
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }) {
            return Err(CHANGED.into());
        }
        let provider = Provider::parse(harness)?;
        if self
            .budget_cents
            .is_some_and(|amount| provider != Provider::Claude || !(1..=100_000).contains(&amount))
        {
            return Err(DISALLOWED.into());
        }
        match (provider, self.method) {
            (Provider::Claude, Method::ApiKey)
                if self.api_consent && self.budget_cents.is_some() =>
            {
                Ok(())
            }
            (_, Method::Account) | (Provider::Claude, Method::Subscription)
                if !self.api_consent =>
            {
                Ok(())
            }
            _ => Err(DISALLOWED.into()),
        }
    }
    pub(crate) fn set_claude_budget(&self, cmd: &mut Command) {
        if let Some(cents) = self.budget_cents {
            cmd.arg("--max-budget-usd")
                .arg(format!("{}.{:02}", cents / 100, cents % 100));
        }
    }
    fn compare(
        &self,
        provider: Provider,
        model: &str,
        effort: &str,
        report: &Report,
    ) -> Result<(), String> {
        if report.status != ConnectorStatus::signed_in(self.method)
            || self.identity != report.identity
        {
            return Err(CHANGED.into());
        }
        if provider == Provider::Codex {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| LIMIT)?
                .as_secs();
            if !report
                .info
                .as_ref()
                .is_some_and(|info| info.supports_turn(model, effort, now))
            {
                return Err(LIMIT.into());
            }
        }
        Ok(())
    }
    pub(crate) fn verify(
        &self,
        root: &Path,
        harness: &str,
        model: &str,
        effort: &str,
        stop: &AtomicBool,
    ) -> Result<Reservation, String> {
        self.validate(harness)?;
        let scope = Scope::new(
            Provider::parse(harness)?,
            self.profile.clone(),
            root.to_owned(),
        )?;
        let guard = scope.reserve()?;
        let report = scope.inspect(stop)?;
        self.compare(scope.provider, model, effort, &report)?;
        // A catalog query may take seconds. Recheck billing after it returns.
        if scope.provider == Provider::Codex && collect_status(&scope, stop) != Some(report.status)
        {
            return Err(CHANGED.into());
        }
        Ok(guard)
    }
}

fn from_app(app: &tauri::AppHandle, harness: &str, profile: String) -> Result<Scope, String> {
    Scope::new(
        Provider::parse(harness)?,
        profile,
        app.path().app_local_data_dir().map_err(|_| STORAGE)?,
    )
}

#[tauri::command]
pub(crate) async fn account_check(
    app: tauri::AppHandle,
    harness: String,
    profile: String,
) -> Result<Report, String> {
    let scope = from_app(&app, &harness, profile)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = scope.reserve()?;
        scope.review(&AtomicBool::new(false))
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub(crate) async fn account_login(
    app: tauri::AppHandle,
    harness: String,
    profile: String,
) -> Result<Report, String> {
    let scope = from_app(&app, &harness, profile)?;
    if scope.id == "default" || crate::ui_smoke() {
        return Err(PROFILE.into());
    }
    let login = Login::scoped(scope)?;
    tauri::async_runtime::spawn_blocking(move || {
        login.scope.home(true)?;
        sign_in(&login)?;
        login.scope.review(&login.stop)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub(crate) fn account_cancel(harness: String, profile: String) -> Result<(), String> {
    validate_id(&profile)?;
    if profile == "default" {
        return Err(PROFILE.into());
    }
    cancel(Provider::parse(&harness)?, &profile)
}

#[cfg(test)]
mod tests {
    #[test]
    fn default_turns_cannot_inherit_api_billing() {
        for provider in ["codex", "claude"] {
            for status in [
                ConnectorStatus::SIGNED_OUT,
                ConnectorStatus::UNKNOWN,
                ConnectorStatus::signed_in(Method::ApiKey),
                ConnectorStatus::signed_in(Method::Unknown),
            ] {
                assert!(Account::unpaid_default(provider, status).is_err());
            }
            assert!(
                Account::unpaid_default(provider, ConnectorStatus::signed_in(Method::Account))
                    .is_ok()
            );
        }
    }
    use super::*;
    use serde_json::json;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let tmp = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("canvas-profiles-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&tmp).unwrap();
            Self(tmp)
        }
        fn scope(&self, provider: Provider, ch: &str) -> Scope {
            Scope::new(provider, ch.repeat(32), self.0.clone()).unwrap()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn profile_checks_cannot_create_folders_or_accept_caller_paths() {
        for id in [
            "",
            "..",
            "personal",
            "DEFAULT",
            "abcd",
            &"0".repeat(33),
            &"F".repeat(32),
            &"g".repeat(32),
        ] {
            assert!(validate_id(id).is_err())
        }
        let dir = Temp::new();
        let scope = dir.scope(Provider::Codex, "a");
        let stop = AtomicBool::new(false);
        let report = scope.inspect(&stop).unwrap();
        assert_eq!(
            serde_json::to_value(report).unwrap(),
            json!({"state":"signed-out","method":"unknown","info":null})
        );
        assert!(!dir.0.join("provider-profiles").exists());
        let mut cmd = Command::new("fake");
        cmd.env("CODEX_HOME", "prior");
        assert!(scope.bind(&mut cmd).is_err());
        Scope::current(Provider::Codex).bind(&mut cmd).unwrap();
        assert_eq!(cmd.get_envs().next().unwrap().1.unwrap(), "prior");
    }

    #[test]
    fn scoped_homes_do_not_share_provider_state_or_mutate_the_ambient_home() {
        let dir = Temp::new();
        let mut homes = std::collections::HashSet::new();
        for (provider, key) in [
            (Provider::Codex, "CODEX_HOME"),
            (Provider::Claude, "CLAUDE_CONFIG_DIR"),
        ] {
            for name in ["a", "b"] {
                let scope = dir.scope(provider, name);
                let path = scope.home(true).unwrap().unwrap();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    assert_eq!(path.metadata().unwrap().mode() & 0o077, 0);
                }
                let mut cmd = Command::new("fake");
                cmd.env_clear().env(key, "ambient");
                scope.bind(&mut cmd).unwrap();
                assert_eq!(
                    cmd.get_envs().collect::<Vec<_>>(),
                    vec![(std::ffi::OsStr::new(key), Some(path.as_os_str()))]
                );
                assert!(homes.insert(path));
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn linked_and_exposed_profiles_are_rejected_without_following_them() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = Temp::new();
        let a = dir.scope(Provider::Codex, "a");
        let b = dir.scope(Provider::Codex, "b");
        let path = a.home(true).unwrap().unwrap();
        let link = path.parent().unwrap().join(&b.id);
        symlink(&path, &link).unwrap();
        assert!(b.home(false).is_err());
        assert!(b.home(true).is_err());
        let key = path.join("auth.json");
        symlink(dir.0.join("missing"), &key).unwrap();
        assert!(a.home(false).is_err());
        fs::remove_file(key).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(a.home(true).is_err());
    }

    #[test]
    fn same_method_identity_recheck_rejects_a_switch_gain_loss_or_malformed_pin() {
        let parse = |org: &str| {
            let bytes = serde_json::to_vec(&json!({"loggedIn":true,"authMethod":"claude.ai",
                "email":"synthetic@example.invalid","orgId":org,"subscriptionType":"max"}))
            .unwrap();
            let o = super::super::Observation::from_output(Provider::Claude, Some(0), &bytes);
            let mut report = Report::new(o.status);
            report.identity = o.identity;
            report
        };
        let report = parse("studio");
        let encoded = serde_json::to_string(&report).unwrap();
        assert!(
            !encoded.contains("synthetic")
                && !encoded.contains("studio")
                && !encoded.contains("email")
        );
        let mut pin: Account = serde_json::from_value(
            json!({"profile":"default","method":"subscription","identity":report.identity}),
        )
        .unwrap();
        assert!(pin.validate("claude").is_ok());
        let check = |p: &Account, r: &Report| p.compare(Provider::Claude, "", "", r);
        assert!(check(&pin, &parse("studio")).is_ok());
        assert!(check(&pin, &parse("another")).is_err());
        assert!(check(&pin, &Report::new(report.status)).is_err());
        pin.identity = None;
        assert!(check(&pin, &report).is_err());
        for bad in [
            "A".repeat(64),
            "1".repeat(63),
            "1".repeat(65),
            "@".repeat(64),
        ] {
            pin.identity = Some(bad);
            assert!(pin.validate("claude").is_err());
        }
    }

    #[test]
    fn drift_or_missing_coder_catalog_is_not_a_verified_account() {
        let account: Account =
            serde_json::from_value(json!({"profile":"default","method":"account"})).unwrap();
        for status in [
            ConnectorStatus::SIGNED_OUT,
            ConnectorStatus::UNKNOWN,
            ConnectorStatus::signed_in(Method::ApiKey),
        ] {
            assert!(account
                .compare(Provider::Claude, "", "", &Report::new(status))
                .is_err());
        }
        let report = Report::new(ConnectorStatus::signed_in(Method::Account));
        assert!(account.compare(Provider::Codex, "", "", &report).is_err());
        assert!(account.compare(Provider::Claude, "", "", &report).is_ok());
    }
}
