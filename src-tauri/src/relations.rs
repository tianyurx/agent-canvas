use crate::discovery::{Agent, Space};
use rusqlite::{params, Connection, Params, Row};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct InterruptedTurn {
    pub id: String,
    pub started: i64,
    pub at: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct ImportTurn {
    pub id: String,
    pub status: &'static str,
    pub started: i64,
    pub at: i64,
    #[serde(
        rename = "previousInterruption",
        skip_serializing_if = "Option::is_none"
    )]
    pub previous_interruption: Option<InterruptedTurn>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Relation {
    #[serde(rename = "importTurn", skip_serializing_if = "Option::is_none")]
    pub import_turn: Option<ImportTurn>,
    pub source: String,
    pub target: String,
    pub kind: String,
    pub count: u32,
    pub at: i64,
    pub evidence: String,
}

#[derive(Clone, Copy)]
enum Endpoint {
    Session,
    Workspace,
}

struct Reference {
    table: &'static str,
    source_column: &'static str,
    target_column: &'static str,
    source: Endpoint,
    target: Endpoint,
    kind: &'static str,
    evidence: &'static str,
}

const REFERENCES: &[Reference] = &[
    Reference {
        table: "sessions",
        source_column: "created_by_session_id",
        target_column: "id",
        source: Endpoint::Session,
        target: Endpoint::Session,
        kind: "create",
        evidence: "Session creator recorded by Conductor",
    },
    Reference {
        table: "sessions",
        source_column: "fork_source_session_id",
        target_column: "id",
        source: Endpoint::Session,
        target: Endpoint::Session,
        kind: "fork",
        evidence: "Session fork source recorded by Conductor",
    },
    Reference {
        table: "workspaces",
        source_column: "created_by_session_id",
        target_column: "id",
        source: Endpoint::Session,
        target: Endpoint::Workspace,
        kind: "create",
        evidence: "Workspace creator recorded by Conductor",
    },
    Reference {
        table: "workspaces",
        source_column: "fork_source_session_id",
        target_column: "id",
        source: Endpoint::Session,
        target: Endpoint::Workspace,
        kind: "fork",
        evidence: "Workspace fork source recorded by Conductor",
    },
    Reference {
        table: "workspaces",
        source_column: "parent_workspace_id",
        target_column: "id",
        source: Endpoint::Workspace,
        target: Endpoint::Workspace,
        kind: "create",
        evidence: "Parent workspace recorded by Conductor",
    },
    Reference {
        table: "workspace_links",
        source_column: "source_workspace_id",
        target_column: "target_workspace_id",
        source: Endpoint::Workspace,
        target: Endpoint::Workspace,
        kind: "link",
        evidence: "Workspace link recorded by Conductor",
    },
];

const MESSAGES_SQL: &str = "
    WITH visible(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
    received AS (
        SELECT CASE WHEN json_valid(content)
                    THEN json_extract(content, '$.senderSessionId') END AS sender,
               session_id AS recipient,
               CAST(ROUND(unixepoch(received_at, 'subsec') * 1000) AS INTEGER) AS at
        FROM session_events
        WHERE event_type = 'userMessage' AND reverted_at IS NULL
            AND session_id IN (SELECT id FROM visible)
    )
    SELECT sender, recipient, COUNT(*), COALESCE(MAX(at), 0)
    FROM received
    WHERE sender IN (SELECT id FROM visible)
    GROUP BY sender, recipient";

#[derive(Default)]
struct Stats {
    count: u32,
    at: i64,
}

impl Stats {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        let count = row.get::<_, i64>(2)?;
        Ok(Self {
            count: u32::try_from(count).unwrap_or(u32::MAX),
            at: row.get(3)?,
        })
    }
}

fn query(
    db: &Connection,
    sql: &str,
    params: impl Params,
) -> rusqlite::Result<Vec<(String, String, Stats)>> {
    let mut statement = db.prepare_cached(sql)?;
    let rows = statement.query_map(params, |row| {
        Ok((row.get(0)?, row.get(1)?, Stats::read(row)?))
    })?;
    Ok(rows.filter_map(Result::ok).collect())
}

