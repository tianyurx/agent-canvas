mod task_hints;
use crate::{
    discovery::{millis, Agent},
    relations::Relation,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, Metadata},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::SystemTime,
};

const FILE_BUDGET: u64 = 12 * 1024 * 1024;
const POLL_BUDGET: u64 = 48 * 1024 * 1024;
const MAX_LINE: usize = 1024 * 1024;
const MAX_TARGETS: usize = 128;
const MAX_LINKS: usize = 4096;
const MAX_TRACKED_CALLS: usize = 32768;

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
enum Tool {
    ClaudeMessage,
    CodexMessage,
    CodexWait,
    ConductorWait,
    ConductorRead,
    ConductorCancel,
}

impl Tool {
    fn relationship(self) -> (&'static str, &'static str) {
        match self {
            Self::ClaudeMessage => ("request", "Claude Code SendMessage tool call"),
            Self::CodexMessage => ("request", "Codex send_message tool call"),
            Self::CodexWait => ("wait", "Codex wait_agent tool call"),
            Self::ConductorWait => ("wait", "Conductor WaitForSessions tool call"),
            Self::ConductorRead => ("read", "Conductor session read tool call"),
            Self::ConductorCancel => ("cancel", "Conductor CancelSessions tool call"),
        }
    }
}

#[derive(Default)]
struct Tally {
    count: u32,
    at: i64,
}

#[derive(Default)]
struct Log {
    assignments: task_hints::Assignments,
    identity: Option<(u64, u64)>,
    modified: Option<SystemTime>,
    inspected_size: Option<u64>,
    offset: u64,
    skip_line: bool,
    calls: HashSet<String>,
    targets: HashMap<(Tool, String), Tally>,
}

#[derive(Default)]
pub struct ToolIndex {
    logs: HashMap<PathBuf, Log>,
}

#[cfg(unix)]
pub(crate) fn identity(metadata: &Metadata) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Some((metadata.dev(), metadata.ino()))
}

#[cfg(not(unix))]
pub(crate) fn identity(_: &Metadata) -> Option<(u64, u64)> {
    None
}

fn root<'a>(agent: &'a Agent, lookup: &HashMap<&'a str, &'a Agent>) -> Option<&'a str> {
    let mut node = agent;
    for _ in 0..64 {
        if node.kind != "child" {
            return node
                .provider
                .eq_ignore_ascii_case("claude")
                .then_some(&node.id);
        }
        node = *lookup.get(node.parent.as_deref()?)?;
    }
    None
}

fn add_target<'a, K: std::hash::Hash + Eq>(
    index: &mut HashMap<K, Option<&'a Agent>>,
    key: K,
    agent: &'a Agent,
) {
    index
        .entry(key)
        .and_modify(|target| *target = None)
        .or_insert(Some(agent));
}

impl ToolIndex {
    pub fn collect(&mut self, files: &HashMap<String, PathBuf>, agents: &[Agent]) -> Vec<Relation> {
        let lookup: HashMap<_, _> = agents
            .iter()
            .map(|agent| (agent.id.as_str(), agent))
            .collect();
        let mut sessions = HashMap::new();
        let mut claude_children = HashMap::new();
        let mut codex = HashMap::new();
        for agent in agents {
            if agent.kind == "session" {
                if let Some(session) = agent.id.strip_prefix("s:") {
                    add_target(&mut sessions, session, agent);
                }
            }
            if !agent.sid.is_empty() && agent.provider.eq_ignore_ascii_case("codex") {
                add_target(&mut codex, agent.sid.as_str(), agent);
            }
            if !agent.sid.is_empty()
                && agent.kind == "child"
                && agent.provider.eq_ignore_ascii_case("claude")
            {
                if let Some(root) = root(agent, &lookup) {
                    add_target(&mut claude_children, (root, agent.sid.as_str()), agent);
                }
            }
        }

        let mut indexed: Vec<_> = agents
            .iter()
            // Only these two schemas carry tool targets verified by this parser.
            .filter(|agent| matches!(agent.provider.as_str(), "claude" | "codex"))
            .filter_map(|agent| files.get(&agent.id).map(|path| (agent, path)))
            .collect();
        indexed.sort_unstable_by(|(left, _), (right, _)| {
            right
                .updated
                .cmp(&left.updated)
                .then_with(|| left.id.cmp(&right.id))
        });
        let mut budget = POLL_BUDGET;
        let mut aggregate: HashMap<(&str, &str, &str), Relation> = HashMap::new();
        for (agent, path) in indexed {
            let log = self.logs.entry(path.clone()).or_default();
            if budget > 0 {
                let _ = log.refresh(path, &mut budget);
            }
            let source_root = root(agent, &lookup);
            for ((tool, target), tally) in &log.targets {
                let target = match tool {
                    Tool::ClaudeMessage => {
                        source_root.and_then(|root| claude_children.get(&(root, target.as_str())))
                    }
                    Tool::CodexMessage | Tool::CodexWait => codex.get(target.as_str()),
                    Tool::ConductorWait | Tool::ConductorRead | Tool::ConductorCancel => {
                        sessions.get(target.as_str())
                    }
                };
                let Some(Some(target)) = target else { continue };
                if agent.id == target.id {
                    continue;
                }
                let (kind, evidence) = tool.relationship();
                let relation = aggregate
                    .entry((&agent.id, &target.id, kind))
                    .or_insert_with(|| Relation {
                        source: format!("agent:{}", agent.id),
                        target: format!("agent:{}", target.id),
                        kind: kind.into(),
                        count: 0,
                        at: 0,
                        evidence: evidence.into(),
                        import_turn: None,
                    });
                relation.count = relation.count.saturating_add(tally.count);
                if tally.at > relation.at
                    || (tally.at == relation.at && evidence < relation.evidence.as_str())
                {
                    relation.at = tally.at;
                    relation.evidence = evidence.into();
                }
            }
        }
        let active: HashSet<_> = files.values().collect();
        self.logs.retain(|path, _| active.contains(path));
        let mut links: Vec<_> = aggregate.into_values().collect();
        links.sort_unstable_by(|left, right| {
            (&left.source, &left.target, &left.kind).cmp(&(
                &right.source,
                &right.target,
                &right.kind,
            ))
        });
        links
    }
}

