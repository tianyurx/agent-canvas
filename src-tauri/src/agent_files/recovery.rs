//! Git references are opaque path digests. Keep just the relative names required
//! to rediscover an opened file after deletion. Never treat a saved name as a
//! capability. Derive each root again from the live owner and apply the same
//! layout and link restrictions as normal discovery.
use super::*;
use std::{
    collections::{BTreeSet, VecDeque},
    os::unix::fs::MetadataExt,
    sync::Mutex,
    time::UNIX_EPOCH,
};

const BROKEN: &str = "Could not verify the file recovery list. No file was changed.";

// Cache only a few decoded catalogs, never file contents or authority. Each
// lookup still checks the repository, root-specific branch and current Git ID.
static CATALOGS: Mutex<VecDeque<(String, BTreeSet<String>)>> = Mutex::new(VecDeque::new());

// Bind a checkout, not the disposable skill/profile folders beneath it.
// Different agents and the workspace card use the same Conductor space ID.
#[derive(Clone)]
pub(super) struct Binding {
    pub(super) id: String,
    created_ms: i64,
}

fn created(meta: &fs::Metadata) -> Option<u128> {
    Some(
        meta.created()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_nanos(),
    )
}

fn binding(path: &Path, space: &str) -> Result<Binding, String> {
    let meta = text_io::open_read(path).and_then(|f| f.metadata().map_err(|_| STALE.into()))?;
    if !meta.is_dir() || !trusted_dir(path) {
        return Err(STALE.into());
    }
    let birth = created(&meta).ok_or(STALE)?;
    let location = digest(path.as_os_str().as_encoded_bytes());
    Ok(Binding {
        id: digest(
            format!(
                "checkout-v2:{}:{}:{birth}:{location}:{space}",
                meta.dev(),
                meta.ino()
            )
            .as_bytes(),
        ),
        created_ms: (birth / 1_000_000).try_into().map_err(|_| STALE)?,
    })
}

pub(super) fn workspace_binding(
    engine: &Engine,
    owner: &str,
    path: &Path,
) -> Result<Binding, String> {
    let space = &engine.file_owners.get(owner).ok_or(STALE)?.space;
    binding(path, space)
}

struct Root {
    base: PathBuf,
    scope: &'static str,
    codex: bool,
    binding: Option<Binding>,
}
impl Root {
    fn id(&self) -> String {
        if let Some(binding) = &self.binding {
            return digest(format!("recovery-v2:{}:{}", self.scope, binding.id).as_bytes());
        }
        digest(
            format!(
                "recovery-v1:{}:{}:{}",
                self.scope,
                self.codex,
                self.base.display()
            )
            .as_bytes(),
        )
    }
    fn names(&self, history: &History) -> Result<(Option<String>, BTreeSet<String>), String> {
        let key = self.id();
        let Some(top) = history.list(&key)?.into_iter().next() else {
            return Ok((None, BTreeSet::new()));
        };
        if let Ok(cache) = CATALOGS.lock() {
            if let Some((_, names)) = cache.iter().find(|(id, _)| *id == top.id) {
                return Ok((Some(top.id), names.clone()));
            }
        }
        let text = history.read(&key, &top.id)?;
        let names: BTreeSet<String> = serde_json::from_str(&text).map_err(|_| BROKEN)?;
        if names.len() > 4096 {
            return Err(BROKEN.into());
        }
        if let Ok(mut cache) = CATALOGS.lock() {
            cache.push_front((top.id.clone(), names.clone()));
            cache.truncate(8);
        }
        Ok((Some(top.id), names))
    }
    fn entry(&self, relative: &str) -> Option<Entry> {
        if relative.contains(char::is_control) {
            return None;
        }
        let parts: Vec<_> = relative.split('/').collect();
        if parts.iter().any(|p| matches!(*p, "" | "." | "..")) {
            return None;
        }
        let (kind, provider, name) = match (self.scope, self.codex, parts.as_slice()) {
            ("workspace", false, ["AGENTS.md" | "AGENTS.override.md"])
            | ("personal", true, ["AGENTS.md" | "AGENTS.override.md"]) => {
                ("instructions", "Codex", relative.to_owned())
            }
            ("workspace", false, ["CLAUDE.md" | "CLAUDE.local.md"])
            | ("workspace" | "personal", false, [".claude", "CLAUDE.md"]) => {
                ("instructions", "Claude", relative.to_owned())
            }
            ("workspace", false, [".claude", "rules", file])
                if visible(file) && file.ends_with(".md") =>
            {
                ("instructions", "Claude", file.to_string())
            }
            ("project", false, [file]) if visible(file) && file.ends_with(".md") => {
                ("memory", "Claude", file.to_string())
            }
            ("workspace" | "personal", false, [".claude", "agents", file])
                if visible(file) && file.ends_with(".md") =>
            {
                ("profile", "Claude", file.to_string())
            }
            ("workspace", false, [".codex", "agents", file])
            | ("personal", true, ["agents", file])
                if visible(file) && file.ends_with(".toml") =>
            {
                ("profile", "Codex", file.to_string())
            }
            ("workspace" | "personal", false, [".claude", "skills", name, "SKILL.md"])
                if visible(name) =>
            {
                ("skill", "Claude", format!("{name}/SKILL.md"))
            }
            ("workspace" | "personal", false, [".agents", "skills", name, "SKILL.md"])
            | ("personal", true, ["skills", name, "SKILL.md"])
                if visible(name) =>
            {
                ("skill", "Codex", format!("{name}/SKILL.md"))
            }
            _ => return None,
        };
        let mut entry = Entry::new(self.base.join(relative), &name, self.scope, kind, provider)?;
        if self.scope == "workspace" && matches!(kind, "skill" | "profile") {
            let stem = if kind == "skill" {
                name.strip_suffix("/SKILL.md")
            } else {
                name.rsplit_once('.').map(|(n, _)| n)
            }?;
            if valid_name(stem) {
                entry.key = format!("{kind}:{provider}:{stem}")
            }
        }
        if let Some(binding) = &self.binding {
            entry = entry.bind(binding);
        }
        Some(entry)
    }
}
fn visible(name: &str) -> bool {
    !name.starts_with('.')
}