fn references(db: &Connection, reference: &Reference) -> Vec<(String, String, Stats)> {
    // Older schemas may omit the recorded timestamp or the relationship itself.
    let select = |timestamp: &str| {
        format!(
            "SELECT {source}, {target}, COUNT(*), {timestamp} FROM {table}
             WHERE {source} IS NOT NULL AND {target} IS NOT NULL
             GROUP BY {source}, {target}",
            source = reference.source_column,
            target = reference.target_column,
            table = reference.table,
        )
    };
    query(
        db,
        &select("COALESCE(MAX(CAST(ROUND(unixepoch(created_at, 'subsec') * 1000) AS INTEGER)), 0)"),
        [],
    )
    .or_else(|_| query(db, &select("0"), []))
    .unwrap_or_default()
}

pub fn database_relations(db: &Connection, spaces: &[Space], agents: &[Agent]) -> Vec<Relation> {
    let sessions: HashMap<_, _> = agents
        .iter()
        .filter_map(|agent| {
            let id = agent.id.strip_prefix("s:")?;
            Some((id, format!("agent:{}", agent.id)))
        })
        .collect();
    let workspaces: HashMap<_, _> = spaces
        .iter()
        .map(|space| (space.id.as_str(), format!("space:{}", space.id)))
        .collect();

    let endpoint = |kind, id: &str| match kind {
        Endpoint::Session => sessions.get(id),
        Endpoint::Workspace => workspaces.get(id),
    };
    let mut merged: BTreeMap<(String, String, &str), Relation> = BTreeMap::new();
    let mut insert = |source: &str, target: &str, kind, evidence: &str, stats: Stats| {
        let relation = merged
            .entry((source.to_owned(), target.to_owned(), kind))
            .or_insert_with(|| Relation {
                source: source.to_owned(),
                target: target.to_owned(),
                kind: kind.to_owned(),
                count: 0,
                at: stats.at,
                evidence: evidence.to_owned(),
                import_turn: None,
            });
        relation.count = relation.count.saturating_add(stats.count);
        relation.at = relation.at.max(stats.at);
    };

    if !sessions.is_empty() {
        let ids = sessions.keys().copied().collect::<Vec<_>>();
        if let Ok(visible_json) = serde_json::to_string(&ids) {
            if let Ok(rows) = query(db, MESSAGES_SQL, [&visible_json]) {
                for (sender, recipient, stats) in rows {
                    if let (Some(source), Some(target)) = (
                        sessions.get(sender.as_str()),
                        sessions.get(recipient.as_str()),
                    ) {
                        insert(
                            source,
                            target,
                            "message",
                            "Received message recorded by Conductor",
                            stats,
                        );
                    }
                }
            }
        }
    }

    for reference in REFERENCES {
        for (source_id, target_id, stats) in references(db, reference) {
            if let (Some(source), Some(target)) = (
                endpoint(reference.source, &source_id),
                endpoint(reference.target, &target_id),
            ) {
                insert(source, target, reference.kind, reference.evidence, stats);
            }
        }
    }
    merged.into_values().collect()
}

const RECEIPT_PAGE_SIZE: usize = 20;

#[derive(Serialize)]
pub struct Receipt {
    pub at: i64,
    pub text: String,
    pub index: i64,
}

#[derive(Default, Serialize)]
pub struct ReceiptPage {
    pub messages: Vec<Receipt>,
    pub before: Option<i64>,
}

// Resolve opaque graph keys to the sessions in the latest index before querying a pair.
impl crate::discovery::Engine {
    pub fn receipts(
        &self,
        source: &str,
        target: &str,
        before: Option<i64>,
    ) -> Result<ReceiptPage, String> {
        let session = |key: &str| {
            key.strip_prefix("agent:")
                .and_then(|id| self.sessions.get(id))
        };
        let (Some(from), Some(to)) = (session(source), session(target)) else {
            return Err("The selected pair is no longer indexed.".into());
        };
        let db = self.db().map_err(|_| "Cannot open the Conductor index.")?;
        read_receipts(&db, from, to, before).map_err(|_| "Could not load received messages.".into())
    }
}

