//! Project evidence already present in an indexed activity page. No network,
//! filesystem enumeration, remote metadata or transcript text in IPC.
use crate::code_editor::is_code_path;
use crate::discovery::{Engine, Snapshot};
use serde::Serialize;
use std::collections::HashSet;
use tauri::Url;

mod image_refs;

const MAX_SOURCES: usize = 6;
const MAX_ITEMS: usize = 12;
const MAX_CODE: usize = 8;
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
    focused_sources(engine, ids, None)
}

pub(crate) fn focused_sources(
    engine: &Engine,
    ids: Vec<String>,
    focused: Option<&str>,
) -> Result<Vec<Source>, String> {
    if ids.len() > MAX_SOURCES {
        return Err("Check up to six artifact sources at once.".into());
    }
    let mut seen = HashSet::new();
    let mut groups = Vec::new();
    for id in ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        if let Some(items) = for_id(engine, &id, focused == Some(id.as_str())) {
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
    let local_code = counts
        .keys()
        .filter(|a| absolute(a) && is_code_path(a))
        .count();
    let local_pages = counts
        .keys()
        .filter(|a| absolute(a) && !image(a) && !is_code_path(a))
        .count();
    serde_json::json!({
        "sampled":sampled,
        "with_links":with_links,
        "local_images":local_images,
        "local_pages":local_pages,
        "local_code":local_code,
        "web_links":counts.len()-local_images-local_pages-local_code,
        "shared":counts.values().filter(|&&v| v > 1).count(),
        "write_links":write_links
    })
}

pub(crate) fn observed_image(engine: &Engine, id: &str, address: &str) -> bool {
    absolute(address)
        && image(address)
        && for_id(engine, id, false).is_some_and(|items| items.iter().any(|i| i.address == address))
}

fn for_id(engine: &Engine, id: &str, focused: bool) -> Option<Vec<ObservedArtifact>> {
    let events = engine.artifact_activity(id, focused)?;
    let mut items = Artifacts::default();
    let workspace = events.workspace.as_deref();
    for (older, row) in events
        .recent
        .iter()
        .rev()
        .map(|r| (false, r))
        .chain(events.pages.iter().map(|r| (true, r)))
    {
        if row.error {
            continue;
        }
        let cwd = row.cwd.as_deref().or(workspace);
        items.pages_only = older;
        if row.kind == "assistant" {
            items.workspace_base = row.cwd.is_none() && workspace.is_some();
            items.resolve_context = focused && items.workspace_base;
            references(
                &mut items,
                row.report.as_deref().unwrap_or(&row.text),
                row.at,
                cwd,
            );
        }
        for path in &row.written {
            if let Some(address) = local(path, cwd, Origin::Write) {
                items.add(address, row.at, "output");
            }
        }
    }
    Some(items.rows)
}

// A Conductor reply can use paths relative to .context without recording a
// cwd. Only try this for an explicit, validated relative HTML reference. Never
// walk the workspace, execute commands or follow a symlink into another tree.
fn context_page(root: &str, address: &str) -> Option<String> {
    use std::{fs, io::ErrorKind, path::Path};
    let root = root.trim_end_matches('/');
    let relative = address.strip_prefix(root)?.strip_prefix('/')?;
    if root.is_empty()
        || relative.starts_with(".context/")
        || !relative.contains('/')
        || fs::symlink_metadata(address).err()?.kind() != ErrorKind::NotFound
    {
        return None;
    }
    let mut candidate = Path::new(root).join(".context");
    if !fs::symlink_metadata(&candidate).ok()?.is_dir() {
        return None;
    }
    for part in relative.split('/') {
        candidate.push(part);
        if fs::symlink_metadata(&candidate).ok()?.is_symlink() {
            return None;
        }
    }
    candidate
        .is_file()
        .then(|| format!("{root}/.context/{relative}"))
}

fn html(address: &str) -> bool {
    address
        .rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("htm") || ext.eq_ignore_ascii_case("html"))
}

pub(crate) fn managed_replies(replies: Vec<(String, i64)>) -> Vec<ObservedArtifact> {
    let mut items = Artifacts::default();
    for (text, at) in replies.into_iter().take(12) {
        if text.len() <= 48 * 1024 {
            references(&mut items, &text, at, None);
        }
    }
    items.rows
}

// A large code change must not evict a website or an image. Within the
// separate code allowance, retain successful writes ahead of references.
#[derive(Default)]
struct Artifacts {
    rows: Vec<ObservedArtifact>,
    code: usize,
    pages_only: bool,
    workspace_base: bool,
    image_probes: usize,
    resolve_context: bool,
    probes: usize,
}

impl Artifacts {
    fn add(&mut self, address: String, at: i64, kind: &'static str) {
        if self.pages_only && !(absolute(&address) && html(&address)) {
            return;
        }
        if let Some(previous) = self.rows.iter_mut().find(|i| i.address == address) {
            // Keep the timestamp of a recorded write when it is also linked in a reply.
            if kind == "output" && previous.kind != "output" {
                previous.kind = kind;
                previous.at = at;
            }
            return;
        }
        if absolute(&address) && is_code_path(&address) {
            if self.code == MAX_CODE {
                if kind != "output" {
                    return;
                }
                let Some(index) = self.rows.iter().rposition(|i| {
                    i.kind == "reference" && absolute(&i.address) && is_code_path(&i.address)
                }) else {
                    return;
                };
                self.rows.remove(index);
            } else {
                self.code += 1;
            }
        } else if self.rows.len() - self.code >= MAX_ITEMS {
            return;
        }
        self.rows.push(ObservedArtifact { address, at, kind });
    }
}

