mod progress;
use crate::{
    discovery::{uuid, Agent},
    relations::Relation,
};
pub(crate) use progress::{inspect, Progress, State};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    ffi::OsString,
    fs,
    hash::Hash,
    io::Read,
    path::{Path, PathBuf},
};

impl Progress {
    fn turn(&self) -> Option<crate::relations::ImportTurn> {
        let status = match self.state {
            State::Pristine => return None,
            State::Started => "started",
            State::Replied => "replied",
            State::Failed => "failed",
            State::Interrupted => "interrupted",
        };
        Some(crate::relations::ImportTurn {
            id: self.turn_id.clone()?,
            status,
            started: self.started,
            at: self.at,
        })
    }

    fn evidence(&self) -> &'static str {
        match self.state {
            State::Pristine => "Codex imported the transcript. No subsequent user turn is recorded.",
            State::Started => "A user turn started after import. Its outcome is unconfirmed.",
            State::Replied => "Codex recorded a reply to the latest user turn after import. Review the result separately.",
            State::Interrupted => "Codex recorded an interruption of the latest user turn after import. Check for partial work.",
            State::Failed => "Codex recorded a failure on the latest user turn after import. Check for partial work.",
        }
    }
}

const LEDGER: &str = "external_agent_session_imports.json";
const MAX_LEDGER: u64 = 2 * 1024 * 1024;

#[derive(Deserialize)]
struct Ledger {
    records: Vec<Import>,
}

#[derive(Deserialize)]
struct Import {
    source_path: PathBuf,
    #[serde(default)]
    content_sha256: Option<String>,
    imported_thread_id: String,
    imported_at: i64,
}

fn read_regular(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let file = crate::text_io::open_read(path).ok()?;
    let opened = file.metadata().ok()?;
    if !opened.is_file() || opened.len() > limit {
        return None;
    }
    let mut bytes = Vec::with_capacity(opened.len() as usize);
    file.take(opened.len() + 1).read_to_end(&mut bytes).ok()?;
    let end = fs::symlink_metadata(path).ok()?;
    if !end.is_file()
        || bytes.len() as u64 != opened.len()
        || end.len() != opened.len()
        || end.modified().ok()? != opened.modified().ok()?
    {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.nlink() != 1 || (opened.dev(), opened.ino()) != (end.dev(), end.ino()) {
            return None;
        }
    }
    Some(bytes)
}

fn read_ledger(home: &Path) -> Option<Ledger> {
    let bytes = read_regular(&home.join(LEDGER), MAX_LEDGER)?;
    serde_json::from_slice(&bytes).ok()
}

// A directed control requires stronger evidence than the historical graph.
// Neither the path nor the digest supplied by the ledger is trusted on its own.
pub(crate) fn confirmed(home: &Path, sid: &str, source: &Path, expected_sha: &str) -> bool {
    if !uuid(sid)
        || !source.is_absolute()
        || native_sid(source).is_none_or(|source_id| source_id == sid)
        || expected_sha.len() != 64
        || !expected_sha.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return false;
    }
    let Some(ledger) = read_ledger(home) else {
        return false;
    };
    let mut matching = ledger
        .records
        .iter()
        .filter(|r| r.imported_thread_id == sid);
    let Some(record) = matching.next() else {
        return false;
    };
    matching.next().is_none()
        && record.source_path.as_os_str() == source.as_os_str()
        && record.content_sha256.as_deref() == Some(expected_sha)
        && (1..=chrono::Utc::now().timestamp()).contains(&record.imported_at)
}

fn native_sid(path: &Path) -> Option<&str> {
    let sid = path.file_name()?.to_str()?.strip_suffix(".jsonl")?;
    uuid(sid).then_some(sid)
}

fn index_unique<'a, K: Eq + Hash>(index: &mut HashMap<K, Option<&'a str>>, key: K, id: &'a str) {
    index
        .entry(key)
        .and_modify(|prior| {
            if *prior != Some(id) {
                *prior = None;
            }
        })
        .or_insert(Some(id));
}

