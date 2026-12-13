//! Only the destination lock's project-scoped records are relevant. No
//! subprocess, interpolation, registry lookup or file path from the lock.
use super::Checks;
use crate::extensions::{identifier, plugin_id};
use serde::Deserialize;
use std::{collections::HashMap, io::ErrorKind, path::Path};

const LIMIT: u64 = 512 * 1024;

#[derive(Deserialize)]
struct Lock {
    lockfile_version: String,
    #[serde(default)]
    deployments: Vec<Deployment>,
    #[serde(default)]
    dependencies: Vec<Dependency>,
    #[serde(default)]
    mcp_target_servers: HashMap<String, Vec<String>>,
}
#[derive(Deserialize)]
struct Deployment {
    kind: String,
    target: String,
    scope: String,
    runtime: Option<String>,
    value: String,
    content_hash: Option<String>,
}
#[derive(Deserialize)]
struct Dependency {
    native_plugin: Option<Native>,
    #[serde(default)]
    native_declared: Vec<String>,
}
#[derive(Deserialize)]
struct Native {
    name: String,
    marketplace: Market,
}
#[derive(Deserialize)]
struct Market {
    name: String,
}

fn parse(text: &str) -> Option<Lock> {
    let mut budget = serde_saphyr::Budget::default();
    budget.max_aliases = 0;
    budget.max_anchors = 0;
    budget.max_depth = 24;
    budget.max_documents = 1;
    budget.max_events = 32_000;
    budget.max_nodes = 24_000;
    budget.max_total_scalar_bytes = LIMIT as usize;
    budget.max_inclusion_depth = 0;
    let mut options = serde_saphyr::Options::default();
    options.reject_unsupported_tags = true;
    options.budget = Some(budget);
    let parsed: Lock = serde_saphyr::from_str_with_options(text, options).ok()?;
    (parsed.lockfile_version == "4").then_some(parsed)
}

pub(super) fn inspect(root: &Path, host: &str, checks: &mut Checks) -> &'static str {
    let mut budget = LIMIT;
    let text = match crate::schedules::read(&root.join("apm.lock.yaml"), LIMIT, &mut budget) {
        Err(err) if err.kind() == ErrorKind::NotFound => return "absent",
        Err(_) => return "unavailable",
        Ok(text) => text,
    };
    let Some(lock) = parse(&text) else {
        return "unavailable";
    };
    let mut partial = false;
    for record in lock.deployments {
        if record.scope != "project" {
            continue;
        }
        if record.target == "mcp" && record.kind == "uri" && record.runtime.as_deref() == Some(host)
        {
            if identifier(&record.value) {
                checks.add("mcp", &record.value).project = true;
            } else {
                partial = true
            }
        }
        if record.target != host
            || record.kind != "project-relative"
            || !record.value.ends_with("/SKILL.md")
        {
            continue;
        }
        let prefix = if host == "claude" {
            ".claude/skills/"
        } else {
            ".agents/skills/"
        };
        let Some(name) = record
            .value
            .strip_prefix(prefix)
            .and_then(|p| p.strip_suffix("/SKILL.md"))
            .filter(|name| identifier(name))
        else {
            partial = true;
            continue;
        };
        let item = checks.add("skill", name);
        item.project = true;
        item.location = Some(if host == "claude" {
            "./.claude/skills"
        } else {
            "./.agents/skills"
        });
        if let Some(hash) = record.content_hash {
            let Some(sha) = hash
                .strip_prefix("sha256:")
                .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            else {
                partial = true;
                continue;
            };
            if item.digest.is_some() {
                item.ambiguous = true
            }
            item.digest = Some(sha.to_ascii_lowercase());
        }
    }
    // Target lists don't establish project scope on their own.
    if let Some(servers) = lock.mcp_target_servers.get(host) {
        for name in servers {
            if identifier(name) {
                checks.add("mcp", name).declared = true
            } else {
                partial = true
            }
        }
    }
    for dep in lock.dependencies {
        if !dep.native_declared.iter().any(|t| t == host) {
            continue;
        }
        if let Some(plugin) = dep.native_plugin {
            let full = format!("{}@{}", plugin.name, plugin.marketplace.name);
            if identifier(&plugin.name) && identifier(&plugin.marketplace.name) && plugin_id(&full)
            {
                checks.add("plugin", &full).project = true;
            } else {
                partial = true
            }
        } else {
            partial = true
        }
    }
    if partial {
        "partial"
    } else {
        "read"
    }
}