fn image(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| IMAGE.iter().any(|s| ext.eq_ignore_ascii_case(s)))
}
fn supported(path: &str) -> bool {
    image(path) || html(path)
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

enum Origin {
    Write,
    Markdown,
    Other,
}

pub(crate) fn skip_code_component(part: &str, windows: bool) -> bool {
    if part.starts_with('.') || part.contains(['<', '>', '"', '|']) {
        return true;
    }
    let lower = part.to_ascii_lowercase();
    if windows {
        let stem = lower.split('.').next().unwrap_or_default().trim_end();
        if matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
            || stem
                .strip_prefix("com")
                .or_else(|| stem.strip_prefix("lpt"))
                .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
        {
            return true;
        }
    }
    matches!(
        lower.as_str(),
        "node_modules"
            | "vendor"
            | "target"
            | "dist"
            | "build"
            | "coverage"
            | "__pycache__"
            | "venv"
            | "site-packages"
            | "deriveddata"
    ) || lower.split(['.', '_', '-']).any(|s| {
        matches!(
            s,
            "secret"
                | "secrets"
                | "credential"
                | "credentials"
                | "password"
                | "passwords"
                | "apikey"
                | "token"
                | "tokens"
        )
    }) || [
        "private_key",
        "private-key",
        "api_key",
        "api-key",
        "id_rsa",
        "id_ed25519",
    ]
    .iter()
    .any(|marker| lower.contains(marker))
        || lower.ends_with(".min.js")
        || lower.ends_with(".min.css")
}

fn local(path: &str, cwd: Option<&str>, origin: Origin) -> Option<String> {
    if unsafe_text(path) {
        return None;
    }
    let backslash = path.contains('\\');
    let mut path = path.replace('\\', "/");
    let code = is_code_path(&path);
    // Avoid guessing from commands, prose, or relative links in a reply.
    // Only a completed write can resolve a source path against its own cwd.
    if code {
        if matches!(origin, Origin::Other)
            || (matches!(origin, Origin::Markdown) && !absolute(&path))
        {
            return None;
        }
    } else if !supported(&path) {
        return None;
    }
    if !absolute(&path) {
        let base = cwd?.replace('\\', "/");
        if !absolute(&base) || base.contains("//") || path.starts_with('~') || path.contains(':') {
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
    let windows = !path.starts_with('/');
    if code && !windows && backslash {
        // A POSIX filename can itself contain a backslash. Never silently
        // redirect such an edit to a different path.
        return None;
    }
    let bare = path.strip_prefix('/').unwrap_or_else(|| &path[3..]);
    if bare.contains(':')
        || bare.split('/').any(|s| {
            if s.ends_with([' ', '.']) || s.contains('*') {
                return true;
            }
            if code {
                // Next.js and similar frameworks use [slug] in literal names.
                skip_code_component(s, windows)
            } else {
                (s.starts_with('.') && s != ".context") || s.contains(['{', '}', '[', ']'])
            }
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
    items: &mut Artifacts,
    text: &str,
    at: i64,
    cwd: Option<&str>,
    preview: bool,
    origin: Origin,
    previous_span: Option<(&str, &str)>,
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
        let Some(path) = decode(text) else { return };
        let Some(address) = local(&path, cwd, origin) else {
            return;
        };
        let relative = !absolute(&path.replace('\\', "/"));
        if relative && image(&path) {
            if items.pages_only || items.rows.len() - items.code >= MAX_ITEMS {
                return;
            }
            cwd.and_then(|base| image_refs::resolve(items, base, &path, address, previous_span))
        } else if relative && html(&path) && items.resolve_context && items.probes < 24 {
            items.probes += 1;
            match cwd.and_then(|root| context_page(root, &address)) {
                Some(actual) => local(&actual, None, Origin::Other),
                None => Some(address),
            }
        } else {
            Some(address)
        }
    };
    if let Some(address) = address {
        items.add(address, at, "reference")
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

fn references(items: &mut Artifacts, text: &str, at: i64, cwd: Option<&str>) {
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
        let mut previous = None;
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
            let origin = if marker == ']' && before.contains('[') {
                Origin::Markdown
            } else {
                Origin::Other
            };
            let span = marker == '`';
            let hint = previous.filter(|_| span).map(|token| (token, before));
            candidate(
                items,
                target,
                at,
                base,
                preview_context(before),
                origin,
                hint,
            );
            previous = span.then_some(target);
            rest = after;
        }
    }
}

fn prose(items: &mut Artifacts, text: &str, at: i64, cwd: Option<&str>) {
    let preview = preview_context(text);
    let mut emphasis = None;
    for token in
        text.split(|c: char| c.is_whitespace() || "，。；：、！？《》「」（）【】<>".contains(c))
    {
        let raw = token
            .trim_start_matches(['(', '[', '\'', '"'])
            .trim_end_matches([')', ']', '.', ',', ';', '\'', '"']);
        // Bold prose can surround the whole phrase, e.g. **Open https://site/**.
        // Leave a literal asterisk in an unformatted URL untouched.
        let mut raw = raw;
        if let Some(mark) = ["**", "~~", "__", "*"]
            .into_iter()
            .find(|m| raw.starts_with(m))
        {
            emphasis = Some(mark);
            raw = &raw[mark.len()..];
        }
        if let Some(inner) = emphasis.and_then(|mark| raw.strip_suffix(mark)) {
            raw = inner;
            emphasis = None;
        }
        if absolute(raw)
            || raw.starts_with("./")
            || raw.starts_with(".context/")
            || raw.contains("://")
            || raw.as_bytes().get(1) == Some(&b':')
        {
            candidate(items, raw, at, cwd, preview, Origin::Other, None);
        }
    }
}
