//! Extra evidence is local to the A → B review. Normal detail responses still
//! omit private working directories and structured file-change records.
use super::{open_log, Detail, Engine};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub(crate) struct PageResponse {
    #[serde(flatten)]
    detail: Detail,
    #[serde(skip_serializing_if = "Option::is_none")]
    handoff: Option<Evidence>,
}

#[derive(Serialize)]
struct Evidence {
    root: Option<String>,
    writes: Vec<String>,
    limited: bool,
}

fn clean(path: &str) -> bool {
    !path.is_empty() && path.len() <= 4096 && !path.chars().any(char::is_control)
}

// Use the recorded session identity, never an arbitrary path from the caller.
// An initial cwd is a location hint, not the cwd of every later tool call.
fn source_root(engine: &Engine, id: &str) -> Option<String> {
    if let Ok(Some(path)) = engine.workspace(&format!("agent:{id}")) {
        return path.to_str().map(str::to_owned);
    }
    let path = engine.files.get(id)?;
    let sid = engine.rollout_id(path)?;
    let row = crate::discovery::line_header(&open_log(path).ok()?)?;
    let meta = &row["payload"];
    if row["type"] != "session_meta" || meta["id"].as_str() != Some(sid) {
        return None;
    }
    Some(meta["cwd"].as_str()?.to_owned())
}

fn project(mut detail: Detail, root: Option<String>, review: bool) -> PageResponse {
    let handoff = review.then(|| {
        let mut writes = Vec::new();
        let mut limited = false;
        for row in detail.events.iter().rev().filter(|row| !row.error) {
            for path in &row.written {
                if !clean(path) {
                    continue;
                }
                let mut address = Path::new(path).to_owned();
                if !address.is_absolute() {
                    // A known DB workspace may qualify Conductor changes.
                    // Never guess the current directory of a standalone patch.
                    let base = row.cwd.as_ref().or_else(|| {
                        if detail.source == "conductor" {
                            root.as_ref()
                        } else {
                            None
                        }
                    });
                    if let Some(dir) = base.filter(|v| Path::new(v).is_absolute()) {
                        address = Path::new(dir).join(address);
                    }
                }
                let Some(value) = address.to_str().filter(|v| clean(v)) else {
                    continue;
                };
                if writes.len() == 64 {
                    limited = true;
                    break;
                }
                if !writes.iter().any(|old| old == value) {
                    writes.push(value.to_owned());
                }
            }
        }
        let root = root
            .or_else(|| {
                detail.events.iter().find_map(|e| {
                    (e.kind == "assistant" && !e.error)
                        .then(|| e.cwd.clone())
                        .flatten()
                })
            })
            .filter(|v| clean(v) && Path::new(v).is_absolute());
        // Preserve an error boundary so an old answer cannot stand in for it.
        detail
            .events
            .retain(|e| matches!(e.kind, "assistant" | "user") || (e.kind == "system" && e.error));
        for e in &mut detail.events {
            if e.error {
                e.text.clear();
                e.report = None;
            }
        }
        Evidence {
            root,
            writes,
            limited,
        }
    });
    PageResponse { detail, handoff }
}

pub(crate) fn page(
    engine: &Engine,
    id: &str,
    before: Option<u64>,
    review: bool,
    inspector: bool,
) -> Result<PageResponse, String> {
    let detail = engine.detail_view(id, before, inspector && !review)?;
    let root = if review && (before.is_none() || detail.source == "conductor") {
        source_root(engine, id)
    } else {
        None
    };
    Ok(project(detail, root, review))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detail::activity;

    fn sample() -> Detail {
        let mut change = activity("tool", 2, "tool input", "patch", false);
        change.cwd = Some(std::env::temp_dir().to_str().unwrap().to_owned());
        change.written = vec!["docs/Plan.md".into(), "docs/Plan.md".into()];
        let mut failed = activity("result", 3, "not included", "", true);
        failed.written = vec!["failed.pdf".into()];
        Detail {
            events: vec![
                activity("user", 1, "goal", "", false),
                change,
                failed,
                activity("system", 4, "private error", "", true),
            ],
            before: Some(13),
            source: "codex",
            output: None,
            meter: None,
            warning: None,
        }
    }

    #[test]
    fn only_review_projects_structured_paths_and_never_tool_text() {
        let regular = serde_json::to_value(project(sample(), None, false)).unwrap();
        assert_eq!(regular, serde_json::to_value(sample()).unwrap());
        assert!(!regular.to_string().contains("Plan.md"));
        let review = serde_json::to_value(project(sample(), None, true)).unwrap();
        assert_eq!(review["before"], 13);
        assert_eq!(review["events"].as_array().unwrap().len(), 2);
        assert_eq!(review["events"][1]["error"], true);
        assert_eq!(
            review["handoff"]["writes"],
            serde_json::json!([std::env::temp_dir().join("docs/Plan.md")])
        );
        assert!(!["failed.pdf", "tool input", "private error"]
            .iter()
            .any(|s| review.to_string().contains(s)));
    }
}