impl Log {
    fn refresh(&mut self, path: &Path, budget: &mut u64) -> io::Result<()> {
        let metadata = fs::symlink_metadata(path)?;
        if !metadata.is_file() {
            *self = Self::default();
            return Ok(());
        }
        let size = metadata.len();
        let modified = metadata.modified().ok();
        let key = identity(&metadata);
        if self.identity != key
            || size < self.offset
            || (self.inspected_size == Some(size) && self.modified != modified)
        {
            *self = Self {
                identity: key,
                ..Self::default()
            };
        }
        if self.inspected_size == Some(size) && self.modified == modified {
            return Ok(());
        }

        let mut file = File::open(path)?;
        if identity(&file.metadata()?) != key {
            return Ok(());
        }
        let minimum = size.saturating_sub(FILE_BUDGET);
        if self.offset < minimum {
            let mut preceding = [0];
            file.seek(SeekFrom::Start(minimum - 1))?;
            file.read_exact(&mut preceding)?;
            self.offset = minimum;
            self.skip_line = preceding[0] != b'\n';
        }
        let amount = size.saturating_sub(self.offset).min(*budget);
        file.seek(SeekFrom::Start(self.offset))?;
        let mut stream = BufReader::new(file.take(amount));
        let mut line = Vec::new();
        let mut scanned = self.offset;
        while !stream.fill_buf()?.is_empty() {
            let buffer = stream.fill_buf()?;
            let newline = buffer.iter().position(|byte| *byte == b'\n');
            let take = newline.map_or(buffer.len(), |index| index + 1);
            if !self.skip_line {
                if line.len() + take > MAX_LINE {
                    self.skip_line = true;
                    line.clear();
                } else {
                    line.extend_from_slice(&buffer[..take]);
                }
            }
            stream.consume(take);
            scanned += take as u64;
            *budget -= take as u64;
            if newline.is_some() {
                if !self.skip_line {
                    self.parse(&line);
                }
                line.clear();
                self.offset = scanned;
                self.skip_line = false;
            } else if self.skip_line {
                self.offset = scanned;
            }
        }
        if scanned == size {
            self.inspected_size = Some(size);
            self.modified = modified;
        }
        Ok(())
    }

    fn parse(&mut self, line: &[u8]) {
        const NEEDLES: &[&[u8]] = &[
            b"SendMessage",
            b"mcp__conductor__WaitForSessions",
            b"mcp__conductor__ListSessionMessages",
            b"mcp__conductor__GetSessions",
            b"mcp__conductor__CancelSessions",
            b"send_message",
            b"wait_agent",
            b"spawn_agent",
            b"collab_agent_spawn_end",
            b"Agent",
            b"Task",
        ];
        if !line
            .split(|byte| *byte == b'"')
            .any(|token| {
                NEEDLES.contains(&token)
                    || (self.assignments.pending()
                        && (token == b"function_call_output" || token == b"toolUseResult"))
            })
        {
            return;
        }
        let Ok(record) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        self.assignments.observe(&record);
        let at = record["timestamp"].as_str().map_or(0, millis);
        match record["type"].as_str() {
            Some("assistant") => {
                if let Some(parts) = record["message"]["content"].as_array() {
                    for part in parts {
                        if part["type"] != "tool_use" {
                            continue;
                        }
                        self.claude_tool(part, at);
                    }
                }
            }
            Some("response_item") if record["payload"]["type"] == "function_call" => {
                self.codex_tool(&record["payload"], at);
            }
            _ => (),
        }
    }

