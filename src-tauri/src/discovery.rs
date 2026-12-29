mod client_activity;
mod codex_activity;
mod codex_index;
mod names;
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};

#[derive(Clone, Default, Serialize)]
pub struct Space {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<i64>,
    pub name: String,
    #[serde(rename = "directoryName", skip_serializing_if = "Option::is_none")]
    pub directory_name: Option<String>,
    pub project: String,
    pub branch: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(rename = "repoLabel", skip_serializing_if = "Option::is_none")]
    pub repo_label: Option<String>,
    /// One Conductor project. Several projects can share a repository, so a permission for a
    /// project is tied to this and not to `repository`.
    #[serde(rename = "projectKey", skip_serializing_if = "Option::is_none")]
    pub project_key: Option<String>,
    // Retained from the last complete Conductor read. Display only.
    #[serde(skip_serializing_if = "is_false")]
    pub stale: bool,
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Clone, Default, Serialize)]
pub struct Agent {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<i64>,
    pub space: String,
    pub parent: Option<String>,
    // Attached chats have independent histories and are not delegated agents.
    #[serde(rename = "sideOf", skip_serializing_if = "Option::is_none")]
    pub side_of: Option<String>,
    pub provider: String,
    pub title: String,
    #[serde(rename = "previousTitle", skip_serializing_if = "Option::is_none")]
    pub previous_title: Option<String>,
    #[serde(rename = "taskHint", skip_serializing_if = "Option::is_none")]
    pub task_hint: Option<String>,
    #[serde(rename = "spawnName", skip_serializing_if = "Option::is_none")]
    pub spawn_name: Option<String>,
    pub status: String,
    pub model: String,
    pub updated: i64,
    pub sid: String,
    pub kind: String,
    pub total: Option<i64>,
    #[serde(rename = "estimateUsd", skip_serializing_if = "Option::is_none")]
    pub estimate_usd: Option<f64>,
    pub context: Option<f64>,
    pub linked: bool,
    pub history: bool,
    #[serde(rename = "routeRevision", skip_serializing_if = "Option::is_none")]
    pub route_revision: Option<String>,
    // A stale row never carries a route revision or a chat mapping, so it
    // cannot be sent to, handed off to, or used to authorize file access.
    #[serde(skip_serializing_if = "is_false")]
    pub stale: bool,
}

#[derive(Default, Serialize)]
pub struct Snapshot {
    /// Requests from chats that wait for the person. Set by the window's own scan only.
    #[serde(rename = "deskWaiting", skip_serializing_if = "Option::is_none")]
    pub desk_waiting: Option<usize>,
    /// Passes in force, so the window can show that one is on.
    #[serde(rename = "deskPasses", skip_serializing_if = "Option::is_none")]
    pub desk_passes: Option<usize>,
    #[serde(rename = "artifactDiscovery")]
    pub artifact_discovery: bool,
    #[serde(rename = "ambiguousLogs", skip_serializing_if = "Option::is_none")]
    pub ambiguous_logs: Option<usize>,
    pub spaces: Vec<Space>,
    pub agents: Vec<Agent>,
    pub relations: Vec<crate::relations::Relation>,
    pub warning: Option<String>,
    pub scanned: i64,
}

#[derive(Default)]
pub struct Engine {
    pub(crate) file_owners: HashMap<String, crate::agent_files::Owner>,
    pub home: PathBuf,
    pub codex_home: Option<PathBuf>,
    pub files: HashMap<String, PathBuf>,
    pub sessions: HashMap<String, String>,
    names: names::Names,
    tool_index: crate::tool_links::ToolIndex,
    meta: HashMap<PathBuf, (i64, Value)>,
    headers: HashMap<PathBuf, (Stamp, Header)>,
    conductor_view: Option<ConductorView>,
}

// The last complete Conductor read, bound to its scope and database file.
struct ConductorView {
    key: ConductorKey,
    spaces: Vec<Space>,
    agents: Vec<Agent>,
    seen: HashSet<String>,
}

#[derive(PartialEq, Clone, Debug)]
struct ConductorKey {
    history: bool,
    identity: (u64, u64),
    access: (bool, u32, u32, u32),
}

const CONDUCTOR_STALE: &str = "Conductor could not be refreshed. Showing the last loaded Conductor chats as stale. Sending and handoff stay disabled until a refresh succeeds.";
const CONDUCTOR_UNAVAILABLE: &str =
    "Conductor unavailable. Use the standalone filter or create a managed agent.";

#[derive(PartialEq)]
pub(crate) struct Stamp {
    identity: Option<(u64, u64)>,
    modified: std::time::SystemTime,
    length: u64,
}

impl Stamp {
    pub(crate) fn read(path: &Path) -> Option<Self> {
        let m = path.symlink_metadata().ok()?;
        m.is_file().then_some(())?;
        Some(Self {
            identity: crate::tool_links::identity(&m),
            modified: m.modified().ok()?,
            length: m.len(),
        })
    }
    pub(crate) fn millis(&self) -> Option<i64> {
        self.modified
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_millis()
            .try_into()
            .ok()
    }
}

