//! Review one named Codex switch. Neither unredacted config nor parser
//! diagnostics can cross IPC. Undo uses the revision of the saved bytes.
use crate::discovery::Engine;

#[cfg(target_os = "macos")]
pub(crate) use mac::{apply, review, versions};

#[cfg(not(target_os = "macos"))]
pub(crate) fn review(_: &Engine, _: &str, _: &str, _: bool) -> Result<String, String> {
    Err("Open Codex to change this setting on this platform.".into())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn apply(_: &Engine, _: &str, _: &str, _: bool, _: &str) -> Result<String, String> {
    Err("Open Codex to change this setting on this platform.".into())
}

#[cfg(target_os = "macos")]
mod mac {
    use super::Engine;
    use crate::{
        agent_files::digest,
        extensions::{identifier, plugin_id},
        text_io::{self, Document},
    };
    use std::{
        fs,
        os::unix::fs::MetadataExt,
        path::{Path, PathBuf},
    };

    const UNSUPPORTED: &str =
        "Only existing explicit Codex switches are supported. Use Codex for this setting.";
    const FILE: &str =
        "Cannot verify this Codex configuration or its permissions. Open Codex to manage it.";
    const STALE: &str = "This setting changed. Refresh and review it again.";
    const FAILED: &str = "Could not verify the change. Refresh and check Codex before retrying.";

    struct Switch {
        path: PathBuf,
        before: Document,
        after: Document,
        token: String,
    }

    fn read(path: &Path) -> Result<Document, String> {
        let folder = path.parent().ok_or(FILE)?;
        if !text_io::allowed_parent(path) {
            return Err(FILE.into());
        }
        let dir = fs::symlink_metadata(folder).map_err(|_| FILE)?;
        let file = fs::symlink_metadata(path).map_err(|_| FILE)?;
        // SAFETY: geteuid takes no arguments and only reads process metadata.
        let uid = unsafe { libc::geteuid() };
        if !dir.is_dir()
            || dir.uid() != uid
            || dir.mode() & 0o022 != 0
            || !file.is_file()
            || file.uid() != uid
            || file.mode() & 0o7733 != 0o600
        {
            return Err(FILE.into());
        }
        let document = text_io::read(path).map_err(|_| FILE)?;
        if !document.exists {
            return Err(FILE.into());
        }
        Ok(document)
    }

    fn token(path: &Path, text: &str, kind: &str, name: &str, enabled: bool) -> String {
        let root = digest(path.as_os_str().as_encoded_bytes());
        let bytes = digest(text.as_bytes());
        digest(format!("codex-switch-v1\0{root}\0{kind}\0{name}\0{enabled}\0{bytes}").as_bytes())
    }

    fn prepare(engine: &Engine, kind: &str, name: &str, enabled: bool) -> Result<Switch, String> {
        let group = match kind {
            "plugin" if name.contains('@') && plugin_id(name) => "plugins",
            "mcp" if name != "_default" && identifier(name) => "mcp_servers",
            _ => return Err(UNSUPPORTED.into()),
        };
        let path = engine
            .codex_home
            .clone()
            .unwrap_or_else(|| engine.home.join(".codex"))
            .join("config.toml");
        let before = read(&path)?;
        // Use the parsed boolean span, never reserialize credentials, comments,
        // whitespace, line endings or the rest of the document.
        let doc = toml_edit::Document::parse(before.text.as_str()).map_err(|_| UNSUPPORTED)?;
        let entry = doc
            .as_table()
            .get(group)
            .and_then(|g| g.as_table())
            .and_then(|g| g.get(name))
            .and_then(|e| e.as_table())
            .filter(|e| !e.is_implicit() && !e.is_dotted() && !e.contains_key("disabled"))
            .ok_or(UNSUPPORTED)?;
        let setting = entry.get("enabled").ok_or(UNSUPPORTED)?;
        let current = setting.as_bool().ok_or(UNSUPPORTED)?;
        let span = setting.span().ok_or(UNSUPPORTED)?;
        if current == enabled {
            return Err(STALE.into());
        }
        if before.text.get(span.clone()) != Some(if current { "true" } else { "false" }) {
            return Err(UNSUPPORTED.into());
        }
        let mut text = before.text.clone();
        text.replace_range(span, if enabled { "true" } else { "false" });
        text_io::validate(&text).map_err(|_| FILE)?;
        let checked = toml::from_str::<serde_json::Value>(&text).map_err(|_| UNSUPPORTED)?;
        if checked[group][name]["enabled"].as_bool() != Some(enabled) {
            return Err(UNSUPPORTED.into());
        }
        let token = token(&path, &before.text, kind, name, enabled);
        Ok(Switch {
            path,
            before,
            after: Document { text, exists: true },
            token,
        })
    }

    pub(crate) fn review(
        engine: &Engine,
        kind: &str,
        name: &str,
        enabled: bool,
    ) -> Result<String, String> {
        Ok(prepare(engine, kind, name, enabled)?.token)
    }

    fn field(
        engine: &Engine,
        path: &Path,
        kind: &str,
        name: &str,
    ) -> Result<crate::setting_history::Field, String> {
        let key = match kind {
            "plugin" => "plugin",
            "mcp" => "mcp",
            _ => return Err(UNSUPPORTED.into()),
        };
        crate::setting_history::Field::new(engine, path, key, name)
    }
    pub(crate) fn versions(
        engine: &Engine,
        kind: &str,
        name: &str,
        enabled: bool,
    ) -> Result<Vec<crate::setting_history::Version>, String> {
        let edit = prepare(engine, kind, name, !enabled)?;
        field(engine, &edit.path, kind, name)?.versions()
    }

    pub(crate) fn apply(
        engine: &Engine,
        kind: &str,
        name: &str,
        enabled: bool,
        revision: &str,
    ) -> Result<String, String> {
        let edit = prepare(engine, kind, name, enabled)?;
        if revision != edit.token {
            return Err(STALE.into());
        }
        let archive = field(engine, &edit.path, kind, name)?;
        let state = |flag| if flag { "enabled" } else { "disabled" };
        archive.record(state(!enabled), "baseline")?;
        // publish compares the original with the bytes displaced by the
        // atomic exchange. A failed readback requests rollback before cleanup.
        text_io::publish(&edit.path, &edit.before, &edit.after, || {
            if read(&edit.path)? != edit.after {
                return Err(FAILED.into());
            }
            archive.record(state(enabled), "edit")
        })
        .map_err(|_| FAILED)?;
        Ok(token(&edit.path, &edit.after.text, kind, name, !enabled))
    }
}

#[cfg(test)]
#[path = "tests/extension_switch.rs"]
mod tests;