    fn claude_tool(&mut self, part: &Value, at: i64) {
        let input = &part["input"];
        let (tool, targets) = match part["name"].as_str() {
            Some("SendMessage") => (
                Tool::ClaudeMessage,
                first_target(input, &["to", "recipient"]),
            ),
            Some("mcp__conductor__WaitForSessions") => {
                (Tool::ConductorWait, listed_targets(&input["ids"]))
            }
            Some("mcp__conductor__ListSessionMessages") => {
                (Tool::ConductorRead, first_target(input, &["sessionId"]))
            }
            Some("mcp__conductor__GetSessions") => {
                (Tool::ConductorRead, listed_targets(&input["ids"]))
            }
            Some("mcp__conductor__CancelSessions") => {
                (Tool::ConductorCancel, listed_targets(&input["ids"]))
            }
            _ => return,
        };
        self.record(tool, targets, part["id"].as_str(), at);
    }

    fn codex_tool(&mut self, part: &Value, at: i64) {
        let tool = match part["name"].as_str() {
            Some("send_message") => Tool::CodexMessage,
            Some("wait_agent") => Tool::CodexWait,
            _ => return,
        };
        let arguments = &part["arguments"];
        let parsed;
        let input = if let Some(text) = arguments.as_str() {
            let Ok(value) = serde_json::from_str::<Value>(text) else {
                return;
            };
            parsed = value;
            &parsed
        } else {
            arguments
        };
        let targets = if tool == Tool::CodexWait {
            let listed = listed_targets(&input["ids"]);
            if listed.is_empty() {
                first_target(input, &["id", "target"])
            } else {
                listed
            }
        } else {
            first_target(input, &["id", "target"])
        };
        self.record(tool, targets, part["call_id"].as_str(), at);
    }

    fn record(&mut self, tool: Tool, targets: Vec<&str>, call: Option<&str>, at: i64) {
        if targets.is_empty() {
            return;
        }
        if let Some(call) = call.filter(|call| valid_id(call)) {
            if self.calls.contains(call) {
                return;
            }
            if self.calls.len() < MAX_TRACKED_CALLS {
                self.calls.insert(call.to_owned());
            }
        }
        let mut distinct = HashSet::new();
        for target in targets {
            if !valid_id(target) || !distinct.insert(target) {
                continue;
            }
            let key = (tool, target.to_owned());
            if self.targets.len() >= MAX_LINKS && !self.targets.contains_key(&key) {
                continue;
            }
            let tally = self.targets.entry(key).or_default();
            tally.count = tally.count.saturating_add(1);
            tally.at = tally.at.max(at);
        }
    }
}

fn first_target<'a>(input: &'a Value, keys: &[&str]) -> Vec<&'a str> {
    keys.iter()
        .find_map(|key| input[*key].as_str().filter(|value| !value.is_empty()))
        .into_iter()
        .collect()
}

