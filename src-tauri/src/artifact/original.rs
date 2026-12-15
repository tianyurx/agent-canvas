//! Original sessions are addressed by Canvas index keys, never renderer-supplied URLs or paths.
use crate::{
    detail::open_log,
    discovery::{matches_rollout, uuid},
    schedules,
};
use std::{
    fs,
    path::{Path, PathBuf},
};

const STALE: &str = "The original session is unavailable. Refresh Canvas and check the session.";
const UNMAPPED: &str =
    "No unique active Claude Desktop chat found. Check the original log or try the parent session.";
const FAILED: &str = "Could not open the original app. Check its installation or locate the log from the session menu.";

#[derive(Debug, PartialEq)]
enum Target {
    Codex(String),
    Claude(String),
    #[cfg(target_os = "macos")]
    App(&'static str),
    Log(PathBuf),
}

// Claude Desktop uses a local_<uuid> separate from the CLI session UUID. Only
// inspect the two profile levels on explicit request. An incomplete scan can't
// establish uniqueness. Ignore cwd, commands and URLs in the metadata.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeSession {
    session_id: String,
    cli_session_id: Option<String>,
    is_archived: bool,
}

fn claude_root(home: &Path) -> PathBuf {
    home.join(if cfg!(windows) {
        "AppData/Roaming/Claude"
    } else if cfg!(target_os = "macos") {
        "Library/Application Support/Claude"
    } else {
        ".config/Claude"
    })
    .join("claude-code-sessions")
}

fn claude_session(home: &Path, sid: &str) -> Option<String> {
    let mut pending = vec![(claude_root(home), 0)];
    let mut remaining = 8192usize;
    let mut bytes = 128 * 1024 * 1024;
    let mut found = None;
    while let Some((dir, depth)) = pending.pop() {
        schedules::directory(&dir).ok()?;
        for item in fs::read_dir(dir).ok()? {
            remaining = remaining.checked_sub(1)?;
            let item = item.ok()?;
            let path = item.path();
            if depth < 2 {
                if item.file_type().ok()?.is_dir() {
                    pending.push((path, depth + 1));
                }
                continue;
            }
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let Some(stem) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| s.strip_prefix("local_").is_some_and(uuid))
            else {
                continue;
            };
            let raw = schedules::read(&path, 4 * 1024 * 1024, &mut bytes).ok()?;
            let row: ClaudeSession = serde_json::from_str(&raw).ok()?;
            if !row.is_archived && row.cli_session_id.as_deref() == Some(sid) {
                if row.session_id != stem || found.is_some() {
                    return None;
                }
                found = Some(row.session_id);
            }
        }
    }
    found
}

fn resolve(home: &Path, id: &str, path: PathBuf, reveal: bool) -> Result<Target, &'static str> {
    if !crate::text_io::allowed_parent(&path) || !path.symlink_metadata().is_ok_and(|m| m.is_file())
    {
        return Err(STALE);
    }
    if reveal {
        return Ok(Target::Log(path));
    }
    if let Some(sid) = id
        .strip_prefix("l:codex:")
        .or_else(|| id.strip_prefix("cx:"))
    {
        if uuid(sid) && matches_rollout(&open_log(&path).map_err(|_| STALE)?, sid) {
            return Ok(Target::Codex(format!("codex://threads/{sid}")));
        }
    } else if let Some(sid) = id.strip_prefix("l:claude:") {
        if uuid(sid) && path.file_name() == Some(std::ffi::OsStr::new(&format!("{sid}.jsonl"))) {
            let local = claude_session(home, sid).ok_or(UNMAPPED)?;
            return Ok(Target::Claude(format!(
                "claude://claude.ai/epitaxy/{local}"
            )));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if crate::antigravity::validate(home, id, &path) {
            if id.starts_with("l:antigravity:app:") {
                return Ok(Target::App("com.google.antigravity"));
            }
            if id.starts_with("l:antigravity:ide:") {
                return Ok(Target::App("com.google.antigravity-ide"));
            }
        }
        if id.starts_with("l:vscode:") {
            return Ok(Target::App("com.microsoft.VSCode"));
        }
    }
    Err(STALE)
}

#[cfg(target_os = "macos")]
fn launch(target: Target) -> Result<(), String> {
    let mut cmd = std::process::Command::new("/usr/bin/open");
    match target {
        Target::Codex(url) => cmd.args(["-b", "com.openai.codex", "-u", &url]),
        Target::Claude(url) => cmd.args(["-b", "com.anthropic.claudefordesktop", "-u", &url]),
        Target::App(bundle) => cmd.args(["-b", bundle]),
        Target::Log(path) => cmd.arg("-R").arg(path),
    };
    if cmd.output().is_ok_and(|out| out.status.success()) {
        Ok(())
    } else {
        Err(FAILED.into())
    }
}

