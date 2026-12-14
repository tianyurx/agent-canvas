//! Bounded projections of user and workspace declarations. Neither command
//! execution nor paths obtained from declarations are needed to compare them.
use crate::{
    agent_files::digest,
    discovery::Engine,
    schedules::{directory, read},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
};

#[path = "skill_order.rs"]
mod skill_order;
pub(crate) use skill_order::OrderRule;

const CONFIG: u64 = 4 * 1024 * 1024;
const DOCUMENT: u64 = 256 * 1024;
const SOURCE_BYTES: u64 = 8 * 1024 * 1024;
const ENTRIES: usize = 1024;
const ITEMS: usize = 512;
const TOTAL: usize = 4096;

#[derive(Default, Serialize)]
pub(crate) struct Inventory {
    pub(crate) items: Vec<Item>,
    pub(crate) sources: Vec<Source>,
}
#[derive(Serialize)]
pub(crate) struct Source {
    pub(crate) id: String,
    pub(crate) host: &'static str,
    pub(crate) label: &'static str,
    pub(crate) status: &'static str,
    pub(crate) count: usize,
}
#[derive(Serialize)]
pub(crate) struct Item {
    pub(crate) id: String,
    pub(crate) host: &'static str,
    pub(crate) kind: &'static str,
    pub(crate) name: String,
    pub(crate) source: &'static str,
    pub(crate) state: &'static str,
    pub(crate) version: Option<String>,
    pub(crate) fingerprint: Option<String>,
    pub(crate) transport: Option<&'static str>,
    pub(crate) parent: Option<String>,
    pub(crate) nested: bool,
    #[serde(skip)]
    pub(crate) order: Option<OrderRule>,
}

// Only these fixed labels and checked identifiers can reach the window.
// Reject path-shaped names, credentials, control characters and arbitrary
// versions. The actual config, URLs, arguments and document text stay here.
pub(crate) fn identifier(name: &str) -> bool {
    if name.is_empty()
        || name.len() > 120
        || name.starts_with(['.', '-'])
        || name.contains("..")
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || "-_.".contains(c))
        || !name.chars().any(|c| c.is_alphanumeric())
        || name
            .split(['-', '_', '.'])
            .any(|part| part.len() > 32 && part.is_ascii())
    {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    !["sk-", "akia", "eyj", "bearer-", "api_key_", "token-"]
        .iter()
        .any(|p| lower.starts_with(p))
        && !["sk-proj-", "ghp_", "gho_", "github_pat_", "xoxb-", "xoxp-"]
            .iter()
            .any(|p| lower.contains(p))
        && uuid::Uuid::parse_str(name).is_err()
}
pub(crate) fn plugin_id(name: &str) -> bool {
    match name.split_once('@') {
        Some((package, market)) => {
            identifier(package) && identifier(market) && !market.contains('.')
        }
        None => identifier(name),
    }
}
fn version(value: &str) -> Option<String> {
    let digits = value.strip_prefix('v').unwrap_or(value);
    let parts = digits.split('.').count();
    ((2..=4).contains(&parts)
        && digits
            .split('.')
            .all(|s| !s.is_empty() && s.len() <= 8 && s.bytes().all(|b| b.is_ascii_digit())))
    .then(|| value.into())
}

pub(crate) fn inventory(engine: &Engine) -> Inventory {
    user_inventory(engine, false)
}

pub(crate) fn handoff_inventory(engine: &Engine) -> Inventory {
    user_inventory(engine, true)
}