pub fn collect(home: &Path, files: &HashMap<String, PathBuf>, agents: &[Agent]) -> Vec<Relation> {
    let Some(ledger) = read_ledger(home) else {
        return Vec::new();
    };
    let candidates: HashSet<&str> = ledger
        .records
        .iter()
        .filter_map(|record| native_sid(&record.source_path))
        .collect();

    let mut sources: HashMap<OsString, Option<&str>> = HashMap::new();
    let mut targets: HashMap<&str, Option<&str>> = HashMap::new();
    for agent in agents.iter().filter(|agent| agent.kind != "child") {
        if agent.provider == "codex" && uuid(&agent.sid) {
            index_unique(&mut targets, &agent.sid, &agent.id);
        }
        if agent.provider != "claude" || !candidates.contains(agent.sid.as_str()) {
            continue;
        }
        let Some(indexed) = files.get(&agent.id) else {
            continue;
        };
        if native_sid(indexed) != Some(agent.sid.as_str())
            || !indexed.symlink_metadata().is_ok_and(|meta| meta.is_file())
        {
            continue;
        }
        let Ok(canonical) = indexed.canonicalize() else {
            continue;
        };
        if native_sid(&canonical) == Some(agent.sid.as_str()) {
            index_unique(&mut sources, canonical.into_os_string(), &agent.id);
        }
    }

    let mut imports = HashSet::new();
    let mut origins = HashMap::new();
    let mut pairs: BTreeMap<(&str, &str, &str), (u32, i64)> = BTreeMap::new();
    for record in &ledger.records {
        if let Some(path) = record.source_path.to_str() {
            index_unique(&mut origins, record.imported_thread_id.as_str(), path);
        }
        // Lookup ledger paths as written against the canonical index. Never open
        // the path furnished by a ledger record.
        let (Some(source), Some(target)) = (
            sources
                .get(record.source_path.as_os_str())
                .copied()
                .flatten(),
            targets
                .get(record.imported_thread_id.as_str())
                .copied()
                .flatten(),
        ) else {
            continue;
        };
        if source == target || record.imported_at <= 0 {
            continue;
        }
        let Some(at) = record.imported_at.checked_mul(1000) else {
            continue;
        };
        if imports.insert((source, target, at, record.content_sha256.as_deref())) {
            let stats = pairs
                .entry((source, target, &record.imported_thread_id))
                .or_default();
            stats.0 += 1;
            stats.1 = stats.1.max(at);
        }
    }

    // Prefer the latest imports when the polling budget is exhausted. Old or
    // ambiguous imports retain their link without inheriting another reply.
    let mut budget = progress::MAX_ROLLOUT;
    let mut recent: Vec<_> = pairs.into_iter().collect();
    recent.sort_by_key(|(_, (_, at))| std::cmp::Reverse(*at));
    recent
        .into_iter()
        .map(|((source, target, sid), (count, at))| {
            let observation = (|| {
                origins.get(sid)?.as_ref()?;
                let path = files.get(target)?;
                let size = path.symlink_metadata().ok()?.len();
                budget = budget.checked_sub(size)?;
                // The ledger can be written a second after the last imported
                // row. Only subsequent native activity must postdate it.
                inspect(path, sid).filter(|p| p.state == State::Pristine || p.started >= at)
            })();
            Relation {
                source: format!("agent:{source}"),
                target: format!("agent:{target}"),
                kind: "import".into(),
                count,
                at,
                import_turn: observation.as_ref().and_then(Progress::turn),
                evidence: observation
                    .as_ref()
                    .map(Progress::evidence)
                    .unwrap_or(
                        "Codex recorded a transcript import. Subsequent work is unconfirmed.",
                    )
                    .into(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    mod receipt;
    use super::*;
    use serde_json::{json, Value};
    use std::sync::atomic::{AtomicU32, Ordering};

    const SOURCE: &str = "d687527a-f1cf-4c89-939d-a05814fa07a4";
    const TARGET: &str = "01a26e8a-20cf-7340-9ed0-b7eaa2a3342c";
    const SECOND: &str = "4cb74852-6a6f-4ca8-8909-42d24c531f15";

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let home = std::env::temp_dir().join(format!(
                "canvas-import-ledger-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&home).unwrap();
            Self(home.canonicalize().unwrap())
        }

        fn source(&self, id: &str) -> PathBuf {
            let path = self.0.join(format!("{id}.jsonl"));
            fs::File::create(&path).unwrap();
            path.canonicalize().unwrap()
        }

        fn ledger(&self, records: &[Value]) {
            fs::write(
                self.0.join(LEDGER),
                serde_json::to_vec(&json!({ "records": records })).unwrap(),
            )
            .unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn agent(id: &str, provider: &str, sid: &str, kind: &str) -> Agent {
        Agent {
            id: id.into(),
            provider: provider.into(),
            sid: sid.into(),
            kind: kind.into(),
            ..Agent::default()
        }
    }

    fn import(path: &Path, target: &str, at: i64) -> Value {
        json!({
            "source_path": path,
            "content_sha256": "70171174cea928310108e01c6fcbe27c5c5827a60862e39c10e66b0a67f7221f",
            "imported_thread_id": target,
            "imported_at": at,
            "title": "Ignored synthetic title",
        })
    }

    #[test]
    fn aggregates_distinct_imports_between_indexed_sessions() {
        let fixture = Fixture::new();
        let source = fixture.source(SOURCE);
        let first = import(&source, TARGET, 1797150875);
        fixture.ledger(&[first.clone(), first, import(&source, TARGET, 1797150881)]);
        let agents = [
            agent("s:source", "claude", SOURCE, "session"),
            agent("local:target", "codex", TARGET, "local"),
        ];
        let files = HashMap::from([("s:source".into(), source)]);
        let links = collect(&fixture.0, &files, &agents);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].source, "agent:s:source");
        assert_eq!(links[0].target, "agent:local:target");
        assert_eq!(links[0].kind, "import");
        assert_eq!(links[0].count, 2);
        assert_eq!(links[0].at, 1797150881000);
        assert!(!links[0].evidence.contains("synthetic title"));
    }

    #[test]
    fn ignores_aliases_wrong_native_ids_and_ambiguous_or_child_endpoints() {
        let fixture = Fixture::new();
        let source = fixture.source(SOURCE);
        // Keep the alias as written, including on Windows where joining onto a
        // verbatim canonical path normalizes dot components.
        let mut alias = source.parent().unwrap().as_os_str().to_owned();
        let separator = std::path::MAIN_SEPARATOR;
        alias.push(format!("{separator}.{separator}"));
        alias.push(source.file_name().unwrap());
        let alias = PathBuf::from(alias);
        let files = HashMap::from([
            ("source".into(), source.clone()),
            ("duplicate".into(), source.clone()),
        ]);
        let valid = [
            agent("source", "claude", SOURCE, "session"),
            agent("target", "codex", TARGET, "local"),
        ];
        fixture.ledger(&[import(&alias, TARGET, 1797150875)]);
        assert!(collect(&fixture.0, &files, &valid).is_empty());

        fixture.ledger(&[import(&source, TARGET, 1797150875)]);
        let variant = |override_agent| [valid[0].clone(), valid[1].clone(), override_agent];
        assert!(collect(
            &fixture.0,
            &files,
            &variant(agent("duplicate", "claude", SOURCE, "local"))
        )
        .is_empty());
        assert!(collect(
            &fixture.0,
            &files,
            &variant(agent("duplicate", "codex", TARGET, "session"))
        )
        .is_empty());
        assert!(collect(
            &fixture.0,
            &files,
            &[valid[0].clone(), agent("target", "codex", TARGET, "child")]
        )
        .is_empty());
        assert!(collect(
            &fixture.0,
            &files,
            &[
                agent("source", "claude", SECOND, "session"),
                valid[1].clone()
            ]
        )
        .is_empty());
        assert_eq!(collect(&fixture.0, &files, &valid).len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn ignores_a_symlink_or_oversize_ledger() {
        let fixture = Fixture::new();
        let source = fixture.source(SOURCE);
        let agents = [
            agent("source", "claude", SOURCE, "session"),
            agent("target", "codex", TARGET, "local"),
        ];
        let files = HashMap::from([("source".into(), source.clone())]);
        fixture.ledger(&[import(&source, TARGET, 1797150875)]);
        let ledger = fixture.0.join(LEDGER);
        let destination = fixture.0.join("alternate.json");
        fs::rename(&ledger, &destination).unwrap();
        std::os::unix::fs::symlink(&destination, &ledger).unwrap();
        assert!(collect(&fixture.0, &files, &agents).is_empty());
        fs::remove_file(&ledger).unwrap();
        fs::File::create(&ledger)
            .unwrap()
            .set_len(MAX_LEDGER + 1)
            .unwrap();
        assert!(collect(&fixture.0, &files, &agents).is_empty());
    }
}