#[cfg(not(target_os = "macos"))]
fn launch(target: Target) -> Result<(), String> {
    let destination = match target {
        Target::Codex(url) | Target::Claude(url) => {
            super::Destination::Web(tauri::Url::parse(&url).map_err(|_| FAILED)?)
        }
        Target::Log(path) => super::Destination::Document(path.parent().ok_or(STALE)?.to_owned()),
    };
    super::launch(destination).map_err(|_| FAILED.into())
}

#[tauri::command]
pub(crate) async fn open_original(
    state: tauri::State<'_, crate::Shared>,
    id: String,
    reveal: bool,
) -> Result<(), String> {
    let (home, path, id) = crate::blocking(&state, move |engine| {
        let path = engine.files.get(&id).ok_or(STALE)?.clone();
        Ok((engine.home.clone(), path, id))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || launch(resolve(&home, &id, path, reveal)?))
        .await
        .map_err(|_| FAILED.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "11111111-1111-4111-8111-aaaaaaaaaaaa";
    const B: &str = "22222222-2222-4222-8222-aaaaaaaaaaaa";
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("original-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn file(&self, path: PathBuf, contents: &str) -> PathBuf {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, contents).unwrap();
            path
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn codex_uses_full_verified_thread_including_children() {
        let t = Temp::new();
        for sid in [A, B] {
            let path = t.file(
                t.0.join("rollout.jsonl"),
                &serde_json::json!({"type":"session_meta","payload":{"id":sid}}).to_string(),
            );
            for prefix in ["l:codex:", "cx:"] {
                assert_eq!(
                    resolve(&t.0, &format!("{prefix}{sid}"), path.clone(), false),
                    Ok(Target::Codex(format!("codex://threads/{sid}")))
                );
            }
            let stale = if sid == A { B } else { A };
            for key in [
                format!("l:codex:{stale}"),
                format!("l:codex:{sid}?prompt=bad"),
                format!("l:claude:{sid}"),
                "file:///tmp/x".into(),
            ] {
                assert_eq!(resolve(&t.0, &key, path.clone(), false), Err(STALE));
            }
        }
    }

    #[test]
    fn claude_requires_one_active_desktop_mapping_for_the_exact_cli_log() {
        let t = Temp::new();
        let path = t.file(t.0.join(format!("{A}.jsonl")), "");
        let target = || resolve(&t.0, &format!("l:claude:{A}"), path.clone(), false);
        assert_eq!(target(), Err(UNMAPPED));
        let write = |profile: &str, file: &str, id: &str, archived: bool| {
            t.file(claude_root(&t.0).join(profile).join(format!("org/local_{file}.json")),
                &serde_json::json!({"sessionId":format!("local_{id}"),"cliSessionId":A,"isArchived":archived,"url":"untrusted"}).to_string())
        };
        write("account", B, B, true);
        assert_eq!(target(), Err(UNMAPPED));
        write("account", B, A, false);
        assert_eq!(target(), Err(UNMAPPED));
        write("account", B, B, false);
        assert_eq!(
            target(),
            Ok(Target::Claude(format!(
                "claude://claude.ai/epitaxy/local_{B}"
            )))
        );
        write("other", A, A, false);
        assert_eq!(target(), Err(UNMAPPED));
        assert_eq!(
            resolve(&t.0, &format!("l:claude:{B}"), path, false),
            Err(STALE)
        );
    }

    #[test]
    fn reveal_only_regular_logs() {
        let t = Temp::new();
        let path = t.file(t.0.join("chat.jsonl"), "");
        assert_eq!(
            resolve(&t.0, "child", path.clone(), true),
            Ok(Target::Log(path.clone()))
        );
        assert_eq!(resolve(&t.0, "child", t.0.clone(), true), Err(STALE));
        #[cfg(unix)]
        {
            let link = t.0.join("link");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert_eq!(resolve(&t.0, "child", link, true), Err(STALE));
        }
        fs::remove_file(&path).unwrap();
        assert_eq!(resolve(&t.0, "child", path, true), Err(STALE));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn antigravity_opens_only_the_indexed_app_variant() {
        let t = Temp::new();
        for (key, folder, bundle) in [
            ("app", "antigravity", "com.google.antigravity"),
            ("ide", "antigravity-ide", "com.google.antigravity-ide"),
        ] {
            let path = t.file(
                t.0.join(format!(
                    ".gemini/{folder}/brain/{A}/.system_generated/logs/transcript.jsonl"
                )),
                "",
            );
            assert_eq!(
                resolve(
                    &t.0,
                    &format!("l:antigravity:{key}:{A}"),
                    path.clone(),
                    false
                ),
                Ok(Target::App(bundle))
            );
            assert_eq!(
                resolve(&t.0, &format!("l:antigravity:{key}:{B}"), path, false),
                Err(STALE)
            );
        }
    }
}