fn read_receipts(
    db: &Connection,
    from: &str,
    to: &str,
    before: Option<i64>,
) -> rusqlite::Result<ReceiptPage> {
    // Convert the exclusive cursor to an inclusive bound to keep the SQL range indexable.
    let upper_index = match before {
        Some(i64::MIN) => return Ok(ReceiptPage::default()),
        Some(index) => index - 1,
        None => i64::MAX,
    };
    let mut statement = db.prepare_cached(
        "SELECT COALESCE(CAST(ROUND(unixepoch(received_at, 'subsec') * 1000) AS INTEGER), 0),
                substr(json_extract(content, '$.message'), 1, 4001), session_index
         FROM session_events WHERE session_id = ?1 AND event_type = 'userMessage'
           AND reverted_at IS NULL AND session_index <= ?3 AND CASE WHEN json_valid(content)
           THEN json_extract(content, '$.senderSessionId') = ?2
             AND json_type(content, '$.message') = 'text' ELSE 0 END
         ORDER BY session_index DESC LIMIT ?4",
    )?;
    let rows = statement.query_map(
        params![to, from, upper_index, RECEIPT_PAGE_SIZE + 1],
        |row| {
            let mut text: String = row.get(1)?;
            if text.chars().count() > 4000 {
                text.pop();
                text.push('…');
            }
            Ok(Receipt {
                at: row.get(0)?,
                text,
                index: row.get(2)?,
            })
        },
    )?;
    let mut messages = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let before = if messages.len() > RECEIPT_PAGE_SIZE {
        messages.truncate(RECEIPT_PAGE_SIZE);
        messages.last().map(|message| message.index)
    } else {
        None
    };
    Ok(ReceiptPage { messages, before })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(id: &str) -> Agent {
        Agent {
            id: format!("s:{id}"),
            sid: format!("native-{id}"),
            ..Agent::default()
        }
    }

    fn space(id: &str) -> Space {
        Space {
            id: id.into(),
            ..Space::default()
        }
    }

    #[test]
    fn aggregates_directional_received_messages_for_visible_sessions() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "PRAGMA trusted_schema=OFF;
             CREATE TABLE session_events (
                session_id TEXT, event_type TEXT, content TEXT, received_at TEXT, reverted_at TEXT,
                session_index INTEGER
             );
             CREATE INDEX session_events_type ON session_events(event_type);",
        )
        .unwrap();
        for (index, (to, kind, from, at, reverted_at)) in [
            ("b", "userMessage", "a", "2026-01-01T00:00:00.000Z", None),
            (
                "b",
                "userMessage",
                "a",
                "2025-12-31T16:00:00.123-08:00",
                None,
            ),
            ("a", "userMessage", "b", "2026-01-01T00:00:00.001Z", None),
            (
                "b",
                "userMessage",
                "a",
                "2026-01-01T00:00:00.999Z",
                Some("reverted"),
            ),
            ("b", "agent", "a", "2026-01-01T00:00:00.999Z", None),
            (
                "b",
                "userMessage",
                "hidden",
                "2026-01-01T00:00:00.999Z",
                None,
            ),
            (
                "hidden",
                "userMessage",
                "a",
                "2026-01-01T00:00:00.999Z",
                None,
            ),
            (
                "b",
                "userMessage",
                "native-a",
                "2026-01-01T00:00:00.999Z",
                None,
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let content = serde_json::json!({"senderSessionId": from, "message": "Never expose this fixture text"}).to_string();
            db.execute(
                "INSERT INTO session_events VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![to, kind, content, at, reverted_at, index],
            )
            .unwrap();
        }
        db.execute_batch(
            "INSERT INTO session_events VALUES
                ('b', 'userMessage', 'invalid JSON', '2026-01-01T00:00:00Z', NULL, 8),
                ('b', 'userMessage', '{}', '2026-01-01T00:00:00Z', NULL, 9);",
        )
        .unwrap();
        let relations = database_relations(&db, &[], &[agent("a"), agent("b")]);
        assert_eq!(relations.len(), 2);
        let messages = read_receipts(&db, "a", "b", None).unwrap().messages;
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].at, 1_767_225_600_123);
        assert_eq!(
            read_receipts(&db, "b", "a", None).unwrap().messages.len(),
            1
        );
        assert!(crate::discovery::Engine::default()
            .receipts("agent:s:a", "agent:s:b", None)
            .is_err());
        assert_eq!(relations[0].source, "agent:s:a");
        assert_eq!(relations[0].target, "agent:s:b");
        assert_eq!(relations[0].kind, "message");
        assert_eq!(relations[0].count, 2);
        assert_eq!(relations[0].at, 1_767_225_600_123);
        assert_eq!(relations[1].source, "agent:s:b");
        assert_eq!(relations[1].target, "agent:s:a");
        assert_eq!(relations[1].count, 1);
        assert!(!serde_json::to_string(&relations)
            .unwrap()
            .contains("fixture text"));
    }

    #[test]
    fn pages_receipts_by_index_across_new_arrivals_and_excludes_other_pairs() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE session_events (
                session_id TEXT, event_type TEXT, content TEXT, received_at TEXT, reverted_at TEXT,
                session_index INTEGER
            );
            CREATE UNIQUE INDEX session_events_session_index ON session_events(session_id, session_index);",
        )
        .unwrap();
        let insert = |to: &str, from: &str, index: i64, message: &str| {
            let content = serde_json::json!({"senderSessionId": from, "message": message});
            db.execute(
                "INSERT INTO session_events VALUES (?1, 'userMessage', ?2, '2026-01-01T00:00:00Z', NULL, ?3)",
                params![to, content.to_string(), index],
            )
            .unwrap();
        };
        for index in 1..=41 {
            insert("b", "a", index, &format!("Receipt {index}"));
        }
        insert("b", "other", 42, "From somebody else");
        insert("a", "b", 1, "Opposite direction");
        let first = read_receipts(&db, "a", "b", None).unwrap();
        assert_eq!(first.messages.len(), 20);
        assert_eq!(first.messages[0].index, 41);
        assert_eq!(first.before, Some(22));

        let long = "界".repeat(4050);
        insert("b", "a", 43, &long);
        let second = read_receipts(&db, "a", "b", first.before).unwrap();
        assert_eq!(second.messages.len(), 20);
        assert_eq!(second.messages[0].index, 21);
        assert_eq!(second.before, Some(2));
        let last = read_receipts(&db, "a", "b", second.before).unwrap();
        assert_eq!(last.messages.len(), 1);
        assert_eq!(last.messages[0].index, 1);
        assert_eq!(last.before, None);

        let refreshed = read_receipts(&db, "a", "b", None).unwrap();
        assert_eq!(refreshed.messages[0].index, 43);
        assert_eq!(
            refreshed.messages[0].text,
            format!("{}…", "界".repeat(4000))
        );
        assert!(read_receipts(&db, "a", "other", None)
            .unwrap()
            .messages
            .is_empty());
        let reverse = read_receipts(&db, "b", "a", None).unwrap();
        assert_eq!(reverse.messages.len(), 1);
        assert_eq!(reverse.messages[0].text, "Opposite direction");
    }

    #[test]
    fn reads_creation_fork_and_workspace_links_with_both_endpoints_visible() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE sessions(id TEXT, created_by_session_id TEXT, fork_source_session_id TEXT);
             INSERT INTO sessions VALUES ('b', 'a', 'a'), ('hidden', 'a', 'b');
             CREATE TABLE workspaces(id TEXT, created_by_session_id TEXT, parent_workspace_id TEXT,
                                     fork_source_session_id TEXT, created_at TEXT);
             INSERT INTO workspaces VALUES ('w2', 'b', 'w1', 'a', '2026-01-01T00:00:01Z');
             CREATE TABLE workspace_links(source_workspace_id TEXT, target_workspace_id TEXT, created_at TEXT);
             INSERT INTO workspace_links VALUES
                ('w2', 'w1', '2026-01-01T00:00:02Z'),
                ('w2', 'w1', '2026-01-01T00:00:03Z'),
                ('w2', 'hidden', '2026-01-01T00:00:04Z');",
        )
        .unwrap();
        let relations =
            database_relations(&db, &[space("w1"), space("w2")], &[agent("a"), agent("b")]);
        let edges = relations
            .iter()
            .map(|edge| {
                (
                    edge.source.as_str(),
                    edge.target.as_str(),
                    edge.kind.as_str(),
                    edge.count,
                    edge.at,
                )
            })
            .collect::<Vec<_>>();
        assert_eq!(
            edges,
            [
                ("agent:s:a", "agent:s:b", "create", 1, 0),
                ("agent:s:a", "agent:s:b", "fork", 1, 0),
                ("agent:s:a", "space:w2", "fork", 1, 1_767_225_601_000),
                ("agent:s:b", "space:w2", "create", 1, 1_767_225_601_000),
                ("space:w1", "space:w2", "create", 1, 1_767_225_601_000),
                ("space:w2", "space:w1", "link", 2, 1_767_225_603_000),
            ]
        );
    }

    #[test]
    fn optional_relationship_columns_can_be_missing_independently() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE sessions(id TEXT, created_by_session_id TEXT);
             INSERT INTO sessions VALUES ('b', 'a');",
        )
        .unwrap();
        let relations = database_relations(&db, &[], &[agent("a"), agent("b")]);
        assert_eq!(relations.len(), 1);
        assert_eq!(relations[0].kind, "create");
    }
}