fn roots(
    engine: &Engine,
    owner: &str,
    workspace: Option<&Path>,
    home: &Path,
) -> Result<Vec<Root>, String> {
    let mut items = vec![];
    if let Some(root) = workspace {
        items.push(Root {
            base: root.to_owned(),
            scope: "workspace",
            codex: false,
            binding: Some(workspace_binding(engine, owner, root)?),
        });
        if let Some(memory) = memory_directory(home, root) {
            items.push(Root {
                base: memory,
                scope: "project",
                codex: false,
                // Verified linked worktrees intentionally share Claude project memory.
                binding: Some(binding(
                    &primary_checkout(root).ok_or(STALE)?,
                    "claude-project",
                )?),
            });
        }
    }
    items.push(Root {
        base: home.to_owned(),
        scope: "personal",
        codex: false,
        binding: None,
    });
    let codex = engine
        .codex_home
        .clone()
        .unwrap_or_else(|| home.join(".codex"));
    if codex.is_absolute() {
        items.push(Root {
            base: codex,
            scope: "personal",
            codex: true,
            binding: None,
        })
    }
    Ok(items)
}

fn resolve_root(engine: &Engine, owner: &str, entry: &Entry) -> Result<(Root, String), String> {
    let home = engine.home.canonicalize().map_err(|_| STALE)?;
    let workspace = engine.workspace(owner)?;
    for root in roots(engine, owner, workspace.as_deref(), &home)? {
        if root.scope != entry.scope {
            continue;
        }
        let Some(relative) = entry
            .path
            .strip_prefix(&root.base)
            .ok()
            .and_then(Path::to_str)
        else {
            continue;
        };
        let Some(candidate) = root.entry(relative) else {
            continue;
        };
        if candidate.id() != entry.id()
            || candidate.provider != entry.provider
            || candidate.kind != entry.kind
        {
            continue;
        }
        return Ok((root, relative.to_owned()));
    }
    Err(INVALID.into())
}

pub(super) fn verify(engine: &Engine, owner: &str, entry: &Entry) -> Result<(), String> {
    resolve_root(engine, owner, entry).map(|_| ())
}

pub(super) fn remember(
    engine: &Engine,
    owner: &str,
    entry: &Entry,
    history: &History,
) -> Result<(), String> {
    let (root, relative) = resolve_root(engine, owner, entry)?;
    if entry.recoverable {
        // resolve() verified this missing entry against the live catalog.
        return Ok(());
    }
    let (parent, mut names) = root.names(history)?;
    if names.insert(relative) {
        if names.len() > 4096 {
            return Err(BROKEN.into());
        }
        let text = serde_json::to_string(&names).map_err(|_| BROKEN)?;
        history.record_at(&root.id(), &text, "edit", Some(parent.as_deref()))?;
    }
    Ok(())
}