fn user_inventory(engine: &Engine, handoff: bool) -> Inventory {
    let home = &engine.home;
    let codex = engine
        .codex_home
        .clone()
        .unwrap_or_else(|| home.join(".codex"));
    let mut out = Inventory::default();
    out.inspect("codex", "$CODEX_HOME/config.toml", |scan| {
        scan.codex(&codex.join("config.toml"))
    });
    out.inspect("claude", "~/.claude.json", |scan| {
        let config = scan.config(&home.join(".claude.json"), false)?;
        scan.servers(&config, "mcpServers", None);
        Ok(())
    });
    out.inspect("claude", "~/.claude/settings.json", |scan| {
        let config = scan.config(&home.join(".claude/settings.json"), false)?;
        scan.plugins(&config, "enabledPlugins");
        if handoff {
            scan.claude_restrictions(&config);
        }
        Ok(())
    });
    out.inspect(
        "claude",
        "~/.claude/plugins/installed_plugins.json",
        |scan| {
            let registry =
                scan.config(&home.join(".claude/plugins/installed_plugins.json"), false)?;
            scan.installed(&registry)
        },
    );
    out.inspect("codex", "$CODEX_HOME/plugins/cache", |scan| {
        scan.cache(&codex.join("plugins/cache"))
    });
    for (host, label, table, jsonc) in [
        ("copilot", "~/.copilot/mcp-config.json", "mcpServers", false),
        ("cursor", "~/.cursor/mcp.json", "mcpServers", false),
        ("gemini", "~/.gemini/settings.json", "mcpServers", false),
        ("opencode", "~/.config/opencode/opencode.json", "mcp", false),
        ("opencode", "~/.config/opencode/opencode.jsonc", "mcp", true),
        (
            "antigravity",
            "~/.gemini/config/mcp_config.json",
            "mcpServers",
            false,
        ),
        (
            "antigravity",
            "~/.gemini/antigravity/mcp_config.json",
            "mcpServers",
            false,
        ),
        #[cfg(target_os = "macos")]
        (
            "claude-desktop",
            "~/Library/Application Support/Claude/claude_desktop_config.json",
            "mcpServers",
            false,
        ),
        #[cfg(windows)]
        (
            "claude-desktop",
            "~/AppData/Roaming/Claude/claude_desktop_config.json",
            "mcpServers",
            false,
        ),
        #[cfg(target_os = "macos")]
        (
            "vscode",
            "~/Library/Application Support/Code/User/mcp.json",
            "servers",
            true,
        ),
        #[cfg(windows)]
        (
            "vscode",
            "~/AppData/Roaming/Code/User/mcp.json",
            "servers",
            true,
        ),
        #[cfg(target_os = "linux")]
        ("vscode", "~/.config/Code/User/mcp.json", "servers", true),
    ] {
        if handoff {
            break;
        }
        out.inspect(host, label, |scan| {
            let config = scan.config(&home.join(&label[2..]), jsonc)?;
            scan.servers(&config, table, None);
            Ok(())
        });
    }
    // Use the inspected Vercel SDK defaults, plus two older layouts.
    // Several clients share .agents/skills. A physical source is counted once.
    let defaults: &[(&str, &str)] = include!("../../vendor/skills/roots.rs");
    let legacy = [
        ("antigravity", "~/.gemini/antigravity/skills"),
        ("pi", "~/.pi/agent/skills"),
    ];
    for (host, label) in defaults.iter().copied().chain(legacy) {
        if handoff && !matches!(host, "claude" | "shared" | "codex") {
            continue;
        }
        out.inspect(host, label, |scan| {
            scan.skills(&home.join(&label[2..]), None, handoff)
        });
    }
    out.inspect("codex", "$CODEX_HOME/skills (legacy)", |scan| {
        scan.skills(&codex.join("skills"), None, handoff)
    });
    out
}

/// The caller resolves a live workspace from the selected node. Never search
/// upward for inherited configuration or follow paths from a project file.
/// Each scope retains its own evidence, including contradictory declarations.
pub(crate) fn workspace_inventory(root: &Path) -> Inventory {
    let mut out = Inventory::default();
    out.inspect("claude", "./.mcp.json", |scan| {
        let config = scan.config(&root.join(".mcp.json"), false)?;
        scan.servers(&config, "mcpServers", None);
        Ok(())
    });
    out.inspect("codex", "./.codex/config.toml", |scan| {
        scan.codex(&root.join(".codex/config.toml"))
    });
    for label in ["./.claude/settings.json", "./.claude/settings.local.json"] {
        out.inspect("claude", label, |scan| {
            let config = scan.config(&root.join(&label[2..]), false)?;
            scan.plugins(&config, "enabledPlugins");
            scan.claude_restrictions(&config);
            Ok(())
        });
    }
    for (host, label) in [
        ("claude", "./.claude/skills"),
        ("shared", "./.agents/skills"),
        ("codex", "./.codex/skills"),
    ] {
        out.inspect(host, label, |scan| {
            scan.skills(&root.join(&label[2..]), None, true)
        });
    }
    out
}

