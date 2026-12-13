//! Project evidence already present in an indexed activity page. No network,
//! filesystem enumeration, destination metadata or transcript text in IPC.
use crate::discovery::{Engine, Snapshot};
use serde::Serialize;
use std::collections::HashSet;
use tauri::Url;

const MAX_SOURCES: usize = 6;
const MAX_ITEMS: usize = 12;
const IMAGE: &[&str] = &["png", "jpg", "jpeg", "webp", "gif"];

#[derive(Debug, Serialize)]
pub(crate) struct ObservedArtifact {
    pub address: String,
    pub at: i64,
    pub kind: &'static str,
}

#[derive(Serialize)]
pub(crate) struct Source {
    pub id: String,
    pub items: Vec<ObservedArtifact>,
}

pub(crate) fn sources(engine: &Engine, ids: Vec<String>) -> Result<Vec<Source>, String> {
    if ids.len() > MAX_SOURCES {
        return Err("Check up to six artifact sources at once.".into());
    }
    let mut seen = HashSet::new();
    let mut groups = Vec::new();
    for id in ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        if let Some(items) = for_id(engine, &id) {
            groups.push(Source { id, items });
        }
    }
    Ok(groups)
}

/// Count only. Use the ordinary source projector, six at a time, for the
/// newest 36 sessions and 12 children in Conductor or standalone data.
pub(crate) fn summary(engine: &Engine, snapshot: &Snapshot) -> serde_json::Value {
    let conductor: HashSet<_> = snapshot
        .spaces
        .iter()
        .filter(|w| w.source == "conductor")
        .map(|w| &w.id)
        .collect();
    let mut recent: Vec<_> = snapshot
        .agents
        .iter()
        .filter(|a| conductor.is_empty() || conductor.contains(&a.space))
        .collect();
    recent.sort_by_key(|a| std::cmp::Reverse(a.updated));
    let mut counts = std::collections::HashMap::new();
    let (mut sampled, mut with_links, mut write_links) = (0, 0, 0);
    let ordered = recent
        .iter()
        .filter(|row| row.kind != "child")
        .take(36)
        .chain(recent.iter().filter(|row| row.kind == "child").take(12))
        .collect::<Vec<_>>();
    for batch in ordered.chunks(MAX_SOURCES) {
        let ids = batch.iter().map(|a| a.id.clone()).collect();
        for source in sources(engine, ids).unwrap_or_default() {
            sampled += 1;
            with_links += usize::from(!source.items.is_empty());
            for item in source.items {
                write_links += usize::from(item.kind == "output");
                *counts.entry(item.address).or_insert(0) += 1;
            }
        }
    }
    let local_images = counts.keys().filter(|a| absolute(a) && image(a)).count();
    let local_pages = counts.keys().filter(|a| absolute(a) && !image(a)).count();
    serde_json::json!({
        "sampled":sampled,
        "with_links":with_links,
        "local_images":local_images,
        "local_pages":local_pages,
        "web_links":counts.len()-local_images-local_pages,
        "shared":counts.values().filter(|&&v| v > 1).count(),
        "write_links":write_links
    })
}

pub(crate) fn observed_image(engine: &Engine, id: &str, address: &str) -> bool {
    absolute(address)
        && image(address)
        && for_id(engine, id).is_some_and(|items| items.iter().any(|i| i.address == address))
}

fn for_id(engine: &Engine, id: &str) -> Option<Vec<ObservedArtifact>> {
    let events = engine.artifact_activity(id)?;
    let mut items = Vec::new();
    for row in events.iter().rev() {
        if row.error {
            continue;
        }
        if row.kind == "assistant" {
            references(&mut items, &row.text, row.at, row.cwd.as_deref());
        }
        for path in &row.written {
            if let Some(address) = local(path, row.cwd.as_deref()) {
                add(&mut items, address, row.at, "output");
            }
        }
    }
    Some(items)
}

pub(crate) fn reply_artifacts(text: &str, at: i64) -> Vec<ObservedArtifact> {
    let mut items = vec![];
    references(&mut items, text, at, None);
    items
}

