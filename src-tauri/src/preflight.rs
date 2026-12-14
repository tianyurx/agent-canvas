//! Read-only tool evidence for a specific, currently open Conductor route.
//! IPC accepts only indexed identities and revisions. Names and fixed scope
//! labels plus optional normalized rule hints cross the boundary. No user paths, hashes, arguments or lock contents.
mod apm;
use crate::{
    agent_files::trusted_dir,
    detail,
    discovery::{uuid, Engine},
    extensions::{self, Inventory, Item},
    handoff,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
};

const STALE: &str =
    "This route changed or its workspace is unavailable. Refresh and check the destination again.";
const MAX_CHECKS: usize = 256;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    source: String,
    source_revision: String,
    route: String,
    target: Option<String>,
    target_revision: Option<String>,
}
struct Endpoint {
    host: &'static str,
    root: PathBuf,
}
fn endpoints(engine: &Engine, req: &Request) -> Result<(Endpoint, Endpoint), String> {
    let mut conn = engine.db().map_err(|_| STALE)?;
    let tx = conn.transaction().map_err(|_| STALE)?;
    let (_, projection) = handoff::route_sql(&tx);
    let mut sql = tx
        .prepare(&format!(
            "SELECT w.id,w.workspace_path,s.agent_type,{projection} {}",
            handoff::OPEN_CHAT
        ))
        .map_err(|_| STALE)?;
    let mut resolve = |id: &str, revision: &str| -> Result<Endpoint, String> {
        let cid = engine
            .chat_id(id)
            .filter(|cid| id.strip_prefix("s:") == Some(*cid))
            .ok_or(STALE)?;
        let (workspace, path, provider, current): (String, String, String, String) = sql
            .query_row([cid], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    handoff::route_revision(row, 3)?,
                ))
            })
            .map_err(|_| STALE)?;
        let root = PathBuf::from(path);
        if !uuid(&workspace)
            || current != revision
            || root.parent().is_none()
            || root == engine.home
            || !trusted_dir(&root)
        {
            return Err(STALE.into());
        }
        let host = match provider.trim().to_ascii_lowercase().as_str() {
            "claude" => "claude",
            "codex" => "codex",
            _ => return Err("Tool checks support Claude and Codex sessions.".into()),
        };
        Ok(Endpoint { host, root })
    };
    let from = resolve(&req.source, &req.source_revision)?;
    let to = match (
        req.route.as_str(),
        req.target.as_deref(),
        req.target_revision.as_deref(),
    ) {
        ("another", Some(t), Some(revision)) if t != req.source => resolve(t, revision)?,
        ("same", None, None) | ("import", None, None)
            if req.route == "same" || from.host == "claude" =>
        {
            Endpoint {
                root: from.root.clone(),
                host: if from.host == "codex" {
                    "claude"
                } else {
                    "codex"
                },
            }
        }
        _ => return Err(STALE.into()),
    };
    Ok((from, to))
}

