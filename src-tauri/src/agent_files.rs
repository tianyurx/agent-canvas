//! Resolve selectable files from the last scan and the live Conductor identity.
//! IPC accepts node keys and opaque file keys. File paths are display-only.
use crate::{
    discovery::{Engine, Snapshot},
    file_history::{History, Revision},
    text_io::{self, Document},
};
#[cfg(target_os = "macos")]
mod recovery;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

const STALE: &str = "This node is no longer available. Refresh the canvas and reopen Agent files.";
const INVALID: &str = "That file is unavailable or its location changed. Reopen Agent files.";
const CHANGED: &str = "The file changed on disk. Reload from disk and review your edits again.";
#[cfg(target_os = "macos")]
const HISTORY: &str = "Library/Application Support/dev.tianyurx.agentcanvas/FileHistory.git";

#[derive(Clone)]
pub(crate) struct Owner {
    space: String,
    session: Option<String>,
}

pub(crate) fn owners(snapshot: &Snapshot) -> HashMap<String, Owner> {
    let mut owners = HashMap::new();
    for space in &snapshot.spaces {
        if matches!(
            space.source.as_str(),
            "antigravity" | "muse" | "vscode" | "copilot"
        ) {
            continue;
        }
        owners.insert(
            format!("space:{}", space.id),
            Owner {
                space: space.id.clone(),
                session: None,
            },
        );
    }
    let agents: HashMap<_, _> = snapshot.agents.iter().map(|a| (&a.id, a)).collect();
    for node in &snapshot.agents {
        if node.history
            || matches!(
                node.space.as_str(),
                "local:antigravity" | "local:muse" | "local:vscode" | "local:copilot"
            )
        {
            continue;
        }
        let mut root = node;
        let mut visited = HashSet::new();
        while root.kind == "child" && visited.insert(&root.id) {
            let Some(parent) = root.parent.as_ref().and_then(|id| agents.get(id)) else {
                break;
            };
            if parent.space != node.space || parent.history {
                break;
            }
            root = parent;
        }
        if root.kind == "child" {
            continue;
        }
        owners.insert(
            format!("agent:{}", node.id),
            Owner {
                space: node.space.clone(),
                session: root.id.strip_prefix("s:").map(str::to_owned),
            },
        );
    }
    owners
}

#[derive(Serialize, Clone)]
pub(crate) struct Entry {
    pub key: String,
    name: String,
    path: PathBuf,
    scope: &'static str,
    kind: &'static str,
    provider: &'static str,
    exists: bool,
    recoverable: bool,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    binding: Option<recovery::Binding>,
}

