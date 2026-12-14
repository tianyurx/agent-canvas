// Title metadata only. Never promote a prompt, tool result or full checkout path to a label.
use super::{uuid, Agent, Stamp};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

pub(super) fn clean(text: &str) -> Option<String> {
    let text = text.trim();
    if text.is_empty()
        || text.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return None;
    }
    Some(text.chars().take(180).collect())
}

#[derive(Default)]
pub(super) struct Names {
    codex: Option<(PathBuf, Stamp, HashMap<String, String>)>,
    claude: HashMap<PathBuf, (Stamp, Option<String>)>,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let m = fs::symlink_metadata(path).ok()?;
    m.is_file().then_some(())?;
    Some(Stamp {
        identity: crate::tool_links::identity(&m),
        modified: m.modified().ok()?,
        length: m.len(),
    })
}

fn records(path: &Path, size: u64, limit: u64, mut visit: impl FnMut(&Value)) -> Option<()> {
    let mut file = crate::detail::open_log(path).ok()?;
    let start = size.saturating_sub(limit);
    file.seek(SeekFrom::Start(start.saturating_sub(1))).ok()?;
    let mut data = Vec::new();
    file.take(limit + 1).read_to_end(&mut data).ok()?;
    let lines = data.split(|b| *b == b'\n').skip(usize::from(start > 0));
    for line in lines.filter(|l| !l.is_empty() && l.len() <= 4096) {
        if let Ok(row) = serde_json::from_slice(line) {
            visit(&row)
        }
    }
    Some(())
}

fn claude_name(path: &Path, size: u64, sid: &str) -> Option<String> {
    let (mut manual, mut generated) = (None, None);
    records(path, size, 128 * 1024, |row| {
        if row["sessionId"].as_str() != Some(sid) {
            return;
        }
        match row["type"].as_str() {
            Some("custom-title") => manual = row["customTitle"].as_str().and_then(clean),
            Some("ai-title") => generated = row["aiTitle"].as_str().and_then(clean),
            _ => (),
        }
    })?;
    manual.or(generated)
}

impl Names {
    fn refresh_index(&mut self, home: &Path) -> Option<()> {
        let path = home.join("session_index.jsonl");
        let previous = self.codex.take();
        let info = stamp(&path)?;
        if previous
            .as_ref()
            .is_some_and(|(p, s, _)| p == &path && s == &info)
        {
            self.codex = previous;
            return Some(());
        }
        let mut titles = HashMap::new();
        // The native index is append-only. A subsequent rename wins, including a cleared name.
        records(&path, info.length, 8 * 1024 * 1024, |row| {
            if let (Some(id), Some(name)) = (row["id"].as_str(), row["thread_name"].as_str()) {
                if uuid(id) {
                    if let Some(title) = clean(name) {
                        titles.insert(id.to_owned(), title);
                    } else {
                        titles.remove(id);
                    }
                }
            }
        })?;
        self.codex = Some((path, info, titles));
        Some(())
    }

    pub(super) fn apply(
        &mut self,
        home: &Path,
        files: &HashMap<String, PathBuf>,
        agents: &mut [Agent],
    ) {
        let mut previous = std::mem::take(&mut self.claude);
        let mut indexed = false;
        for a in agents {
            // A real Conductor session title or child assignment takes precedence.
            match a.kind.as_str() {
                "session" if a.title.is_empty() => {
                    let cid = a.id.strip_prefix("s:").unwrap_or(&a.id);
                    a.title = format!("Chat {}", cid.chars().take(8).collect::<String>());
                }
                "session" if a.title.eq_ignore_ascii_case("Untitled") => (),
                "child" if a.title == "Codex · Subagent" => (),
                "local" => (),
                _ => continue,
            }
            let Some(file) = files.get(&a.id) else {
                continue;
            };
            let name = match a.provider.as_str() {
                "codex" => {
                    if !indexed {
                        self.refresh_index(home);
                        indexed = true;
                    }
                    self.codex
                        .as_ref()
                        .and_then(|(_, _, map)| map.get(&a.sid))
                        .cloned()
                }
                "claude" => {
                    let Some(info) = stamp(file) else { continue };
                    let title = match previous.remove(file) {
                        Some((s, label)) if s == info => label,
                        _ => claude_name(file, info.length, &a.sid),
                    };
                    self.claude.insert(file.clone(), (info, title.clone()));
                    title
                }
                _ => continue,
            };
            if let Some(name) = name.filter(|n| *n != a.title) {
                a.previous_title = Some(std::mem::replace(&mut a.title, name));
            }
        }
    }
}