#[derive(Default)]
struct Need {
    observed: bool,
    project: bool,
    declared: bool,
    location: Option<&'static str>,
    digest: Option<String>,
    ambiguous: bool,
}
#[derive(Default)]
struct Checks(BTreeMap<(&'static str, String), Need>);
impl Checks {
    fn add(&mut self, kind: &'static str, name: &str) -> &mut Need {
        self.0.entry((kind, name.into())).or_default()
    }
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    from: &'static str,
    to: &'static str,
    history: &'static str,
    lock: &'static str,
    issues: BTreeSet<&'static str>,
    truncated: bool,
    rows: Vec<Comparison>,
}
#[derive(Serialize, Debug)]
struct Comparison {
    kind: &'static str,
    name: String,
    observed: bool,
    expected: bool,
    status: &'static str,
    sources: BTreeSet<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skill: Option<SkillPair>,
}

#[derive(Serialize, Debug)]
struct SkillPair {
    source: SkillFile,
    target: SkillFile,
}
#[derive(Serialize, Debug)]
struct SkillFile {
    path: String,
    order: Option<extensions::OrderRule>,
}

// Do not guess precedence between multiple declarations or reconstruct
// hidden category names. All roots here are fixed inventory labels.
fn skill_file(rows: &[&Item]) -> Option<SkillFile> {
    let [row] = rows else { return None };
    if !usable(row) || row.nested || row.fingerprint.is_none() {
        return None;
    }
    let root = row.source.trim_end_matches(" (legacy)");
    Some(SkillFile {
        path: format!("{root}/{}/SKILL.md", row.name),
        order: row.order,
    })
}

fn relevant(host: &str, item_host: &str) -> bool {
    item_host == host || (host == "codex" && item_host == "shared")
}
fn usable(item: &Item) -> bool {
    item.parent.is_none()
        && item.source != "$CODEX_HOME/plugins/cache"
        && !matches!(item.state, "unknown" | "disabled")
}
struct Index<'a> {
    items: BTreeMap<(&'static str, String), Vec<&'a Item>>,
    issues: BTreeSet<&'static str>,
}
impl<'a> Index<'a> {
    fn new(host: &str, user: &'a Inventory, workspace: &'a Inventory) -> Self {
        let mut items = BTreeMap::<_, Vec<_>>::new();
        let mut issues = BTreeSet::new();
        for scope in [workspace, user] {
            for input in scope
                .sources
                .iter()
                .filter(|s| relevant(host, s.host) && matches!(s.status, "partial" | "unavailable"))
            {
                issues.insert(input.label);
            }
            for row in scope.items.iter().filter(|r| relevant(host, r.host)) {
                items
                    .entry((row.kind, row.name.clone()))
                    .or_default()
                    .push(row)
            }
        }
        Self { items, issues }
    }
    fn incomplete(&self, kind: &str, project: bool) -> bool {
        self.issues.iter().any(|label| {
            if project && !label.starts_with("./") {
                return false;
            }
            if label.contains("/skills") {
                return kind == "skill";
            }
            if label.ends_with("/cache") {
                return true;
            }
            if label.ends_with("/installed_plugins.json") {
                return kind == "plugin";
            }
            if label.ends_with(".mcp.json") || label.ends_with(".claude.json") {
                return kind == "mcp";
            }
            kind != "skill"
        })
    }
}

fn status(need: &Need, from: &[&Item], to: &[&Item], partial: bool) -> &'static str {
    if need.ambiguous {
        return "conflict";
    }
    let declared: Vec<_> = to.iter().copied().filter(|row| usable(row)).collect();
    if to.iter().any(|i| i.state == "disabled") {
        return if declared.is_empty() {
            "disabled"
        } else {
            "conflict"
        };
    }
    if to.iter().any(|i| i.state == "unknown") {
        return "unknown";
    }
    if declared.is_empty() {
        return if partial {
            "unknown"
        } else if !to.is_empty() {
            "cached"
        } else {
            "missing"
        };
    }
    if need.project
        && !declared.iter().any(|i| {
            need.location
                .map_or_else(|| i.source.starts_with("./"), |path| i.source == path)
        })
    {
        return if partial { "unknown" } else { "project" };
    }
    let target: BTreeSet<_> = declared
        .iter()
        .filter_map(|r| r.fingerprint.as_deref())
        .collect();
    let baseline: BTreeSet<_> = from
        .iter()
        .filter(|r| usable(r))
        .filter_map(|r| r.fingerprint.as_deref())
        .chain(need.digest.as_deref())
        .collect();
    if target.len() > 1 || baseline.len() > 1 {
        return "conflict";
    }
    if !target.is_empty() && !baseline.is_empty() {
        return if target == baseline {
            "match"
        } else {
            "different"
        };
    }
    if declared
        .iter()
        .filter_map(|i| i.transport)
        .collect::<BTreeSet<_>>()
        .len()
        > 1
    {
        return "conflict";
    }
    if declared
        .iter()
        .all(|i| i.kind == "plugin" && i.state == "present")
    {
        return "installed";
    }
    "found"
}

pub(crate) fn check(engine: &Engine, req: &Request) -> Result<Report, String> {
    let (from, to) = endpoints(engine, req)?;
    let mut checks = Checks::default();
    let history = match detail::recent_usage(engine, &req.source) {
        Ok((calls, more)) => {
            for call in calls {
                checks.add(call.kind, &call.name).observed = true
            }
            if more {
                "partial"
            } else {
                "read"
            }
        }
        Err(_) => "unavailable",
    };
    let lock = apm::inspect(&to.root, to.host, &mut checks);
    let user = extensions::handoff_inventory(engine);
    let source = extensions::workspace_inventory(&from.root);
    let target = (to.root != from.root).then(|| extensions::workspace_inventory(&to.root));
    let left = Index::new(from.host, &user, &source);
    let right = Index::new(to.host, &user, target.as_ref().unwrap_or(&source));
    // Keep possible source declarations separate from actual calls. The
    // optional picker lets the user add dependencies absent from recent events.
    for ((kind, name), items) in &left.items {
        if items.iter().any(|item| usable(item)) {
            checks.add(kind, name);
        }
    }
    let mut rows = Vec::new();
    for (key, need) in checks.0 {
        let before = left.items.get(&key).map(Vec::as_slice).unwrap_or_default();
        let after = right.items.get(&key).map(Vec::as_slice).unwrap_or_default();
        let status = status(&need, before, after, right.incomplete(key.0, need.project));
        let skill = if key.0 == "skill"
            && status == "different"
            && !left.incomplete("skill", false)
            && !right.incomplete("skill", false)
        {
            skill_file(before)
                .zip(skill_file(after))
                .map(|(source, target)| SkillPair { source, target })
        } else {
            None
        };
        rows.push(Comparison {
            kind: key.0,
            name: key.1,
            observed: need.observed,
            expected: need.declared || need.project,
            status,
            skill,
            sources: after.iter().map(|row| row.source).collect(),
        });
    }
    rows.sort_by_key(|r| {
        (
            !(r.observed || r.expected),
            matches!(r.status, "match" | "found"),
        )
    });
    let truncated = rows.len() > MAX_CHECKS;
    rows.truncate(MAX_CHECKS);
    // A project may have moved, closed or changed provider while files were read.
    endpoints(engine, req)?;
    Ok(Report {
        from: from.host,
        to: to.host,
        history,
        lock,
        issues: left.issues.union(&right.issues).copied().collect(),
        truncated,
        rows,
    })
}

// A manual diagnostic for one indexed session. No chat ID, name, path,
// credential or argument leaves this process.
pub(crate) fn diagnostic() -> serde_json::Value {
    let mut engine = Engine::new();
    let snapshot = engine.scan_with_chat_history(false, false, false);
    let Some(agent) = snapshot.agents.into_iter().find(|a| {
        !a.history
            && a.kind == "session"
            && a.route_revision.is_some()
            && matches!(a.provider.to_ascii_lowercase().as_str(), "claude" | "codex")
    }) else {
        return serde_json::json!({"available":false});
    };
    let req = Request {
        source: agent.id,
        source_revision: agent.route_revision.unwrap_or_default(),
        route: "same".into(),
        target: None,
        target_revision: None,
    };
    let Ok(report) = check(&engine, &req) else {
        return serde_json::json!({"available":true,"checked":false});
    };
    let mut counts = BTreeMap::new();
    for row in report.rows.iter().filter(|r| r.observed || r.expected) {
        *counts.entry(row.status).or_insert(0usize) += 1;
    }
    serde_json::json!({"available":true,"checked":true,"history":report.history,"lock":report.lock,"issues":report.issues.len(),"truncated":report.truncated,"counts":counts})
}