pub(super) fn resolve(
    engine: &Engine,
    owner: &str,
    workspace: Option<&Path>,
    home: &Path,
    out: &mut Vec<Entry>,
    lookup: Option<&str>,
) -> Result<(), String> {
    let groups = roots(engine, owner, workspace, home)?;
    for entry in out.iter_mut().filter(|e| e.scope != "personal") {
        let binding = groups
            .iter()
            .find(|root| root.scope == entry.scope && entry.path.starts_with(&root.base))
            .and_then(|r| r.binding.as_ref())
            .ok_or(STALE)?;
        *entry = entry.clone().bind(binding);
    }
    // An existing file or known instruction slot needs no catalog lookup.
    if lookup.is_some_and(|key| out.iter().any(|entry| entry.key == key)) {
        return Ok(());
    }
    let history = engine.history()?;
    let mut found: HashMap<_, _> = out.iter().enumerate().map(|(i, e)| (e.id(), i)).collect();
    for root in groups {
        let (_, names) = root.names(&history)?;
        for name in names {
            let Some(mut entry) = root.entry(&name) else {
                continue;
            };
            if entry.exists || lookup.is_some_and(|key| entry.key != key) {
                continue;
            }
            let id = entry.id();
            let (_, rows) = versions(engine, owner, &entry, &history, None)?;
            if !rows.iter().any(|r| r.kind != "missing") {
                continue;
            }
            entry.recoverable = true;
            if let Some(&i) = found.get(&id) {
                out[i].recoverable = true;
            } else {
                found.insert(id, out.len());
                out.push(entry);
            }
            if lookup.is_some() {
                return Ok(());
            }
        }
    }
    Ok(())
}

// Older builds used only the absolute pathname. Retain those Git commit IDs
// under a one-time, compare-and-set ownership claim. A missing or mismatched
// file never imports a path-only branch or its recovery catalog.
pub(super) fn versions(
    engine: &Engine,
    owner: &str,
    entry: &Entry,
    history: &History,
    current: Option<&Document>,
) -> Result<(String, Vec<Revision>), String> {
    let id = entry.id();
    let rows = history.list(&id)?;
    let Some(binding) = &entry.binding else {
        return Ok((id, rows));
    };
    if !rows.is_empty() {
        return Ok((id, rows));
    }
    let legacy = entry.path_id();
    let previous = history.list(&legacy)?;
    let Some(tip) = previous.first() else {
        return Ok((id, rows));
    };
    let claim = digest(format!("agent-file-claim-v1:{legacy}").as_bytes());
    if let Some(marker) = history.list(&claim)?.first() {
        if history.read(&claim, &marker.id)? == id {
            return Ok((legacy, previous));
        }
        return Ok((id, rows));
    }
    let Some(doc) = current.filter(|doc| doc.exists && !doc.text.trim().is_empty()) else {
        return Ok((id, rows));
    };
    let file_birth = entry
        .path
        .symlink_metadata()
        .ok()
        .as_ref()
        .and_then(created);
    if tip.kind == "missing"
        || previous.iter().any(|v| v.at < binding.created_ms)
        || file_birth.is_none_or(|ns| ns / 1_000_000 > tip.at as u128)
        || history.read(&legacy, &tip.id)? != doc.text
    {
        return Ok((id, rows));
    }
    let (root, _) = resolve_root(engine, owner, entry)?;
    if root.scope == "workspace" {
        let space = &engine.file_owners.get(owner).ok_or(STALE)?.space;
        let conflicts: bool = engine
            .db()
            .map_err(|_| STALE)?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM workspaces WHERE workspace_path=?1 AND id<>?2)",
                rusqlite::params![root.base.to_str().ok_or(STALE)?, space],
                |row| row.get(0),
            )
            .map_err(|_| STALE)?;
        if conflicts {
            return Ok((id, rows));
        }
    }
    if text_io::read(&entry.path)? != *doc {
        return Err(CHANGED.into());
    }
    history.record_at(&claim, &id, "baseline", Some(None))?;
    Ok((legacy, previous))
}