fn listed_targets(value: &Value) -> Vec<&str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_TARGETS)
        .filter_map(Value::as_str)
        .collect()
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 160
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b':' | b'.'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs::OpenOptions, io::Write};

    struct TestFile(PathBuf);

    impl TestFile {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!(
                    "agent-canvas-tools-{}.jsonl",
                    uuid::Uuid::from_bytes(
                        (SystemTime::now()
                            .duration_since(SystemTime::UNIX_EPOCH)
                            .unwrap()
                            .as_nanos())
                        .to_le_bytes(),
                    )
                )))
        }

        fn append(&self, text: &str) {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(&self.0)
                .unwrap()
                .write_all(text.as_bytes())
                .unwrap();
        }

        fn line(&self, record: &Value) {
            self.append(&format!("{record}\n"));
        }
    }

    impl Drop for TestFile {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    fn agent(id: &str, sid: &str, kind: &str, provider: &str, parent: Option<&str>) -> Agent {
        Agent {
            id: id.into(),
            sid: sid.into(),
            kind: kind.into(),
            provider: provider.into(),
            parent: parent.map(str::to_owned),
            ..Agent::default()
        }
    }

    fn claude(call: &str, name: &str, input: Value) -> Value {
        json!({
            "type": "assistant", "timestamp": "2026-01-01T00:00:00.123Z",
            "message": {"content": [{"type": "tool_use", "name": name, "id": call, "input": input}]}
        })
    }

    #[test]
    fn claude_reads_exact_targets_within_scope_and_counts_tool_attempts_once() {
        let file = TestFile::new();
        let actors = [
            agent("s:first", "first-log", "session", "claude", None),
            agent(
                "s:second",
                "second-log",
                "session",
                "claude",
                Some("s:first"),
            ),
            agent("first:sub", "same-id", "child", "claude", Some("s:first")),
            agent("second:sub", "same-id", "child", "claude", Some("s:second")),
        ];
        let msg = claude(
            "toolu_1",
            "SendMessage",
            json!({"to": "same-id", "message": "private"}),
        );
        file.line(&msg);
        file.line(&msg);
        file.line(&claude(
            "toolu_2",
            "mcp__conductor__WaitForSessions",
            json!({"ids": ["second", "second", "missing"]}),
        ));
        file.line(&claude(
            "toolu_3",
            "mcp__conductor__ListSessionMessages",
            json!({"sessionId": "second"}),
        ));
        file.line(&claude(
            "toolu_4",
            "mcp__conductor__GetSessions",
            json!({"ids": ["second"]}),
        ));
        file.line(&claude(
            "toolu_5",
            "mcp__conductor__CancelSessions",
            json!({"ids": ["second"]}),
        ));
        file.line(&claude(
            "toolu_6",
            "mcp__conductor__SendSessionMessage",
            json!({"sessionId": "second"}),
        ));
        file.line(&claude(
            "toolu_7",
            "SendMessage",
            json!({"recipient": "same"}),
        ));
        let files = HashMap::from([("s:first".into(), file.0.clone())]);
        let mut index = ToolIndex::default();
        for _ in 0..2 {
            let links = index.collect(&files, &actors);
            assert_eq!(links.len(), 4);
            let request = links.iter().find(|link| link.kind == "request").unwrap();
            assert_eq!(request.source, "agent:s:first");
            assert_eq!(request.target, "agent:first:sub");
            assert_eq!(request.count, 1);
            assert_eq!(request.at, 1_767_225_600_123);
            assert!(!request.evidence.contains("private"));
            let read = links.iter().find(|link| link.kind == "read").unwrap();
            assert_eq!(read.target, "agent:s:second");
            assert_eq!(read.count, 2);
        }
    }

    #[test]
    fn incremental_codex_scan_waits_for_complete_lines_and_retains_prior_events() {
        let file = TestFile::new();
        let actors = [
            agent("s:a", "thread-a", "session", "codex", None),
            agent("cx:b", "thread-b", "child", "codex", Some("s:a")),
        ];
        let request = json!({
            "type":"response_item", "timestamp":"2026-01-01T00:00:00Z",
            "payload":{"type":"function_call", "name":"send_message", "call_id":"call_1", "arguments":"{\"id\":\"thread-b\",\"message\":\"private\"}"}
        }).to_string();
        let wait = json!({
            "type":"response_item", "timestamp":"2026-01-01T00:01:00Z",
            "payload":{"type":"function_call", "name":"wait_agent", "call_id":"call_2", "arguments":{"ids":["thread-b"]}}
        });
        let (start, end) = request.split_at(request.len() / 2);
        file.append(start);
        let files = HashMap::from([("s:a".into(), file.0.clone())]);
        let mut index = ToolIndex::default();
        assert!(index.collect(&files, &actors).is_empty());
        file.append(end);
        assert!(index.collect(&files, &actors).is_empty());
        file.append("\n");
        file.line(&wait);
        let links = index.collect(&files, &actors);
        assert_eq!(
            links
                .iter()
                .map(|link| link.kind.as_str())
                .collect::<Vec<_>>(),
            ["request", "wait"]
        );
        assert!(links
            .iter()
            .all(|link| link.target == "agent:cx:b" && link.count == 1));
        assert_eq!(index.collect(&files, &actors).len(), 2);
    }

    #[test]
    fn skips_an_oversized_line_and_restarts_after_replacement() {
        let file = TestFile::new();
        let actors = [
            agent("s:a", "first", "session", "claude", None),
            agent("s:b", "second", "session", "claude", None),
        ];
        file.append(&"x".repeat(MAX_LINE + 1));
        file.append("\n");
        file.line(&claude(
            "call_a",
            "mcp__conductor__WaitForSessions",
            json!({"ids": ["b"]}),
        ));
        let files = HashMap::from([("s:a".into(), file.0.clone())]);
        let mut index = ToolIndex::default();
        assert_eq!(index.collect(&files, &actors).len(), 1);
        fs::write(&file.0, b"{}\n").unwrap();
        assert!(index.collect(&files, &actors).is_empty());
    }
}