fn add(items: &mut Vec<ObservedArtifact>, address: String, at: i64, kind: &'static str) {
    if let Some(previous) = items.iter_mut().find(|i| i.address == address) {
        // Keep the timestamp of a recorded write when it is also linked in a reply.
        if kind == "output" && previous.kind != "output" {
            previous.kind = kind;
            previous.at = at;
        }
    } else if items.len() < MAX_ITEMS {
        items.push(ObservedArtifact { address, at, kind });
    }
}

fn image(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| IMAGE.iter().any(|s| ext.eq_ignore_ascii_case(s)))
}
fn supported(path: &str) -> bool {
    image(path)
        || path.rsplit_once('.').is_some_and(|(_, ext)| {
            ext.eq_ignore_ascii_case("htm") || ext.eq_ignore_ascii_case("html")
        })
}

fn absolute(path: &str) -> bool {
    path.starts_with('/')
        || matches!(path.as_bytes(), [drive,b':',b'/',..] if drive.is_ascii_alphabetic())
}

fn unsafe_text(text: &str) -> bool {
    text.is_empty()
        || text.len() > 4096
        || text.ends_with('…')
        || text.contains(['?', '#'])
        || text.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn local(path: &str, cwd: Option<&str>) -> Option<String> {
    if unsafe_text(path) || !supported(path) {
        return None;
    }
    let mut path = path.replace('\\', "/");
    if !absolute(&path) {
        let base = cwd?.replace('\\', "/");
        if !absolute(&base) || path.starts_with('~') || path.contains(':') {
            return None;
        }
        path = format!(
            "{}/{}",
            base.trim_end_matches('/'),
            path.strip_prefix("./").unwrap_or(&path)
        );
    }
    if unsafe_text(&path) || path.contains("//") {
        return None;
    }
    let bare = path.strip_prefix('/').unwrap_or_else(|| &path[3..]);
    if bare.contains(':')
        || bare.split('/').any(|s| {
            (s.starts_with('.') && s != ".context")
                || s.ends_with([' ', '.'])
                || s.contains(['*', '{', '}', '[', ']'])
        })
    {
        return None;
    }
    Some(path)
}

fn decode(text: &str) -> Option<String> {
    let mut bytes = text.bytes();
    let mut decoded = vec![];
    while let Some(byte) = bytes.next() {
        if byte != b'%' {
            decoded.push(byte);
            continue;
        }
        let hi = (bytes.next()? as char).to_digit(16)?;
        let lo = (bytes.next()? as char).to_digit(16)?;
        let value = (hi * 16 + lo) as u8;
        if matches!(value, b'/' | b'\\') {
            return None;
        }
        decoded.push(value);
    }
    String::from_utf8(decoded).ok()
}

fn preview_context(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    lower.split(|c: char| !c.is_ascii_alphabetic()).any(|word| {
        matches!(
            word,
            "deploy"
                | "deployed"
                | "deployment"
                | "preview"
                | "website"
                | "site"
                | "live"
                | "staging"
                | "production"
                | "demo"
                | "published"
                | "hosted"
        )
    }) || [
        "预览",
        "網站",
        "网站",
        "页面",
        "上线",
        "部署",
        "已发布",
        "演示",
        "网页",
        "站点",
    ]
    .iter()
    .any(|word| lower.contains(word))
}

fn web(text: &str, preview: bool) -> Option<String> {
    if unsafe_text(text) || text.contains(['\\', '@']) {
        return None;
    }
    let url = Url::parse(text).ok()?;
    if !matches!(url.scheme(), "https" | "http")
        || url.cannot_be_a_base()
        || url.as_str().len() > 4096
    {
        return None;
    }
    let host = url.host_str()?.trim_end_matches('.');
    let path = decode(url.path())?.to_ascii_lowercase();
    if unsafe_text(&path)
        || host.starts_with("docs.")
        || host.starts_with("developer.")
        || [
            "github.com",
            "githubusercontent.com",
            "gitlab.com",
            "stackoverflow.com",
            "wikipedia.org",
            "npmjs.com",
            "crates.io",
            "docs.rs",
        ]
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")))
        || path.split('/').any(|part| {
            matches!(
                part,
                "docs"
                    | "wiki"
                    | "api"
                    | "oauth"
                    | "login"
                    | "signin"
                    | "auth"
                    | "token"
                    | "reset"
                    | "invite"
                    | "password"
                    | "authorize"
            ) || part.contains("secret")
                || part.contains("token=")
                || part.contains("signature=")
                || part.len() > 64
        })
    {
        return None;
    }
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]") || host.ends_with(".localhost");
    let hosted = [".github.io", ".vercel.app", ".netlify.app", ".pages.dev"]
        .iter()
        .any(|suffix| host.ends_with(suffix));
    (preview || local || hosted || supported(&path)).then(|| url.to_string())
}