pub(crate) fn standalone_id(provider: &str, sid: &str) -> String {
    format!("l:{provider}:{sid}")
}

// A repeated native ID has no reliable winner, even if only one file is recent.
fn unique<T>(index: &mut HashMap<String, Option<T>>, key: String, value: T) {
    index
        .entry(key)
        .and_modify(|v| *v = None)
        .or_insert(Some(value));
}

fn entries(path: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|d| d.file_type().is_ok_and(|t| !t.is_symlink()))
        .map(|d| d.path())
}
fn file_created(meta: &fs::Metadata) -> Option<i64> {
    Some(
        meta.created()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_millis() as i64,
    )
}
fn created_at(value: &str) -> Option<i64> {
    let at = millis(value);
    (at > 0).then_some(at)
}
fn mtime(path: &Path) -> i64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|x| x.duration_since(UNIX_EPOCH).ok())
        .map(|x| x.as_millis() as i64)
        .unwrap_or_default()
}
pub fn millis(s: &str) -> i64 {
    DateTime::parse_from_rfc3339(s)
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}
pub fn string(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().to_string()
}
fn basename(s: &str) -> String {
    Path::new(s)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}
pub fn uuid(s: &str) -> bool {
    s.len() == 36 && uuid::Uuid::parse_str(s).is_ok()
}
const RECENT_MS: i64 = 90_000;
fn fallback_status(now: i64, updated: i64) -> String {
    if now - updated < RECENT_MS {
        "recent"
    } else {
        "quiet"
    }
    .into()
}
pub(crate) fn line_header(file: &fs::File) -> Option<Value> {
    let mut data = Vec::new();
    BufReader::new(file)
        .take(2048 * 1024)
        .read_until(b'\n', &mut data)
        .ok()?;
    serde_json::from_slice(&data).ok()
}
#[derive(Clone, Default)]
struct Header {
    // Bound to the same file identity, size and modification time as this header.
    activity: std::sync::OnceLock<Option<(String, i64)>>,
    paginated: bool,
    history_base: Option<String>,
    side_of: Option<String>,
    id: String,
    created: Option<i64>,
    parent: String,
    root: String,
    title: String,
    spawn_name: Option<String>,
    project: String,
    child: bool,
}
// Paginated Codex logs can omit the originating tool call. Use only the
// named worker's own route segment, never inherited messages or file paths.
fn spawn_name(meta: &Value, sub: &Value) -> Option<String> {
    let path = sub
        .get("agent_path")
        .or_else(|| meta.get("agent_path"))?
        .as_str()?;
    if !sub.is_object() || meta.get("agent_path").is_some_and(|v| v != path) {
        return None;
    }
    let parts = path.strip_prefix("/root/")?;
    if parts.len() > 512
        || !parts.split('/').all(|s| {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
        })
    {
        return None;
    }
    let leaf = parts.rsplit('/').next()?;
    let lower = leaf.to_ascii_lowercase();
    if !(2..=60).contains(&leaf.chars().count())
        || !leaf.chars().any(char::is_alphabetic)
        || uuid(leaf)
        || [
            "password", "secret", "token", "api_key", "apikey", "api-key", "sk-", "ghp_", "密钥",
            "密码", "令牌",
        ]
        .iter()
        .any(|k| lower.contains(k))
    {
        return None;
    }
    Some(leaf.into())
}

fn header(file: &fs::File) -> Option<Header> {
    let v = line_header(file)?;
    if v["type"] != "session_meta" {
        return None;
    }
    let m = &v["payload"];
    let sub = &m["source"]["subagent"]["thread_spawn"];
    let id = string(m, "id");
    if !uuid(&id) {
        return None;
    }
    let parent = sub["parent_thread_id"]
        .as_str()
        .or(m["parent_thread_id"].as_str())
        .unwrap_or("")
        .into();
    Some(Header {
        activity: Default::default(),
        paginated: m["history_mode"] == "paginated",
        history_base: m["history_base"]["thread_id"].as_str().map(str::to_owned),
        // history_base can point to a different ancestor after a fork.
        // The attached chat belongs to the direct fork source.
        side_of: m["forked_from_id"]
            .as_str()
            .filter(|p| m["attached_thread"] == true && uuid(p) && **p != id)
            .map(str::to_owned),
        created: created_at(&string(m, "timestamp"))
            .or_else(|| created_at(&string(&v, "timestamp"))),
        id,
        parent,
        root: string(m, "session_id"),
        spawn_name: spawn_name(m, sub),
        title: sub["agent_nickname"]
            .as_str()
            .or(m["agent_nickname"].as_str())
            .unwrap_or("")
            .into(),
        project: basename(&string(m, "cwd")),
        child: m["thread_source"] == "subagent" || m["source"]["subagent"].is_object(),
    })
}