#[derive(Serialize)]
pub(crate) struct FileState {
    pub(crate) text: String,
    pub(crate) revision: String,
    pub(crate) history: Vec<Revision>,
    pub(crate) exists: bool,
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn valid_name(name: &str) -> bool {
    name.len() <= 64
        && name.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

pub(crate) fn trusted_dir(path: &Path) -> bool {
    #[cfg(windows)]
    return crate::platform::trusted_directory(path)
        && path
            .canonicalize()
            .is_ok_and(|canonical| crate::platform::same_path(&canonical, path));
    #[cfg(not(windows))]
    return path.is_absolute() && path.is_dir() && path.canonicalize().is_ok_and(|p| p == path);
}

pub(crate) fn small_pointer(file: &Path) -> Option<String> {
    let meta = file.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > 8192 {
        return None;
    }
    fs::read_to_string(file)
        .ok()
        .map(|s| s.trim_end().to_string())
}

// Claude project memory belongs to the primary checkout. Verify the back-link,
// common directory and gitdir shape before offering an existing memory root.
pub(crate) fn primary_checkout(workspace: &Path) -> Option<PathBuf> {
    let pointer = workspace.join(".git");
    if trusted_dir(&pointer) {
        return Some(workspace.to_owned());
    }
    let raw = small_pointer(&pointer)?;
    let linked = workspace
        .join(raw.strip_prefix("gitdir: ")?)
        .canonicalize()
        .ok()?;
    let group = linked.parent()?;
    if !group.ends_with("worktrees") || !group.parent()?.ends_with(".git") {
        return None;
    }
    let common = linked
        .join(small_pointer(&linked.join("commondir"))?)
        .canonicalize()
        .ok()?;
    let back = linked
        .join(small_pointer(&linked.join("gitdir"))?)
        .canonicalize()
        .ok()?;
    if back != pointer || common != group.parent()? {
        return None;
    }
    common.parent().map(Path::to_owned)
}

fn memory_directory(home: &Path, root: &Path) -> Option<PathBuf> {
    let main = primary_checkout(root)?;
    let slug: String = main
        .to_str()?
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let dir = home.join(".claude/projects").join(slug).join("memory");
    (trusted_dir(&dir)
        || (dir
            .symlink_metadata()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            && text_io::allowed_parent(&dir.join("MEMORY.md"))))
    .then_some(dir)
}

fn children(dir: &Path) -> Vec<PathBuf> {
    if !trusted_dir(dir) {
        return vec![];
    }
    let mut paths: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .take(2048)
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect();
    paths.sort();
    paths
}

impl Entry {
    fn new(
        path: PathBuf,
        name: &str,
        scope: &'static str,
        kind: &'static str,
        provider: &'static str,
    ) -> Option<Self> {
        if !text_io::allowed(&path) {
            return None;
        }
        let exists = path.is_file();
        Some(Entry {
            key: digest(path.to_str()?.as_bytes()),
            name: name.into(),
            path,
            scope,
            kind,
            provider,
            exists,
            recoverable: false,
            #[cfg(target_os = "macos")]
            binding: None,
        })
    }

    fn path_id(&self) -> String {
        digest(self.path.as_os_str().as_encoded_bytes())
    }

    fn id(&self) -> String {
        #[cfg(target_os = "macos")]
        if let Some(binding) = &self.binding {
            return digest(format!("agent-file-v2:{}:{}", binding.id, self.path_id()).as_bytes());
        }
        self.path_id()
    }

    #[cfg(target_os = "macos")]
    fn bind(mut self, binding: &recovery::Binding) -> Self {
        self.binding = Some(binding.clone());
        self.key = if self.key.contains(':') {
            format!("{}:{}", self.key, self.id())
        } else {
            self.id()
        };
        self
    }

    fn revision(&self, doc: &Document) -> String {
        let mut hash = Sha256::new();
        hash.update(self.id());
        hash.update([u8::from(doc.exists)]);
        hash.update(doc.text.as_bytes());
        hex(&hash.finalize())
    }

    fn workspace_profile(root: &Path, provider: &str, name: &str) -> Result<Self, String> {
        if !valid_name(name) {
            return Err("Choose a lowercase subagent name with single hyphens.".into());
        }
        let (dir, suffix, provider) = match provider {
            "Claude" => (".claude/agents", "md", "Claude"),
            "Codex" => (".codex/agents", "toml", "Codex"),
            _ => return Err("Unknown subagent provider.".into()),
        };
        let file = format!("{name}.{suffix}");
        let mut entry = Self::new(
            root.join(dir).join(&file),
            &file,
            "workspace",
            "profile",
            provider,
        )
        .ok_or(INVALID)?;
        entry.key = format!("profile:{provider}:{name}");
        Ok(entry)
    }

    fn workspace_skill(workspace: &Path, provider: &str, name: &str) -> Result<Self, String> {
        if !valid_name(name) {
            return Err("Use 1–64 lowercase letters or digits separated by single hyphens.".into());
        }
        let (folder, provider) = match provider {
            "Claude" => (".claude", "Claude"),
            "Codex" => (".agents", "Codex"),
            _ => return Err("Unknown skill provider.".into()),
        };
        let path = workspace
            .join(folder)
            .join("skills")
            .join(name)
            .join("SKILL.md");
        let mut entry = Self::new(
            path,
            &format!("{name}/SKILL.md"),
            "workspace",
            "skill",
            provider,
        )
        .ok_or(INVALID)?;
        entry.key = format!("skill:{provider}:{name}");
        Ok(entry)
    }
}

fn instructions(
    out: &mut Vec<Entry>,
    root: &Path,
    name: &str,
    scope: &'static str,
    provider: &'static str,
    create: bool,
) {
    if let Some(entry) = Entry::new(root.join(name), name, scope, "instructions", provider) {
        if create || entry.exists {
            out.push(entry);
        }
    }
}

fn markdown(out: &mut Vec<Entry>, root: &Path, scope: &'static str, kind: &'static str) {
    for path in children(root) {
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.starts_with('.') || !name.ends_with(".md") || name.chars().any(char::is_control) {
            continue;
        }
        if let Some(e) = Entry::new(path.clone(), name, scope, kind, "Claude") {
            if e.exists {
                out.push(e);
            }
        }
    }
}

fn profiles(out: &mut Vec<Entry>, root: &Path, scope: &'static str, provider: &'static str) {
    let suffix = if provider == "Claude" { ".md" } else { ".toml" };
    for path in children(root) {
        let Some(file) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(name) = file.strip_suffix(suffix) else {
            continue;
        };
        if name.starts_with('.') || name.chars().any(char::is_control) {
            continue;
        }
        if let Some(mut entry) = Entry::new(path.clone(), file, scope, "profile", provider) {
            if scope == "workspace" && valid_name(name) {
                entry.key = format!("profile:{provider}:{name}");
            }
            if entry.exists {
                out.push(entry);
            }
        }
    }
}

fn skills(out: &mut Vec<Entry>, root: &Path, scope: &'static str, provider: &'static str) {
    for folder in children(root) {
        let Some(name) = folder.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.starts_with('.') || name.chars().any(char::is_control) || !trusted_dir(&folder) {
            continue;
        }
        let file = folder.join("SKILL.md");
        if let Some(mut entry) =
            Entry::new(file, &format!("{name}/SKILL.md"), scope, "skill", provider)
        {
            if scope == "workspace" && valid_name(name) {
                entry.key = format!("skill:{provider}:{name}");
            }
            if entry.exists || scope == "workspace" {
                out.push(entry);
            }
        }
    }
}

impl Engine {
    pub(crate) fn workspace(&self, owner: &str) -> Result<Option<PathBuf>, String> {
        let node = self.file_owners.get(owner).ok_or(STALE)?;
        if node.space == "local:claude" || node.space == "local:codex" {
            return Ok(None);
        }
        let db = self.db().map_err(|_| STALE)?;
        let root: String = db
            .query_row(
                "SELECT w.workspace_path FROM workspaces w WHERE w.id=?1 AND w.state='ready'
             AND w.hosting_server_url IS NULL AND (?2 IS NULL OR EXISTS(
               SELECT 1 FROM sessions s WHERE s.id=?2 AND s.workspace_id=w.id
               AND s.closed_at IS NULL AND coalesce(s.is_hidden,0)=0))",
                rusqlite::params![node.space, node.session],
                |row| row.get(0),
            )
            .map_err(|_| STALE)?;
        let path = PathBuf::from(root);
        if !trusted_dir(&path) || path.parent().is_none() || path == self.home {
            return Err("This workspace is unavailable or its folder is a symlink.".into());
        }
        Ok(Some(path))
    }

    // The renderer supplies a workspace identifier, never an arbitrary path.
    // Read the checkout itself so a plan need not be added to Git.
    pub(crate) fn workspace_plan(&self, space: &str) -> Result<String, String> {
        let root = self.workspace(&format!("space:{space}"))?.ok_or(STALE)?;
        let plan = crate::text_io::read(&root.join("plan.md"))?;
        if !plan.exists || plan.text.trim().is_empty() {
            return Err("No readable plan.md in this workspace.".into());
        }
        Ok(plan.text)
    }

    pub(crate) fn agent_files(&self, owner: &str) -> Result<Vec<Entry>, String> {
        self.selectable_files(owner, None)
    }

    fn selectable_files(&self, owner: &str, lookup: Option<&str>) -> Result<Vec<Entry>, String> {
        let mut out = vec![];
        let home = self.home.canonicalize().map_err(|_| STALE)?;
        let workspace = self.workspace(owner)?;
        if let Some(root) = workspace.as_ref() {
            instructions(
                &mut out,
                root,
                "AGENTS.override.md",
                "workspace",
                "Codex",
                false,
            );
            instructions(&mut out, root, "AGENTS.md", "workspace", "Codex", true);
            instructions(&mut out, root, "CLAUDE.md", "workspace", "Claude", true);
            instructions(
                &mut out,
                root,
                ".claude/CLAUDE.md",
                "workspace",
                "Claude",
                false,
            );
            instructions(
                &mut out,
                root,
                "CLAUDE.local.md",
                "workspace",
                "Claude",
                true,
            );
            markdown(
                &mut out,
                &root.join(".claude/rules"),
                "workspace",
                "instructions",
            );
            skills(
                &mut out,
                &root.join(".claude/skills"),
                "workspace",
                "Claude",
            );
            skills(&mut out, &root.join(".agents/skills"), "workspace", "Codex");
            profiles(
                &mut out,
                &root.join(".claude/agents"),
                "workspace",
                "Claude",
            );
            profiles(&mut out, &root.join(".codex/agents"), "workspace", "Codex");
            if let Some(memory) = memory_directory(&home, root) {
                markdown(&mut out, &memory, "project", "memory");
            }
        }
        let codex = self
            .codex_home
            .clone()
            .unwrap_or_else(|| home.join(".codex"));
        if codex.is_absolute() {
            instructions(
                &mut out,
                &codex,
                "AGENTS.override.md",
                "personal",
                "Codex",
                false,
            );
            instructions(&mut out, &codex, "AGENTS.md", "personal", "Codex", true);
            skills(&mut out, &codex.join("skills"), "personal", "Codex");
            profiles(&mut out, &codex.join("agents"), "personal", "Codex");
        }
        instructions(
            &mut out,
            &home.join(".claude"),
            "CLAUDE.md",
            "personal",
            "Claude",
            true,
        );
        skills(&mut out, &home.join(".claude/skills"), "personal", "Claude");
        skills(&mut out, &home.join(".agents/skills"), "personal", "Codex");
        profiles(&mut out, &home.join(".claude/agents"), "personal", "Claude");
        #[cfg(target_os = "macos")]
        recovery::resolve(self, owner, workspace.as_deref(), &home, &mut out, lookup)?;
        if let Some(key) = lookup {
            out.retain(|entry| entry.key == key);
            return Ok(out);
        }
        // Only the verified recovery list can surface a missing skill.
        let mut seen = HashSet::new();
        out.retain(|entry| {
            seen.insert(entry.path_id())
                && (entry.exists || entry.recoverable || entry.kind != "skill")
        });
        out.sort_by_key(|e| {
            (
                match e.scope {
                    "workspace" => 0,
                    "project" => 1,
                    _ => 2,
                },
                !e.exists,
                e.kind == "skill",
                e.kind == "memory" && e.name != "MEMORY.md",
            )
        });
        Ok(out)
    }

    fn named_entry(
        &self,
        owner: &str,
        kind: &str,
        provider: &str,
        name: &str,
    ) -> Result<Entry, String> {
        let root = self.workspace(owner)?.ok_or(STALE)?;
        let entry = match kind {
            "skill" => Entry::workspace_skill(&root, provider, name)?,
            "profile" => Entry::workspace_profile(&root, provider, name)?,
            _ => return Err(INVALID.into()),
        };
        #[cfg(target_os = "macos")]
        let entry = entry.bind(&recovery::workspace_binding(self, owner, &root)?);
        Ok(entry)
    }

    pub(crate) fn agent_skill(
        &self,
        owner: &str,
        provider: &str,
        name: &str,
    ) -> Result<Entry, String> {
        let entry = self.named_entry(owner, "skill", provider, name)?;
        if entry.exists {
            return Err("A skill with that name already exists.".into());
        }
        Ok(entry)
    }

    pub(crate) fn agent_profile(
        &self,
        owner: &str,
        provider: &str,
        name: &str,
    ) -> Result<Entry, String> {
        let entry = self.named_entry(owner, "profile", provider, name)?;
        if entry.exists {
            return Err("A subagent profile with that name already exists.".into());
        }
        Ok(entry)
    }
    fn file_entry(&self, owner: &str, key: &str) -> Result<Entry, String> {
        if let Some((kind, rest)) = key.split_once(':') {
            let (provider, name) = rest.split_once(':').ok_or(INVALID)?;
            #[cfg(target_os = "macos")]
            let (name, _) = name.split_once(':').ok_or(INVALID)?;
            let entry = self.named_entry(owner, kind, provider, name)?;
            if entry.key != key {
                return Err(INVALID.into());
            }
            return Ok(entry);
        }
        self.selectable_files(owner, Some(key))?
            .into_iter()
            .find(|entry| entry.key == key)
            .ok_or_else(|| INVALID.into())
    }

    #[cfg(target_os = "macos")]
    fn history(&self) -> Result<History, String> {
        let home = self.home.canonicalize().map_err(|_| STALE)?;
        let root = home.join(HISTORY);
        if !text_io::allowed_parent(&root) {
            return Err("Invalid history location.".into());
        }
        Ok(History::new(root))
    }

    #[cfg(not(target_os = "macos"))]
    fn history(&self) -> Result<History, String> {
        Err("Agent file editing and restore are currently available on macOS only.".into())
    }

    pub(crate) fn agent_file_read(&self, owner: &str, key: &str) -> Result<FileState, String> {
        let entry = self.file_entry(owner, key)?;
        let doc = text_io::read(&entry.path)?;
        #[cfg(target_os = "macos")]
        let revisions = {
            let history = self.history()?;
            let (id, mut versions) = recovery::versions(self, owner, &entry, &history, Some(&doc))?;
            if doc.exists || !versions.is_empty() {
                let kind = if !doc.exists {
                    "missing"
                } else if versions.is_empty() {
                    "baseline"
                } else {
                    "external"
                };
                let tip = versions.first().map(|v| v.id.as_str());
                recovery::verify(self, owner, &entry)?;
                let commit = history.record_at(&id, &doc.text, kind, Some(tip))?;
                recovery::remember(self, owner, &entry, &history)?;
                if versions.first().is_none_or(|r| r.id != commit) {
                    versions = history.list(&id)?
                }
            }
            versions
        };
        Ok(FileState {
            revision: entry.revision(&doc),
            text: doc.text,
            exists: doc.exists,
            #[cfg(target_os = "macos")]
            history: revisions,
            #[cfg(not(target_os = "macos"))]
            history: Vec::new(),
        })
    }

    pub(crate) fn review_file(&self, request: &Change) -> Result<Review, String> {
        let entry = self.file_entry(&request.owner, &request.key)?;
        let doc = text_io::read(&entry.path)?;
        if entry.revision(&doc) != request.revision {
            return Err(CHANGED.into());
        }
        let history = self.history()?;
        #[cfg(target_os = "macos")]
        let (id, versions) = recovery::versions(self, &request.owner, &entry, &history, None)?;
        #[cfg(not(target_os = "macos"))]
        let (id, versions) = (entry.id(), history.list(&entry.id())?);
        let next = if let Some(commit) = request.commit.as_deref() {
            let revision = versions
                .iter()
                .find(|r| r.id == commit)
                .ok_or("Revision unavailable.")?;
            Document {
                text: history.read(&id, commit)?,
                exists: revision.kind != "missing",
            }
        } else {
            let mut text = request.text.clone();
            if doc.text.contains("\r\n") && !doc.text.replace("\r\n", "").contains('\n') {
                text = text.replace("\r\n", "\n").replace('\n', "\r\n");
            }
            Document { text, exists: true }
        };
        text_io::validate(&next.text)?;
        Ok(Review {
            id,
            tip: versions.into_iter().next().map(|r| r.id),
            entry,
            doc,
            next,
            history,
        })
    }

    pub(crate) fn agent_file_save(&self, request: &Change) -> Result<FileState, String> {
        let Review {
            id,
            tip,
            entry,
            doc,
            next,
            history,
        } = self.review_file(request)?;
        if doc == next {
            return Err("No changes to save.".into());
        }
        let kind = if !doc.exists {
            "missing"
        } else if tip.is_none() {
            "baseline"
        } else {
            "external"
        };
        // A recoverable version of the current bytes must exist before replacing them.
        #[cfg(target_os = "macos")]
        recovery::verify(self, &request.owner, &entry)?;
        let prior = history.record_at(&id, &doc.text, kind, Some(tip.as_deref()))?;
        #[cfg(target_os = "macos")]
        recovery::remember(self, &request.owner, &entry, &history)?;
        #[cfg(target_os = "macos")]
        recovery::verify(self, &request.owner, &entry)?;
        let action = if !next.exists {
            "missing"
        } else if request.commit.is_some() {
            "restore"
        } else {
            "edit"
        };
        text_io::publish(&entry.path, &doc, &next, || {
            #[cfg(target_os = "macos")]
            recovery::verify(self, &request.owner, &entry)?;
            history
                .record_at(&id, &next.text, action, Some(Some(&prior)))
                .map(|_| ())
        })?;
        Ok(FileState {
            revision: entry.revision(&next),
            text: next.text,
            exists: next.exists,
            history: history.list(&id)?,
        })
    }
}

pub(crate) struct Change {
    pub owner: String,
    pub key: String,
    pub revision: String,
    pub text: String,
    pub commit: Option<String>,
}

pub(crate) struct Review {
    id: String,
    tip: Option<String>,
    entry: Entry,
    doc: Document,
    next: Document,
    history: History,
}

impl Review {
    pub(crate) fn diff(&self) -> Result<String, String> {
        let diff = self.history.diff(&self.doc.text, &self.next.text)?;
        let header = match (self.doc.exists, self.next.exists) {
            (false, true) => "Create file\n",
            (true, false) => "Remove file\n",
            _ => "",
        };
        Ok(format!("{header}{diff}"))
    }
}
