//! Public agent projects on GitHub, read when the person opens the online library.
//! Only search words and repository names are sent, without an account or token.
//! Everything that comes back is untrusted text. Nothing is installed or run.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const FRESH: Duration = Duration::from_secs(30 * 60);
const MAX_ROLE: u64 = 64_000;
const MAX_FILES: usize = 49;
type Res<T> = Result<T, String>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Project {
    repo: String,
    about: String,
    stars: u64,
    license: String,
    updated: String,
    created: String,
}
#[derive(Debug, PartialEq, Serialize)]
pub struct Found {
    at: i64,
    projects: Vec<Project>,
    /// Why GitHub could not be read just now. The list is then from `at`, or incomplete.
    problem: String,
}
#[derive(Debug, PartialEq, Serialize)]
pub struct Package {
    root: String,
    agents: Vec<String>,
    others: usize,
}
#[derive(Debug, Serialize)]
pub struct Contents {
    project: Project,
    commit: String,
    packages: Vec<Package>,
    roles: Vec<String>,
    /// GitHub listed only a part of a very large project.
    partial: bool,
}
#[derive(Debug, Serialize)]
pub struct File {
    path: String,
    text: String,
}

/// The two GitHub hosts. A test library may name a stand-in on this computer.
fn host(raw: bool) -> String {
    if let Ok(test) = std::env::var("CANVAS_GITHUB_TEST") {
        if test.starts_with("http://127.0.0.1:") {
            return test + if raw { "/raw" } else { "/api" };
        }
    }
    if raw {
        "https://raw.githubusercontent.com".into()
    } else {
        "https://api.github.com".into()
    }
}
const OFFLINE: &str = "GitHub could not be reached. Check the connection and try again.";
// Shared unauthenticated transport for public catalogs. Callers construct the URLs.
pub(super) fn public_response(
    url: &str,
    limit: &str,
    seconds: &str,
    offline: &str,
) -> Res<(u16, String)> {
    let curl = crate::runtime::curl().ok_or(offline)?;
    let scheme = if url.starts_with("https:") {
        "=https"
    } else {
        "=http"
    };
    // `-q` ignores the person's own curl settings, so no saved credentials are used.
    let out = Command::new(curl)
        .args([
            "-qsS",
            "--proto",
            scheme,
            "--connect-timeout",
            "10",
            "--max-time",
            seconds,
        ])
        .args([
            "--max-filesize",
            limit,
            "-A",
            "agent-canvas",
            "-w",
            "\n%{http_code}",
        ])
        .arg(url)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| offline)?;
    if !out.status.success() {
        return Err(offline.into());
    }
    let mut text = String::from_utf8(out.stdout).map_err(|_| "This file is not text.")?;
    let (body, code) = text.rsplit_once('\n').ok_or(offline)?;
    let status = code.parse().map_err(|_| offline)?;
    text.truncate(body.len());
    Ok((status, text))
}
fn get(url: &str, limit: &str) -> Res<String> {
    let (code, body) = public_response(url, limit, "30", OFFLINE)?;
    match code {
        200 => Ok(body),
        403 | 429 => Err(
            "GitHub limits how often anyone can look without an account. Try again in a few minutes."
                .into(),
        ),
        404 => Err("This project was not found on GitHub.".into()),
        _ => Err(OFFLINE.into()),
    }
}
fn api(path: &str) -> Res<Value> {
    serde_json::from_str(&get(&(host(false) + path), "20000000")?)
        .map_err(|_| "GitHub sent something unexpected.".into())
}
pub(super) fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~/".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
fn project(v: &Value) -> Option<Project> {
    let word = |k: &str, max: usize| -> String {
        v[k].as_str()
            .unwrap_or("")
            .chars()
            .filter(|c| !c.is_control())
            .take(max)
            .collect()
    };
    let repo = word("full_name", 200);
    named(&repo).then(|| Project {
        about: word("description", 300),
        stars: v["stargazers_count"].as_u64().unwrap_or(0),
        license: v["license"]["spdx_id"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(60)
            .collect(),
        updated: word("pushed_at", 10),
        created: word("created_at", 10),
        repo,
    })
}
fn named(repo: &str) -> bool {
    let part = |p: &str| {
        (1..=100).contains(&p.len())
            && p != "."
            && p != ".."
            && p.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    repo.split_once('/')
        .is_some_and(|(a, b)| part(a) && part(b))
}

/// `kind` is roles, systems, new or search.
pub fn search(kind: &str, query: &str, again: bool) -> Res<Found> {
    static SEEN: OnceLock<Mutex<HashMap<String, (Instant, i64, Vec<Project>)>>> = OnceLock::new();
    let words: String = query
        .chars()
        .filter(|c| c.is_alphanumeric() || " -_.".contains(*c))
        .take(80)
        .collect();
    let words = words.trim();
    let recent = (chrono::Utc::now() - chrono::Duration::days(90)).format("%Y-%m-%d");
    let searches: Vec<String> = match kind {
        "roles" => ["claude-code-subagents", "subagents", "codex-subagents"]
            .iter()
            .map(|t| format!("topic:{t}"))
            .collect(),
        "systems" => vec![
            "topic:multi-agent".into(),
            "topic:agent-orchestration".into(),
        ],
        "new" => vec![
            format!("topic:ai-agents created:>{recent}"),
            format!("topic:agent-skills created:>{recent}"),
        ],
        "search" if !words.is_empty() => {
            // Plain topics are narrowed to agents. A project name is searched as typed.
            let more = if words.contains('-') || words.to_lowercase().contains("agent") {
                ""
            } else {
                " agent"
            };
            vec![format!("{words}{more} in:name,description,topics")]
        }
        _ => return Err("Type something to look for.".into()),
    };
    let key = format!("{kind}:{words}");
    let seen = SEEN.get_or_init(Mutex::default);
    if let (false, Ok(seen)) = (again, seen.lock()) {
        if let Some((when, at, projects)) = seen.get(&key) {
            if when.elapsed() < FRESH {
                return Ok(Found {
                    at: *at,
                    projects: projects.clone(),
                    problem: String::new(),
                });
            }
        }
    }
    let (mut projects, mut problem): (Vec<Project>, String) = (vec![], String::new());
    for q in searches {
        let found = match api(&format!(
            "/search/repositories?q={}&sort=stars&order=desc&per_page=30",
            encode(&(q + " archived:false"))
        )) {
            Ok(found) => found,
            Err(e) => {
                problem = e;
                break;
            }
        };
        for p in found["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(project)
        {
            if !projects.iter().any(|x| x.repo == p.repo) {
                projects.push(p);
            }
        }
    }
    projects.sort_by_key(|p| std::cmp::Reverse(p.stars));
    projects.truncate(40);
    let at = crate::workflow_store::now() as i64;
    if !problem.is_empty() {
        // An earlier full list with its time is more useful than an error.
        if let Some((_, at, projects)) = seen.lock().ok().and_then(|s| s.get(&key).cloned()) {
            return Ok(Found {
                at,
                projects,
                problem,
            });
        }
        if projects.is_empty() {
            return Err(problem);
        }
        return Ok(Found {
            at,
            projects,
            problem,
        });
    }
    if let Ok(mut seen) = seen.lock() {
        if seen.len() > 100 {
            seen.clear();
        }
        seen.insert(key, (Instant::now(), at, projects.clone()));
    }
    Ok(Found {
        at,
        projects,
        problem,
    })
}

fn role_files(paths: &[String]) -> Vec<String> {
    const FOLDERS: [&str; 7] = [
        "agents",
        "agent",
        "subagents",
        "categories",
        "roles",
        "personas",
        "experts",
    ];
    const OTHER: [&str; 9] = [
        "readme",
        "changelog",
        "contributing",
        "license",
        "skill",
        "agents",
        "claude",
        "index",
        "security",
    ];
    let all: Vec<(&String, Vec<String>)> = paths
        .iter()
        .filter(|p| p.ends_with(".md"))
        .map(|p| {
            (
                p,
                p.to_lowercase()
                    .split('/')
                    .map(String::from)
                    .collect::<Vec<_>>(),
            )
        })
        .filter(|(_, parts)| {
            let name = parts.last().map_or("", |n| n.trim_end_matches(".md"));
            let name = name.split('.').next().unwrap_or("");
            parts.len() > 1 && !OTHER.contains(&name)
        })
        .collect();
    let inside: Vec<String> = all
        .iter()
        .filter(|(_, p)| {
            p[..p.len() - 1]
                .iter()
                .any(|f| FOLDERS.contains(&f.as_str()))
        })
        .map(|(p, _)| (*p).clone())
        .collect();
    let mut out = if inside.is_empty() {
        all.iter()
            .filter(|(_, p)| {
                !p[0].starts_with('.')
                    && !p[..p.len() - 1]
                        .iter()
                        .any(|f| f == "docs" || f == "examples")
            })
            .map(|(p, _)| (*p).clone())
            .collect()
    } else {
        inside
    };
    out.sort();
    out.truncate(1500);
    out
}

pub fn contents(repo: &str) -> Res<Contents> {
    if !named(repo) {
        return Err("This project was not found on GitHub.".into());
    }
    let project =
        project(&api(&format!("/repos/{repo}"))?).ok_or("This project was not found on GitHub.")?;
    let head = api(&format!("/repos/{}/commits?per_page=1", project.repo))?;
    let commit = head[0]["sha"].as_str().unwrap_or("").to_string();
    if !sha(&commit) {
        return Err("GitHub sent something unexpected.".into());
    }
    let tree = api(&format!(
        "/repos/{}/git/trees/{commit}?recursive=1",
        project.repo
    ))?;
    let paths: Vec<String> = tree["tree"]
        .as_array()
        .into_iter()
        .flatten()
        // Ordinary files only. A link could point anywhere.
        .filter(|e| e["type"] == "blob" && e["mode"] != "120000")
        .filter(|e| e["size"].as_u64().unwrap_or(0) <= MAX_ROLE)
        .filter_map(|e| e["path"].as_str())
        .filter(|p| safe(p))
        .map(String::from)
        .collect();
    let mut packages: Vec<Package> = paths
        .iter()
        .filter(|p| *p == "COMPANY.md" || p.ends_with("/COMPANY.md"))
        .map(|p| {
            let root = p.trim_end_matches("COMPANY.md").to_string();
            let inside = paths.iter().filter(|p| p.starts_with(&root));
            let agents: Vec<String> = inside
                .clone()
                .filter(|p| {
                    let parts: Vec<&str> = p[root.len()..].split('/').collect();
                    matches!(parts[..], ["agents", _, "AGENTS.md"])
                })
                .cloned()
                .collect();
            Package {
                others: inside.count().saturating_sub(agents.len() + 1),
                root,
                agents,
            }
        })
        .filter(|p| !p.agents.is_empty())
        .collect();
    packages.sort_by(|a, b| a.root.cmp(&b.root));
    let roles = if packages.is_empty() {
        role_files(&paths)
    } else {
        vec![]
    };
    Ok(Contents {
        project,
        commit,
        packages,
        roles,
        partial: tree["truncated"] == true,
    })
}
fn sha(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn safe(path: &str) -> bool {
    path.len() <= 300
        && !path.chars().any(|c| c.is_control() || c == '\\')
        && !path
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
}
pub fn files(repo: &str, commit: &str, paths: &[String]) -> Res<Vec<File>> {
    if !named(repo) || !sha(commit) || paths.len() > MAX_FILES || !paths.iter().all(|p| safe(p)) {
        return Err(format!("Choose up to {MAX_FILES} files from one project."));
    }
    let read = |path: &String| -> Res<File> {
        let url = format!("{}/{repo}/{commit}/{}", host(true), encode(path));
        Ok(File {
            text: get(&url, &MAX_ROLE.to_string())?,
            path: path.clone(),
        })
    };
    let mut out = vec![];
    for group in paths.chunks(8) {
        let done: Vec<Res<File>> = std::thread::scope(|s| {
            let jobs: Vec<_> = group.iter().map(|p| s.spawn(move || read(p))).collect();
            jobs.into_iter()
                .map(|j| {
                    j.join()
                        .unwrap_or_else(|_| Err("This file could not be read.".into()))
                })
                .collect()
        });
        for f in done {
            out.push(f?);
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase", deny_unknown_fields)]
pub enum Ask {
    Search {
        kind: String,
        query: String,
        again: bool,
    },
    Contents {
        repo: String,
    },
    Files {
        repo: String,
        commit: String,
        paths: Vec<String>,
    },
}
pub fn answer(ask: Ask) -> Res<Value> {
    let shown = match ask {
        Ask::Search { kind, query, again } => json!(search(&kind, &query, again)?),
        Ask::Contents { repo } => json!(contents(&repo)?),
        Ask::Files {
            repo,
            commit,
            paths,
        } => json!(files(&repo, &commit, &paths)?),
    };
    Ok(shown)
}
#[tauri::command(async)]
pub fn workflow_online(request: Ask) -> Res<Value> {
    answer(request)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn list(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|p| p.to_string()).collect()
    }
    #[test]
    fn finds_role_files_and_ignores_the_rest() {
        assert_eq!(
            role_files(&list(&[
                "README.md",
                "AGENTS.md",
                "agents/critic.md",
                "agents/README.md",
                "agents/README.zh.md",
                "docs/guide.md",
                "src/agents/a.ts",
                ".claude/agents/reviewer.md",
            ])),
            [".claude/agents/reviewer.md", "agents/critic.md"]
        );
        assert_eq!(
            role_files(&list(&[
                "engineering/api.md",
                "docs/x.md",
                ".github/y.md",
                "top.md"
            ])),
            ["engineering/api.md"]
        );
    }
    #[test]
    fn refuses_names_and_paths_that_leave_the_project() {
        for bad in ["a", "a/b/c", "../b", "a/..", "a b/c", "a/b?x=1", "a/b#", ""] {
            assert!(!named(bad), "{bad}");
        }
        assert!(named("paperclipai/companies"));
        for bad in ["../x", "/x", "a//b", "a\\b", "a/./b", "a\nb"] {
            assert!(!safe(bad), "{bad}");
        }
        let commit = "a".repeat(40);
        assert!(files("a/b", "main", &[]).is_err());
        assert!(files("a/b", &commit, &list(&["../x"])).is_err());
        assert!(files("a/b", &commit, &vec!["x.md".into(); MAX_FILES + 1]).is_err());
        assert_eq!(encode("a b/ü?#&%"), "a%20b/%C3%BC%3F%23%26%25");
    }
}