pub(crate) fn matches_rollout(file: &fs::File, sid: &str) -> bool {
    checked_rollout(file, sid).is_ok()
}

pub(crate) fn checked_rollout(file: &fs::File, sid: &str) -> std::io::Result<Option<String>> {
    header(file)
        .filter(|h| h.id == sid)
        .map(|h| h.side_of)
        .ok_or_else(|| std::io::Error::other("Codex session changed. Refresh sessions."))
}

impl Engine {
    pub(crate) fn rollout_id(&self, file: &Path) -> Option<&str> {
        self.headers.get(file).map(|(_, h)| h.id.as_str())
    }
    pub fn new() -> Self {
        Self {
            codex_home: std::env::var_os("CODEX_HOME").map(PathBuf::from),
            home: std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                .or_else(|| std::env::var_os("HOME"))
                .map(PathBuf::from)
                .unwrap_or_default(),
            ..Self::default()
        }
    }
    fn db_path(&self) -> PathBuf {
        self.home
            .join("Library/Application Support/com.conductor.app/conductor.db")
    }
    pub fn db(&self) -> rusqlite::Result<Connection> {
        if !cfg!(any(target_os = "macos", test)) || !self.home.is_absolute() {
            return Err(rusqlite::Error::InvalidPath(self.home.clone()));
        }
        let con = Connection::open_with_flags(
            self.db_path(),
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        con.busy_timeout(Duration::from_millis(350))?;
        con.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")?;
        Ok(con)
    }
    // The file and its directory, as seen now. Any change of identity, owner or
    // mode means a retained view no longer describes what this user may read.
    fn conductor_key(&self, history: bool) -> Option<ConductorKey> {
        let path = self.db_path();
        let file = path.symlink_metadata().ok().filter(|m| m.is_file())?;
        let dir = path
            .parent()?
            .symlink_metadata()
            .ok()
            .filter(|m| m.is_dir())?;
        Some(ConductorKey {
            history,
            identity: crate::tool_links::identity(&file)?,
            access: access(&file, &dir),
        })
    }
    fn conductor(&self, history: bool) -> rusqlite::Result<(Snapshot, HashSet<String>)> {
        let mut con = self.db()?;
        read_conductor(&mut con, history, || {})
    }
    // Publish a Conductor view only after a complete read. On failure, show the
    // last complete view for the same file and scope as stale, never as live.
    fn refresh_conductor(&mut self, history: bool) -> (Snapshot, HashSet<String>, bool) {
        let before = self.conductor_key(history);
        match self.conductor(history) {
            Ok((out, seen)) => {
                let after = self.conductor_key(history);
                self.conductor_view =
                    before
                        .filter(|key| after.as_ref() == Some(key))
                        .map(|key| ConductorView {
                            key,
                            spaces: out.spaces.clone(),
                            agents: out.agents.clone(),
                            seen: seen.clone(),
                        });
                (out, seen, false)
            }
            Err(_) => {
                let view = self.conductor_view.take().filter(|view| {
                    before.as_ref() == Some(&view.key)
                        && self.conductor_key(history).as_ref() == Some(&view.key)
                });
                let Some(view) = view else {
                    let fallback = Snapshot {
                        warning: Some(CONDUCTOR_UNAVAILABLE.into()),
                        ..Default::default()
                    };
                    return (fallback, HashSet::new(), false);
                };
                let out = Snapshot {
                    warning: Some(CONDUCTOR_STALE.into()),
                    spaces: view
                        .spaces
                        .iter()
                        .cloned()
                        .map(|mut s| {
                            s.stale = true;
                            s
                        })
                        .collect(),
                    agents: view
                        .agents
                        .iter()
                        .cloned()
                        .map(|mut a| {
                            a.stale = true;
                            a.route_revision = None;
                            a
                        })
                        .collect(),
                    ..Default::default()
                };
                let seen = view.seen.clone();
                self.conductor_view = Some(view);
                (out, seen, true)
            }
        }
    }
}

#[cfg(unix)]
fn access(file: &fs::Metadata, dir: &fs::Metadata) -> (bool, u32, u32, u32) {
    use std::os::unix::fs::MetadataExt;
    (
        file.permissions().readonly(),
        file.mode(),
        dir.mode(),
        file.uid(),
    )
}

#[cfg(not(unix))]
fn access(file: &fs::Metadata, dir: &fs::Metadata) -> (bool, u32, u32, u32) {
    (
        file.permissions().readonly(),
        0,
        u32::from(dir.permissions().readonly()),
        0,
    )
}

const CONDUCTOR_TABLES: [&str; 5] = [
    "workspaces",
    "sessions",
    "projects",
    "project_repositories",
    "repos",
];

// Columns as recorded in the schema this transaction reads. Only a complete,
// successful schema read may report an optional column as missing.
struct Schema(HashMap<&'static str, HashSet<String>>);

impl Schema {
    fn read(db: &Connection) -> rusqlite::Result<Self> {
        // Step a real read first. It opens the read snapshot (WAL) or takes the
        // shared lock (rollback journal) that holds this schema until commit.
        db.query_row("SELECT count(*) FROM main.sqlite_schema", [], |r| {
            r.get::<_, i64>(0)
        })?;
        let mut columns = db.prepare("SELECT name FROM pragma_table_xinfo(?1, 'main')")?;
        let mut tables = HashMap::new();
        for table in CONDUCTOR_TABLES {
            let mut names = HashSet::new();
            let mut rows = columns.query([table])?;
            while let Some(row) = rows.next()? {
                names.insert(row.get::<_, String>(0)?.to_ascii_lowercase());
            }
            tables.insert(table, names);
        }
        Ok(Self(tables))
    }
    fn has(&self, table: &str, column: &str) -> bool {
        self.0.get(table).is_some_and(|c| c.contains(column))
    }
    fn optional(&self, table: &str, column: &str, expr: &'static str) -> &'static str {
        if self.has(table, column) {
            expr
        } else {
            "NULL"
        }
    }
}

// One short deferred read transaction on the caller's read-only connection.
// Every row is read and every error propagates before commit. No other files
// are touched while the transaction is open.
pub(crate) fn read_conductor(
    con: &mut Connection,
    history: bool,
    after_schema: impl FnOnce(),
) -> rusqlite::Result<(Snapshot, HashSet<String>)> {
    let tx = con.transaction_with_behavior(TransactionBehavior::Deferred)?;
    let schema = Schema::read(&tx)?;
    after_schema();
    let result = read_rows(&tx, &schema, history)?;
    tx.commit()?;
    Ok(result)
}

fn read_rows(
    con: &Connection,
    schema: &Schema,
    history: bool,
) -> rusqlite::Result<(Snapshot, HashSet<String>)> {
    {
        let mut seen = HashSet::new();
        let mut out = Snapshot::default();
        // Older schemas have no detached marker or repository mapping. A
        // multi-repository project cannot identify one branch owner reliably.
        let detached = schema.optional("workspaces", "branch_detached", "w.branch_detached");
        let detached = if detached == "NULL" { "0" } else { detached };
        let route = crate::handoff::route_projection(detached);
        let label = schema.optional("workspaces", "workspace_name", "w.workspace_name");
        let session_created = schema.optional("sessions", "created_at", "s.created_at");
        let space_created = schema.optional("workspaces", "created_at", "w.created_at");
        let cost = schema.optional("sessions", "estimated_cost_usd", "s.estimated_cost_usd");
        let alias = schema.optional("projects", "alias_name", "p.alias_name");
        let repositories_mapped = schema.has("project_repositories", "project_id")
            && schema.has("project_repositories", "repository_id")
            && schema.has("repos", "id");
        // Repository-backed projects may have neither a project display name nor a storage name.
        let mut repo_name = if repositories_mapped
            && schema.has("repos", "display_name")
            && schema.has("repos", "name")
        {
            Some(con.prepare(
                "SELECT min(coalesce(nullif(trim(r.display_name), ''), r.name))
             FROM project_repositories pr LEFT JOIN repos r ON r.id=pr.repository_id
             WHERE pr.project_id=?1 HAVING count(*)=1",
            )?)
        } else {
            None
        };
        let mut origin = if repositories_mapped && schema.has("repos", "remote_url") {
            Some(con.prepare(
                "SELECT min(r.remote_url) FROM project_repositories pr
                 LEFT JOIN repos r ON r.id=pr.repository_id WHERE pr.project_id=?1
                 HAVING count(*)=1 AND length(CAST(min(r.remote_url) AS BLOB)) <= 512",
            )?)
        } else {
            None
        };
        let mut repositories = HashMap::new();
        let mut query=con.prepare(&format!("SELECT w.id,w.directory_name,coalesce(nullif(trim({alias}),''),nullif(trim(p.display_name),''),p.storage_name,''),coalesce(CASE WHEN {detached} THEN '' ELSE w.branch END,''), w.state,
         s.id,s.claude_session_id,s.agent_type,s.status,s.title,s.model,s.updated_at,s.created_by_session_id,
         s.total_tokens,s.context_used_percent,s.closed_at IS NOT NULL OR coalesce(s.is_hidden,0)=1,w.project_id,{route},{label},{session_created},{space_created},{cost}
         FROM workspaces w LEFT JOIN projects p ON p.id=w.project_id LEFT JOIN sessions s ON w.id=s.workspace_id
         WHERE w.hosting_server_url IS NULL AND w.workspace_path IS NOT NULL ORDER BY s.updated_at DESC, w.id"))?;
        let mut listed = HashSet::new();
        let mut rows = query.query([])?;
        while let Some(r) = rows.next()? {
            let get = |i: usize| -> rusqlite::Result<String> {
                Ok(r.get::<_, Option<String>>(i)?.unwrap_or_default())
            };
            let space = r.get::<_, String>(0)?;
            let cid = get(5)?;
            let sid = get(6)?;
            if !sid.is_empty() {
                seen.insert(standalone_id(&get(7)?.to_ascii_lowercase(), &sid));
            }
            let archived = get(4)? == "archived";
            if !(get(4)? == "ready" || (history && archived)) {
                continue;
            }
            if listed.insert(space.clone()) {
                let project_id = get(16)?;
                let (repository, repo_label) = match repositories.get(&project_id) {
                    Some(known) => Clone::clone(known),
                    None => {
                        let found = if project_id.trim().is_empty() {
                            (None, None)
                        } else {
                            // Derive identity from plain supported origins. Never expose raw URLs.
                            // A failed lookup fails the whole read; it is not a missing origin.
                            let url = match origin.as_mut() {
                                Some(query) => query
                                    .query_row([&project_id], |row| row.get::<_, Option<String>>(0))
                                    .optional()?
                                    .flatten(),
                                None => None,
                            };
                            match url.and_then(|url| crate::forge::origin(&url)) {
                                Some((key, label)) => (Some(key), Some(label)),
                                None => {
                                    let hash = crate::agent_files::digest(project_id.as_bytes());
                                    (Some(format!("project:{hash}")), None)
                                }
                            }
                        };
                        repositories.insert(project_id.clone(), found.clone());
                        found
                    }
                };
                let directory = get(1)?;
                let name = names::clean(&get(18)?).unwrap_or_else(|| directory.clone());
                let project = match names::clean(&get(2)?) {
                    Some(project) => project,
                    None => {
                        let label = match repo_name.as_mut() {
                            Some(query) => query
                                .query_row([&project_id], |r| r.get::<_, Option<String>>(0))
                                .optional()?
                                .flatten(),
                            None => None,
                        };
                        label.and_then(|l| names::clean(&l)).unwrap_or_default()
                    }
                };
                out.spaces.push(Space {
                    id: space.clone(),
                    created: created_at(&get(20)?),
                    directory_name: (name != directory).then_some(directory),
                    name,
                    project,
                    branch: get(3)?,
                    source: "conductor".into(),
                    repository,
                    repo_label,
                    project_key: (!project_id.trim().is_empty()).then(|| crate::agent_files::digest(project_id.as_bytes())),
                    stale: false,
                });
            }
            let hidden = archived || r.get::<_, bool>(15)?;
            if cid.is_empty() || (hidden && !history) {
                continue;
            }
            let title = get(9)?;
            out.agents.push(Agent {
                id: format!("s:{cid}"),
                side_of: None,
                space,
                provider: get(7)?.to_ascii_lowercase(),
                kind: "session".into(),
                status: if hidden { "archived".into() } else { get(8)? },
                history: hidden,
                route_revision: Some(crate::handoff::route_revision(r, 17)?),
                previous_title: None,
                task_hint: None,
                spawn_name: None,
                title: names::clean(&title).unwrap_or_default(),
                model: get(10)?,
                created: created_at(&get(19)?),
                updated: millis(&get(11)?),
                sid,
                parent: r.get::<_, Option<String>>(12)?.map(|p| format!("s:{p}")),
                total: r.get(13)?,
                estimate_usd: r
                    .get::<_, Option<f64>>(21)?
                    .filter(|n| n.is_finite() && *n >= 0.0),
                context: r.get(14)?,
                linked: false,
                stale: false,
            });
        }
        Ok((out, seen))
    }
}

impl Engine {
    fn claude_children(&mut self, root: &Agent, p: &Path, now: i64, out: &mut Vec<Agent>) -> usize {
        let base = p.with_extension("").join("subagents");
        let mut candidates = HashMap::new();
        let mut dirs = vec![base.clone()];
        dirs.extend(entries(&base.join("workflows")).filter(|p| p.is_dir()));
        for file in dirs
            .iter()
            .flat_map(|d| entries(d))
            .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        {
            let Some(short) = file
                .file_stem()
                .and_then(|s| s.to_str())
                .and_then(|s| s.strip_prefix("agent-"))
            else {
                continue;
            };
            if !short.is_empty() && file.is_file() {
                unique(&mut candidates, short.to_owned(), file);
            }
        }
        let mut conflicts = 0;
        for (short, file) in candidates {
            let Some(file) = file else {
                conflicts += 1;
                continue;
            };
            let short = short.as_str();
            let key = format!("{}:{short}", root.id);
            let meta = file.with_extension("meta.json");
            let stamp = mtime(&meta);
            let entry = self.meta.entry(meta.clone()).or_insert((-1, Value::Null));
            if stamp != entry.0 {
                let value = if stamp > 0
                    && meta
                        .symlink_metadata()
                        .is_ok_and(|s| s.is_file() && s.len() < 256 * 1024)
                {
                    fs::read(&meta)
                        .ok()
                        .and_then(|b| serde_json::from_slice(&b).ok())
                        .unwrap_or_default()
                } else {
                    Value::Null
                };
                *entry = (stamp, value);
            }
            let m = &entry.1;
            let Ok(metadata) = file.symlink_metadata() else {
                continue;
            };
            let updated = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|t| t.as_millis() as i64)
                .unwrap_or_default();
            let title = m["description"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or(m["agentType"].as_str())
                .unwrap_or(short);
            let parent = m["parentAgentId"]
                .as_str()
                .map(|id| format!("{}:{id}", root.id))
                .unwrap_or_else(|| root.id.clone());
            out.push(Agent {
                id: key.clone(),
                parent: Some(parent),
                space: root.space.clone(),
                sid: short.into(),
                provider: "claude".into(),
                kind: "child".into(),
                title: title.chars().take(160).collect(),
                model: string(m, "model"),
                created: file_created(&metadata),
                updated,
                history: root.history,
                linked: true,
                status: if m["finished"] == true {
                    "done".into()
                } else {
                    fallback_status(now, updated)
                },
                ..Agent::default()
            });
            self.files.insert(key, file);
        }
        conflicts
    }

    #[cfg(test)]
    pub fn scan(&mut self, history: bool, local: bool) -> Snapshot {
        self.scan_with_chat_history(history, local, false)
    }

    pub(crate) fn scan_with_chat_history(
        &mut self,
        history: bool,
        local: bool,
        older_chats: bool,
    ) -> Snapshot {
        let now = Utc::now().timestamp_millis();
        if !self.home.is_absolute() {
            return Snapshot {
                scanned: now,
                warning: Some("No valid home directory. Local discovery is unavailable.".into()),
                ..Default::default()
            };
        }
        let (mut out, seen, stale) = if cfg!(any(target_os = "macos", test)) {
            self.refresh_conductor(history)
        } else {
            (Snapshot::default(), HashSet::new(), false)
        };
        out.scanned = now;
        out.artifact_discovery = true;
        self.files.clear();
        self.sessions.clear();
        let mut index = HashMap::new();
        let mut standalone = Vec::new();
        let mut codex_children = Vec::new();
        let since = now - 48 * 3600 * 1000;
        let claude = self.home.join(".claude/projects");
        for dir in entries(&claude).filter(|p| p.is_dir()) {
            for f in entries(&dir).filter(|p| p.extension().is_some_and(|e| e == "jsonl")) {
                let sid = f
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string();
                if !uuid(&sid) || !f.is_file() {
                    continue;
                }
                let key = standalone_id("claude", &sid);
                if local && !seen.contains(&key) {
                    let date = mtime(&f);
                    if date >= since {
                        let dir_name = basename(&dir.to_string_lossy());
                        let name = dir_name
                            .rsplit('-')
                            .find(|s| !s.is_empty())
                            .unwrap_or("Claude Code");
                        let mut agent = standalone_agent("claude", &sid, name, date, now);
                        agent.created = f.symlink_metadata().ok().as_ref().and_then(file_created);
                        standalone.push(agent);
                    }
                }
                unique(&mut index, key, f);
            }
        }
        let codex = self
            .codex_home
            .clone()
            .unwrap_or_else(|| self.home.join(".codex"))
            .join("sessions");
        let mut previous = std::mem::take(&mut self.headers);
        let mut rollouts = std::collections::BTreeMap::<String, Vec<PathBuf>>::new();
        for f in entries(&codex)
            .flat_map(|p| entries(&p))
            .flat_map(|p| entries(&p))
            .flat_map(|p| entries(&p))
        {
            if !f
                .file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with("rollout-"))
                || f.extension().is_none_or(|s| s != "jsonl")
            {
                continue;
            }
            let Ok(meta) = f.symlink_metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let Ok(modified) = meta.modified() else {
                continue;
            };
            let stamp = Stamp {
                identity: crate::tool_links::identity(&meta),
                modified,
                length: meta.len(),
            };
            let h = match previous.remove(&f) {
                Some((old, h)) if old == stamp => h,
                _ => {
                    let Ok(file) = crate::detail::open_log(&f) else {
                        continue;
                    };
                    let Some(mut h) = header(&file) else { continue };
                    h.created = h.created.or_else(|| file_created(&meta));
                    h
                }
            };
            rollouts.entry(h.id.clone()).or_default().push(f.clone());
            self.headers.insert(f, (stamp, h));
        }
        let state_db = std::cell::OnceCell::new();
        for (sid, paths) in rollouts {
            let key = standalone_id("codex", &sid);
            let chosen = match paths.as_slice() {
                [only] => Some(only),
                _ => state_db
                    .get_or_init(|| codex_index::open(&codex.parent()?.join("state_5.sqlite")))
                    .as_ref()
                    .and_then(|db| codex_index::current_segment(db, &sid, &paths, &self.headers)),
            };
            index.insert(key.clone(), chosen.cloned());
            let Some((stamp, h)) = chosen.and_then(|p| self.headers.get(p)) else {
                continue;
            };
            let date = stamp.millis().unwrap_or_default();
            if h.child {
                if !seen.contains(&key) {
                    codex_children.push((h.clone(), date));
                }
            } else if local && !seen.contains(&key) && date >= since {
                let mut agent = standalone_agent("codex", &h.id, &h.project, date, now);
                agent.created = h.created;
                agent.side_of.clone_from(&h.side_of);
                standalone.push(agent);
            }
        }
        let mut conflicts = index.values().filter(|value| value.is_none()).count();
        standalone.retain(|a| matches!(index.get(&a.id), Some(Some(_))));
        // Native session IDs are scoped to a provider, surface and sometimes workspace.
        let mut local_files = HashMap::new();
        let mut older = Vec::new();
        let chat_since = if older_chats { 0 } else { since };
        if local {
            for (agent, file) in crate::antigravity::discover(&self.home, since, now)
                .into_iter()
                .chain(crate::muse::discover(&self.home, since, now))
                .chain(crate::vscode::discover(&self.home, chat_since, now))
                .chain(crate::copilot::discover(&self.home, chat_since, now))
            {
                if out
                    .agents
                    .iter()
                    .any(|a| a.provider.eq_ignore_ascii_case(&agent.provider) && a.sid == agent.sid)
                {
                    continue;
                }
                local_files.insert(agent.id.clone(), file);
                if agent.updated < since {
                    older.push(agent);
                } else {
                    standalone.push(agent);
                }
            }
        }
        standalone.sort_by_key(|a| std::cmp::Reverse(a.updated));
        standalone.truncate(60);
        // Older copies must never displace a recent root (or its handoff links).
        older.sort_by_key(|a| std::cmp::Reverse(a.updated));
        standalone.extend(older.into_iter().take(60));
        for (provider, name) in [
            ("claude", "Claude Code"),
            ("codex", "Codex"),
            ("antigravity", "Antigravity"),
            ("muse", "Muse Code"),
            ("vscode", "VS Code Chat"),
            ("copilot", "Copilot CLI"),
        ] {
            if standalone.iter().any(|s| s.provider == provider) {
                out.spaces.push(Space {
                    id: format!("local:{provider}"),
                    name: name.into(),
                    project: if older_chats && matches!(provider, "vscode" | "copilot") {
                        "Local · History"
                    } else {
                        "Local · 48h"
                    }
                    .into(),
                    source: provider.into(),
                    ..Default::default()
                });
            }
        }
        out.agents.extend(standalone);
        let root_ids: HashMap<_, _> = out
            .agents
            .iter()
            .map(|a| (a.id.clone(), a.space.clone()))
            .collect();
        let mut children = Vec::new();
        let mut codex_ids = HashMap::new();
        for a in &mut out.agents {
            // Only a live read may map a row to a sendable Conductor chat.
            if let Some(cid) = a.id.strip_prefix("s:").filter(|_| !a.stale) {
                self.sessions.insert(a.id.clone(), cid.to_string());
            }
            if let Some(ref parent) = a.parent {
                if parent == &a.id || root_ids.get(parent) != Some(&a.space) {
                    a.parent = None
                }
            }
            if a.stale {
                continue;
            }
            let key = standalone_id(&a.provider, &a.sid);
            if a.provider == "codex" && !a.sid.is_empty() && !matches!(index.get(&key), Some(None))
            {
                unique(
                    &mut codex_ids,
                    a.sid.clone(),
                    (a.id.clone(), a.space.clone(), a.history),
                );
            }
            if let Some(file) = local_files.remove(&a.id) {
                self.files.insert(a.id.clone(), file);
            } else if let Some(Some(file)) = index.get(&key) {
                a.linked = true;
                self.files.insert(a.id.clone(), file.clone());
                if a.provider == "claude" {
                    conflicts += self.claude_children(a, file, now, &mut children);
                }
            }
        }
        for (header, _) in &mut codex_children {
            if header.parent.is_empty() {
                header.parent.clone_from(&header.root);
            }
        }
        if conflicts > 0 {
            out.ambiguous_logs = Some(conflicts);
        }
        let mut pending: Vec<_> = codex_children
            .into_iter()
            .filter_map(|(h, date)| {
                let file = index.get(&standalone_id("codex", &h.id))?.as_ref()?;
                Some((h, date, file))
            })
            .collect();
        for _ in 0..20 {
            let old = pending.len();
            pending.retain(|(h, date, file)| {
                let Some(Some((parent, space, hist))) = codex_ids.get(&h.parent).cloned() else {
                    return true;
                };
                let id = format!("cx:{}", h.id);
                codex_ids.insert(h.id.clone(), Some((id.clone(), space.clone(), hist)));
                self.files.insert(id.clone(), (*file).clone());
                children.push(Agent {
                    id,
                    space,
                    provider: "codex".into(),
                    kind: "child".into(),
                    sid: h.id.clone(),
                    created: h.created,
                    parent: Some(parent),
                    spawn_name: h.spawn_name.clone(),
                    title: if h.title.is_empty() {
                        "Codex · Subagent".into()
                    } else {
                        h.title.clone()
                    },
                    status: fallback_status(now, *date),
                    updated: *date,
                    history: hist,
                    linked: true,
                    ..Default::default()
                });
                false
            });
            if pending.is_empty() || old == pending.len() {
                break;
            }
        }
        let ids: HashSet<_> = children.iter().map(|c| c.id.clone()).collect();
        for child in &mut children {
            if child
                .parent
                .as_ref()
                .is_some_and(|p| p == &child.id || (!ids.contains(p) && !root_ids.contains_key(p)))
            {
                child.parent = child.id.rsplit_once(':').map(|(base, _)| base.into());
            }
        }
        children.sort_by(|a, b| b.updated.cmp(&a.updated).then(a.id.cmp(&b.id)));
        out.agents.extend(children);
        // Only inspect linked, unambiguous logs after parent resolution. Conductor
        // owns the status of its own sessions, even when a local log also exists.
        if local {
            client_activity::apply(&self.home, &self.files, &mut out.agents, now);
        }
        let history_db = std::cell::OnceCell::new();
        for agent in &mut out.agents {
            if agent.provider != "codex"
                || agent.history
                || !(0..codex_activity::MAX_AGE).contains(&(now - agent.updated))
                || !matches!(agent.kind.as_str(), "local" | "child")
            {
                continue;
            }
            let Some(file) = self.files.get(&agent.id) else {
                continue;
            };
            let Some((stamp, header)) = self.headers.get(file) else {
                continue;
            };
            let work = header
                .activity
                .get_or_init(|| codex_activity::latest(file, stamp, &header.id));
            let Some((turn, at)) = work else { continue };
            let age = now - at;
            if (0..RECENT_MS).contains(&age)
                || ((RECENT_MS..codex_activity::MAX_AGE).contains(&age)
                    && history_db
                        .get_or_init(|| {
                            codex_index::open(&codex.parent()?.join("thread_history_1.sqlite"))
                        })
                        .as_ref()
                        .is_some_and(|db| {
                            codex_activity::still_open(db, &header.id, turn, stamp.length)
                        }))
            {
                agent.status = "working".into();
            }
        }
        self.names.apply(
            codex.parent().unwrap_or(&codex),
            &self.files,
            &mut out.agents,
        );
        // Children of retained rows inherit the stale marker. No route survives.
        let stale_spaces: HashSet<String> = out
            .spaces
            .iter()
            .filter(|s| s.stale)
            .map(|s| s.id.clone())
            .collect();
        for agent in &mut out.agents {
            if stale_spaces.contains(&agent.space) {
                agent.stale = true;
                agent.route_revision = None;
            }
        }
        // A failed read is not retried here, and relations never mix two snapshots.
        if !stale {
            if let Ok(db) = self.db() {
                out.relations = crate::relations::database_relations(&db, &out.spaces, &out.agents);
            }
        }
        out.relations
            .extend(self.tool_index.collect(&self.files, &out.agents));
        self.tool_index
            .apply_task_hints(&self.files, &mut out.agents);
        if local {
            let home = self
                .codex_home
                .clone()
                .unwrap_or_else(|| self.home.join(".codex"));
            out.relations.extend(crate::import_links::collect(
                &home,
                &self.files,
                &out.agents,
            ));
        }
        out.relations.sort_by(|a, b| {
            b.at.cmp(&a.at)
                .then_with(|| (&a.source, &a.target, &a.kind).cmp(&(&b.source, &b.target, &b.kind)))
        });
        // File access is authorized only by live rows.
        self.file_owners = if stale {
            crate::agent_files::owners(&Snapshot {
                spaces: out.spaces.iter().filter(|s| !s.stale).cloned().collect(),
                agents: out.agents.iter().filter(|a| !a.stale).cloned().collect(),
                ..Default::default()
            })
        } else {
            crate::agent_files::owners(&out)
        };
        out
    }
}
fn standalone_agent(provider: &str, sid: &str, name: &str, date: i64, now: i64) -> Agent {
    Agent {
        id: standalone_id(provider, sid),
        sid: sid.into(),
        provider: provider.into(),
        space: format!("local:{provider}"),
        title: format!("{} · {}", name, &sid[24..32]),
        updated: date,
        kind: "local".into(),
        status: fallback_status(now, date),
        ..Default::default()
    }
}
