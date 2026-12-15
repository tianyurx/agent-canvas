//! macOS only. The renderer selects a tool and confirms its displayed version.
//! It cannot supply an executable, download URL, arguments or destination.
use super::{executable, find, isolate_child, Worker};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    env, fs, io,
    os::unix::fs::{symlink, DirBuilderExt, PermissionsExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

static INSTALL: Mutex<()> = Mutex::new(());
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Tool {
    Codex,
    Claude,
}

impl Tool {
    fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
    fn publisher(self) -> (&'static str, &'static str) {
        match self {
            Self::Codex => ("2DC432GLL2", "codex"),
            Self::Claude => ("Q6L2SF6YDW", "com.anthropic.claude-code"),
        }
    }
    fn release(self, requested: &str, arch: &str) -> Result<(String, String)> {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/cliReleases.json"))
                .map_err(|_| "unsupported")?;
        let entry = &catalog[self.name()];
        let version = entry["version"].as_str().ok_or("unsupported")?;
        if requested != version {
            return Err("version");
        }
        let (key, codex, claude) = match arch {
            "aarch64" => ("arm64", "aarch64", "arm64"),
            "x86_64" => ("x64", "x86_64", "x64"),
            _ => return Err("unsupported"),
        };
        let url = match self {
            Self::Codex => format!("https://github.com/openai/codex/releases/download/rust-v{version}/codex-package-{codex}-apple-darwin.tar.gz"),
            Self::Claude => format!("https://downloads.claude.ai/claude-code-releases/{version}/darwin-{claude}/claude"),
        };
        Ok((url, entry[key].as_str().ok_or("unsupported")?.to_owned()))
    }
}

fn run(dir: &Path, program: &str, args: &[&str], seconds: u64) -> bool {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(dir)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    isolate_child(&mut cmd);
    let Ok(child) = cmd.spawn() else { return false };
    let mut worker = Worker(child);
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(seconds) {
        match worker.0.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(_) => return false,
        }
    }
    false
}

fn directory(parent: &Path, name: &str) -> Result<PathBuf> {
    let path = parent.join(name);
    match fs::DirBuilder::new().mode(0o700).create(&path) {
        Ok(()) => {}
        Err(e)
            if e.kind() == io::ErrorKind::AlreadyExists
                && fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) => {}
        Err(_) => return Err("folder"),
    }
    Ok(path)
}

struct Stage(PathBuf);
impl Drop for Stage {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

// Keep the full Codex package together, including its sibling executables.
// Publish a single non-replacing symlink only after both integrity checks.
fn install(
    home: &Path,
    tool: Tool,
    version: &str,
    detected: impl Fn() -> bool,
    download: impl FnOnce(&Path, &str) -> bool,
) -> Result<()> {
    let (url, expected) = tool.release(version, env::consts::ARCH)?;
    if !home.is_absolute() || !home.is_dir() {
        return Err("folder");
    }
    if detected() {
        return Err("exists");
    }
    let local = directory(home, ".local")?;
    let dest = directory(&local, "bin")?.join(tool.name());
    if dest.symlink_metadata().is_ok() {
        return Err("exists");
    }
    let parent = directory(&directory(&local, "share")?, "agent-canvas-cli")?;
    let root = parent.join(format!(
        "{}-{}-{}",
        tool.name(),
        version,
        uuid::Uuid::new_v4()
    ));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&root)
        .map_err(|_| "folder")?;
    let mut stage = Stage(root.clone());
    if !download(&root, &url) {
        return Err("download");
    }
    let payload = root.join("package");
    let mut digest = Sha256::new();
    {
        let mut file = fs::File::open(&payload).map_err(|_| "download")?;
        use std::io::Read;
        let mut buffer = vec![0; 128 * 1024];
        loop {
            let n = file.read(&mut buffer).map_err(|_| "download")?;
            if n == 0 {
                break;
            }
            digest.update(&buffer[..n]);
        }
    }
    if digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != expected
    {
        return Err("checksum");
    }
    let entry = match tool {
        Tool::Codex => {
            if !run(
                &root,
                "/usr/bin/tar",
                &["-xzf", "package", "--no-same-owner"],
                120,
            ) {
                return Err("extract");
            }
            fs::remove_file(payload).map_err(|_| "folder")?;
            "bin/codex"
        }
        Tool::Claude => {
            fs::rename(payload, root.join("claude")).map_err(|_| "folder")?;
            "claude"
        }
    };
    let binary = root.join(entry);
    if !fs::symlink_metadata(&binary).is_ok_and(|m| m.is_file()) {
        return Err("extract");
    }
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o755)).map_err(|_| "folder")?;
    let (team, id) = tool.publisher();
    let requirement = format!(
        r#"-R=anchor apple generic and certificate leaf[subject.OU] = "{team}" and identifier "{id}""#
    );
    if !run(
        &root,
        "/usr/bin/codesign",
        &["--verify", "--strict", &requirement, entry],
        60,
    ) {
        return Err("signature");
    }
    if !executable(&binary) {
        return Err("folder");
    }
    if detected() {
        return Err("exists");
    }
    symlink(&binary, &dest).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            "exists"
        } else {
            "folder"
        }
    })?;
    stage.0.clear();
    Ok(())
}