impl Inventory {
    fn inspect(
        &mut self,
        host: &'static str,
        label: &'static str,
        load: impl FnOnce(&mut Scan) -> io::Result<()>,
    ) {
        let mut scan = Scan {
            host,
            label,
            remaining: ENTRIES,
            bytes: SOURCE_BYTES,
            limit: ITEMS.min(TOTAL.saturating_sub(self.items.len())),
            partial: false,
            items: Vec::new(),
        };
        let status = if scan.limit == 0 {
            "unavailable"
        } else {
            match load(&mut scan) {
                Err(e) if e.kind() == ErrorKind::NotFound => "missing",
                Err(_) => "unavailable",
                Ok(()) if scan.partial => "partial",
                Ok(()) => "ok",
            }
        };
        self.sources.push(Source {
            id: format!("{host}:{label}"),
            host,
            label,
            status,
            count: scan.items.len(),
        });
        self.items.extend(scan.items);
    }
}

struct Scan {
    host: &'static str,
    label: &'static str,
    remaining: usize,
    bytes: u64,
    limit: usize,
    partial: bool,
    items: Vec<Item>,
}
impl Scan {
    fn room(&mut self) -> bool {
        let room = self.items.len() < self.limit && self.bytes > 0;
        self.partial |= !room;
        room
    }
    fn item(&self, kind: &'static str, name: &str, state: &'static str, key: &str) -> Item {
        let id = digest(format!("{}\0{}\0{kind}\0{name}\0{key}", self.host, self.label).as_bytes());
        Item {
            id,
            kind,
            name: name.into(),
            host: self.host,
            source: self.label,
            state,
            transport: None,
            version: None,
            fingerprint: None,
            parent: None,
            nested: false,
            order: None,
        }
    }
    fn config(&mut self, path: &Path, jsonc: bool) -> io::Result<Value> {
        let raw = read(path, CONFIG, &mut self.bytes)?;
        let data = if jsonc {
            crate::extension_json::jsonc(&raw)
        } else {
            serde_json::from_str(&raw).ok()
        };
        data.filter(Value::is_object)
            .ok_or_else(|| ErrorKind::InvalidData.into())
    }
    fn codex(&mut self, path: &Path) -> io::Result<()> {
        let data = read(path, CONFIG, &mut self.bytes)?;
        let config = toml::from_str::<Value>(&data).map_err(|_| ErrorKind::InvalidData)?;
        self.servers(&config, "mcp_servers", None);
        self.plugins(&config, "plugins");
        Ok(())
    }
    // A rejection can coexist with a declaration in .mcp.json. Approval
    // preferences alone never establish that a server exists. Rules requiring
    // command or URL matching are outside the name-only comparison.
    fn claude_restrictions(&mut self, config: &Value) {
        let mut seen = std::collections::HashSet::new();
        for field in ["disabledMcpjsonServers", "deniedMcpServers"] {
            let Some(value) = config.get(field) else {
                continue;
            };
            let Some(entries) = value.as_array() else {
                self.partial = true;
                continue;
            };
            for entry in entries {
                if !self.room() || self.remaining == 0 {
                    self.partial = true;
                    return;
                }
                self.remaining -= 1;
                let name = if field == "disabledMcpjsonServers" {
                    entry.as_str()
                } else {
                    entry
                        .as_object()
                        .filter(|rule| rule.len() == 1)
                        .and_then(|rule| rule.get("serverName"))
                        .and_then(Value::as_str)
                };
                let Some(name) = name.filter(|name| identifier(name)) else {
                    self.partial = true;
                    continue;
                };
                if seen.insert(name) {
                    self.items.push(self.item("mcp", name, "disabled", ""));
                }
            }
        }
    }
    fn records(
        &mut self,
        config: &Value,
        field: &str,
        mut visit: impl FnMut(&mut Self, &str, &Value),
    ) {
        let Some(table) = config.get(field) else {
            return;
        };
        let Some(records) = table.as_object() else {
            self.partial = true;
            return;
        };
        for (name, row) in records {
            if !self.room() || self.remaining == 0 {
                self.partial = true;
                break;
            }
            self.remaining -= 1;
            visit(self, name, row)
        }
    }
    fn servers(&mut self, config: &Value, field: &str, parent: Option<&str>) {
        self.records(config, field, |scan, name, row| {
            if !identifier(name) || !row.is_object() {
                scan.partial = true;
                return;
            }
            let state = if parent.is_some() {
                // A bundled declaration says nothing about activation.
                "present"
            } else {
                match (row.get("enabled"), row.get("disabled")) {
                    (None, None) => "configured",
                    (Some(Value::Bool(true)), None) => "enabled",
                    (Some(Value::Bool(false)), None) | (None, Some(Value::Bool(true))) => {
                        "disabled"
                    }
                    (None, Some(Value::Bool(false))) => "configured",
                    _ => {
                        scan.partial = true;
                        "unknown"
                    }
                }
            };
            let mut item = scan.item("mcp", name, state, parent.unwrap_or_default());
            item.parent = parent.map(str::to_owned);
            item.transport = match row.get("type").and_then(Value::as_str) {
                Some("stdio" | "local") => Some("stdio"),
                Some("http" | "streamable-http" | "streamable_http") => Some("http"),
                Some("sse") => Some("sse"),
                Some("remote") => Some("remote"),
                None if row["command"].is_string() || row["command"].is_array() => Some("stdio"),
                None if row["url"].is_string()
                    || row["httpUrl"].is_string()
                    || row["serverUrl"].is_string() =>
                {
                    Some("remote")
                }
                _ => None,
            };
            scan.items.push(item)
        })
    }
    fn plugins(&mut self, config: &Value, field: &str) {
        self.records(config, field, |scan, name, row| {
            if !plugin_id(name) {
                scan.partial = true;
                return;
            }
            let enabled = if field == "enabledPlugins" {
                row.as_bool()
            } else {
                row["enabled"].as_bool()
            };
            let state = match enabled {
                Some(true) => "enabled",
                Some(false) => "disabled",
                None if row.is_object() && row.get("enabled").is_none() => "configured",
                None => {
                    scan.partial = true;
                    "unknown"
                }
            };
            let mut item = scan.item("plugin", name, state, "");
            item.version = row["version"].as_str().and_then(version);
            scan.items.push(item)
        })
    }
    fn installed(&mut self, registry: &Value) -> io::Result<()> {
        if !registry["plugins"].is_object() {
            return Err(ErrorKind::InvalidData.into());
        }
        self.records(registry, "plugins", |scan, name, row| {
            if !plugin_id(name) {
                scan.partial = true;
                return;
            }
            let Some(installs) = row.as_array() else {
                scan.partial = true;
                return;
            };
            if installs.len() > scan.remaining {
                scan.partial = true;
                scan.remaining = 0;
                return;
            }
            scan.remaining -= installs.len();
            let mut user = installs.iter().filter(|v| v["scope"] == "user");
            let Some(record) = user.next() else { return };
            let mut item = scan.item("plugin", name, "present", "");
            if user.next().is_some() {
                scan.partial = true
            } else {
                item.version = record["version"].as_str().and_then(version)
            }
            scan.items.push(item)
        });
        Ok(())
    }
    // A single shared traversal cap applies across nested categories/versions.
    fn folders(&mut self, root: &Path) -> io::Result<Vec<PathBuf>> {
        directory(root)?;
        let mut paths = Vec::new();
        for entry in fs::read_dir(root)? {
            if !self.room() || self.remaining == 0 {
                self.partial = true;
                break;
            }
            self.remaining -= 1;
            let Ok(entry) = entry else {
                self.partial = true;
                continue;
            };
            let Ok(kind) = entry.file_type() else {
                self.partial = true;
                continue;
            };
            if kind.is_symlink() {
                self.partial = true;
                continue;
            }
            if !kind.is_dir() || entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            paths.push(entry.path())
        }
        paths.sort();
        Ok(paths)
    }
    fn next_level(&mut self, dir: &Path) -> Vec<PathBuf> {
        self.folders(dir).unwrap_or_else(|_| {
            self.partial = true;
            Vec::new()
        })
    }
    fn cache(&mut self, root: &Path) -> io::Result<()> {
        for market in self.folders(root)? {
            for package in self.next_level(&market) {
                let name = format!("{}@{}", basename(&package), basename(&market));
                if !plugin_id(&name) {
                    self.partial = true;
                    continue;
                }
                for release in self.next_level(&package) {
                    if !self.room() {
                        break;
                    }
                    let release_id = basename(&release);
                    if release_id.is_empty() {
                        self.partial = true;
                        continue;
                    }
                    let path = release.join(".codex-plugin/plugin.json");
                    let Ok(raw) = read(&path, DOCUMENT, &mut self.bytes) else {
                        self.partial = true;
                        continue;
                    };
                    let Ok(info) = serde_json::from_str::<Value>(&raw) else {
                        self.partial = true;
                        continue;
                    };
                    if info["name"].as_str() != Some(basename(&package)) {
                        self.partial = true;
                        continue;
                    }
                    let mut item = self.item("plugin", &name, "present", release_id);
                    item.version = info["version"]
                        .as_str()
                        .and_then(version)
                        .or_else(|| version(release_id));
                    let parent = item.id.clone();
                    self.items.push(item);
                    self.bundled(&release, &parent);
                }
            }
        }
        Ok(())
    }
    // Probe two optional, fixed locations only. Ignore paths, commands and
    // configuration references declared by the plugin, even inside its root.
    fn bundled(&mut self, release: &Path, parent: &str) {
        if !self.room() {
            return;
        }
        if let Err(e) = self.skills(&release.join("skills"), Some(parent), false) {
            self.partial |= e.kind() != ErrorKind::NotFound;
        }
        if !self.room() {
            return;
        }
        match self.config(&release.join(".mcp.json"), false) {
            Ok(config) => self.servers(&config, "mcpServers", Some(parent)),
            Err(e) => self.partial |= e.kind() != ErrorKind::NotFound,
        }
    }
    fn skills(&mut self, root: &Path, parent: Option<&str>, handoff: bool) -> io::Result<()> {
        let depth = match self.host {
            "claude" => 3,
            "hermes" => 2,
            _ => 1,
        };
        self.skill_tree(root, depth, "", parent, handoff)
    }
    fn skill_tree(
        &mut self,
        root: &Path,
        depth: u8,
        group: &str,
        parent: Option<&str>,
        handoff: bool,
    ) -> io::Result<()> {
        for folder in self.folders(root)? {
            if !self.room() {
                break;
            }
            let name = basename(&folder);
            if self.host == "claude"
                && matches!(
                    name.to_ascii_lowercase().as_str(),
                    "scripts" | "references" | "assets"
                )
            {
                continue;
            }
            match read(&folder.join("SKILL.md"), DOCUMENT, &mut self.bytes) {
                Ok(text) => {
                    if !identifier(name) {
                        self.partial = true;
                        continue;
                    }
                    let mut item = self.item("skill", name, "present", parent.unwrap_or(group));
                    item.fingerprint = Some(digest(text.as_bytes()));
                    if handoff {
                        item.order = skill_order::extract(&text);
                    }
                    item.parent = parent.map(str::to_owned);
                    item.nested = self.host == "claude" && !group.is_empty();
                    self.items.push(item)
                }
                Err(e) if e.kind() == ErrorKind::NotFound => {
                    if depth > 1 {
                        // Preserve identity for same-named skills in independent
                        // categories without disclosing any grouping path.
                        let category = digest(folder.as_os_str().as_encoded_bytes());
                        if self
                            .skill_tree(&folder, depth - 1, &category, parent, false)
                            .is_err()
                        {
                            self.partial = true
                        }
                    }
                }
                Err(_) => self.partial = true,
            }
        }
        Ok(())
    }
}
fn basename(path: &Path) -> &str {
    path.file_name().and_then(|s| s.to_str()).unwrap_or("")
}

#[cfg(test)]
#[path = "tests/extensions.rs"]
mod tests;