fn candidate(
    items: &mut Vec<ObservedArtifact>,
    text: &str,
    at: i64,
    cwd: Option<&str>,
    preview: bool,
) {
    let text = text.trim().trim_matches(['<', '>']);
    if unsafe_text(text) {
        return;
    }
    let address = if text
        .get(..7)
        .is_some_and(|v| v.eq_ignore_ascii_case("http://"))
        || text
            .get(..8)
            .is_some_and(|v| v.eq_ignore_ascii_case("https://"))
    {
        web(text, preview)
    } else {
        let text = text
            .strip_prefix("file:///")
            .map(|v| {
                if v.as_bytes().get(1) == Some(&b':') {
                    v
                } else {
                    &text[7..]
                }
            })
            .unwrap_or(text);
        decode(text).and_then(|v| local(&v, cwd))
    };
    if let Some(address) = address {
        add(items, address, at, "reference")
    }
}

// A space or parenthesis can belong to the actual filename. Quoted Markdown
// titles are labels, and never form part of a destination.
fn markdown_target(tail: &str) -> Option<(&str, &str)> {
    let mut depth = 0;
    for (n, c) in tail.char_indices() {
        match c {
            '(' => depth += 1,
            ')' if depth == 0 => {
                let mut value = tail[..n].trim();
                for (quote, start) in [('"', " \""), ('\'', " '")] {
                    if let Some((path, _)) =
                        value.strip_suffix(quote).and_then(|v| v.rsplit_once(start))
                    {
                        value = path;
                        break;
                    }
                }
                return Some((value, &tail[n + 1..]));
            }
            ')' => depth -= 1,
            _ => {}
        }
    }
    None
}

fn references(items: &mut Vec<ObservedArtifact>, text: &str, at: i64, cwd: Option<&str>) {
    let mut fence = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        let mut rest = line;
        while !rest.is_empty() {
            let Some((index, marker)) = rest
                .char_indices()
                .find(|(n, c)| *c == '`' || (*c == ']' && rest[*n..].starts_with("](")))
            else {
                prose(items, rest, at, cwd);
                break;
            };
            let before = &rest[..index];
            prose(items, before, at, cwd);
            let parsed = if marker == '`' {
                rest[index + 1..].split_once('`')
            } else {
                markdown_target(&rest[index + 2..])
            };
            let Some((target, after)) = parsed else { break };
            // Only resolve a relative code span when it looks like a path,
            // e.g. ./out/home.html. A shell command is never a relative path.
            let base = if marker == '`'
                && !target.starts_with("./")
                && target.contains(char::is_whitespace)
            {
                None
            } else {
                cwd
            };
            candidate(items, target, at, base, preview_context(before));
            rest = after;
        }
    }
}

fn prose(items: &mut Vec<ObservedArtifact>, text: &str, at: i64, cwd: Option<&str>) {
    let preview = preview_context(text);
    for token in
        text.split(|c: char| c.is_whitespace() || "，。；：、！？《》「」（）【】<>".contains(c))
    {
        let raw = token
            .trim_start_matches(['(', '[', '\'', '"'])
            .trim_end_matches([')', ']', '.', ',', ';', '\'', '"']);
        if absolute(raw)
            || raw.starts_with("./")
            || raw.starts_with(".context/")
            || raw.contains("://")
            || raw.as_bytes().get(1) == Some(&b':')
        {
            candidate(items, raw, at, cwd, preview);
        }
    }
}