fn fetch(root: &Path, url: &str) -> bool {
    run(
        root,
        "/usr/bin/curl",
        &[
            "-qfsSL",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--max-redirs",
            "5",
            "--max-filesize",
            "600000000",
            "--connect-timeout",
            "15",
            "--max-time",
            "300",
            "--output",
            "package",
            url,
        ],
        315,
    )
}

#[tauri::command]
pub(crate) async fn runtime_install_cli(
    tool: Tool,
    version: String,
    confirmed: bool,
) -> Result<()> {
    if !confirmed {
        return Err("consent");
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = INSTALL.try_lock().map_err(|_| "busy")?;
        let home = env::var_os("HOME").ok_or("folder")?;
        install(
            Path::new(&home),
            tool,
            &version,
            || find(tool.name()).is_some(),
            fetch,
        )
    })
    .await
    .map_err(|_| "unverified")?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Stage {
        let p = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&p).unwrap();
        Stage(p)
    }
    fn version(tool: Tool) -> String {
        serde_json::from_str::<serde_json::Value>(include_str!("../../../src/cliReleases.json"))
            .unwrap()[tool.name()]["version"]
            .as_str()
            .unwrap()
            .to_owned()
    }
    #[test]
    fn fixed_sources_and_explicit_consent() {
        assert!(serde_json::from_str::<Tool>(r#""other""#).is_err());
        for tool in [Tool::Codex, Tool::Claude] {
            let v = version(tool);
            for arch in ["aarch64", "x86_64"] {
                let (url, sha) = tool.release(&v, arch).unwrap();
                assert!(url.starts_with("https://"));
                assert!(sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit()));
            }
            assert_eq!(tool.release("0.0.0", "aarch64"), Err("version"));
            assert_eq!(
                tauri::async_runtime::block_on(runtime_install_cli(tool, v, false)),
                Err("consent")
            );
        }
    }
    #[test]
    fn existing_cli_and_unsafe_folders_never_download() {
        let root = fixture();
        let home = &root.0;
        let tool = Tool::Codex;
        let check = |found| {
            install(
                home,
                tool,
                &version(tool),
                || found,
                |_, _| panic!("unexpected fetch"),
            )
        };
        assert_eq!(check(true), Err("exists"));
        symlink(home, home.join(".local")).unwrap();
        assert_eq!(check(false), Err("folder"));
        fs::remove_file(home.join(".local")).unwrap();
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        symlink("missing", home.join(".local/bin/codex")).unwrap();
        assert_eq!(check(false), Err("exists"));
    }
    #[test]
    fn failed_or_corrupt_download_leaves_no_command() {
        let root = fixture();
        let home = &root.0;
        for tool in [Tool::Codex, Tool::Claude] {
            let call = |ok| {
                install(
                    home,
                    tool,
                    &version(tool),
                    || false,
                    |dir, _| {
                        fs::write(dir.join("package"), b"fixture").unwrap();
                        ok
                    },
                )
            };
            assert_eq!(call(false), Err("download"));
            assert_eq!(call(true), Err("checksum"));
            assert!(!home.join(".local/bin").join(tool.name()).exists());
            assert_eq!(
                home.join(".local/share/agent-canvas-cli")
                    .read_dir()
                    .unwrap()
                    .count(),
                0
            );
        }
    }

    #[test]
    #[ignore = "explicit local test with previously downloaded official packages"]
    fn local_package_trial() {
        let files = PathBuf::from(env::var_os("CANVAS_TEST_CLI_PACKAGES").unwrap());
        let root = fixture();
        let home = &root.0;
        for tool in [Tool::Codex, Tool::Claude] {
            let v = version(tool);
            let name = if tool == Tool::Claude {
                "claude-code"
            } else {
                "codex"
            };
            install(
                home,
                tool,
                &v,
                || false,
                |dir, _| fs::copy(files.join(name), dir.join("package")).is_ok(),
            )
            .unwrap();
            let cmd = home.join(".local/bin").join(tool.name());
            let out = Command::new(&cmd)
                .env_clear()
                .env("HOME", home)
                .env("PATH", "/usr/bin:/bin")
                .current_dir(home)
                .arg("--version")
                .output()
                .unwrap();
            assert!(out.status.success() && String::from_utf8_lossy(&out.stdout).contains(&v));
            assert_eq!(
                install(home, tool, &v, || false, |_, _| panic!()),
                Err("exists")
            );
            println!("Verified {} {v} in a temporary home", tool.name());
        }
    }
}
