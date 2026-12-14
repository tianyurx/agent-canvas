use super::*;

const SHA: &str = "70171174cea928310108e01c6fcbe27c5c5827a60862e39c10e66b0a67f7221f";
const WHEN: &str = "2026-12-13T15:05:01.834Z";
const TURN: &str = "01a26fef-94b7-7af0-bff6-e141ce3f5843";

fn event(payload: Value) -> Value {
    json!({"timestamp":WHEN,"type":"event_msg","payload":payload})
}

fn history(root: &Path) -> Vec<Value> {
    vec![
        json!({"timestamp":WHEN, "type":"session_meta", "payload":{
            "id":TARGET,"session_id":TARGET,"cwd":root
        }}),
        event(json!({"type":"task_started","turn_id":"external-import-turn-1"})),
        event(json!({"type":"user_message","message":"original request"})),
        event(json!({"type":"agent_message","message":"original reply"})),
        event(json!({"type":"agent_message","message":"<EXTERNAL SESSION IMPORTED>"})),
        event(json!({"type":"token_count"})),
        event(json!({"type":"task_complete","turn_id":"external-import-turn-1"})),
        event(
            json!({"type":"thread_settings_applied","thread_id":TARGET,"thread_settings":{"cwd":root}}),
        ),
    ]
}

fn follow_up(turn: &str) -> Vec<Value> {
    vec![
        event(json!({"type":"task_started","turn_id":turn})),
        // Context supplied by the CLI is separate from the human's instruction.
        json!({"timestamp":WHEN,"type":"response_item","payload":{"role":"user","type":"message"}}),
        event(json!({"type":"user_message","message":"sensitive request"})),
        event(json!({"type":"agent_message","message":"sensitive reply"})),
        event(
            json!({"type":"task_complete","turn_id":turn,"last_agent_message":"sensitive reply"}),
        ),
    ]
}

fn write(path: &Path, rows: &[Value]) {
    let lines: String = rows.iter().map(|r| format!("{r}\n")).collect();
    fs::write(path, lines).unwrap();
}

#[test]
fn ledger_confirmation_needs_a_unique_source_target_revision_and_time() {
    let f = Fixture::new();
    let source = f.source(SOURCE);
    let other = f.source(SECOND);
    let check = || confirmed(&f.0, TARGET, &source, SHA);
    let now = chrono::Utc::now().timestamp();
    let original = import(&source, TARGET, now);
    f.ledger(&[original.clone(), import(&other, SECOND, now)]);
    assert!(check());
    assert!(!confirmed(&f.0, TARGET, &other, SHA));
    assert!(!confirmed(&f.0, TARGET, &source, &"0".repeat(64)));
    f.ledger(&[original.clone(), original.clone()]);
    assert!(!check());
    f.ledger(&[original, import(&other, TARGET, now)]);
    assert!(!check());
    for invalid in [0, -1, i64::MAX] {
        f.ledger(&[import(&source, TARGET, invalid)]);
        assert!(!check());
    }
}

#[test]
fn import_copy_and_resuming_without_a_user_turn_are_not_replies() {
    let f = Fixture::new();
    let path = f.source(TARGET);
    let h = history(&f.0);
    for end in 0..h.len() - 1 {
        write(&path, &h[..end]);
        assert!(inspect(&path, TARGET).is_none());
    }
    for end in h.len() - 1..=h.len() {
        write(&path, &h[..end]);
        let initial = inspect(&path, TARGET).unwrap();
        assert_eq!(initial.state, State::Pristine);
        assert_eq!(initial.cwd, f.0);
        assert!(initial.turn_id.is_none());
    }
    let mut rows = h;
    rows.extend(follow_up(TURN));
    for (end, state) in [
        (9, None),
        (10, None),
        (11, Some(State::Started)),
        (12, Some(State::Started)),
        (13, Some(State::Replied)),
    ] {
        write(&path, &rows[..end]);
        assert_eq!(inspect(&path, TARGET).map(|p| p.state), state);
    }
    rows.extend(follow_up(SECOND));
    let last = rows.last_mut().unwrap();
    *last = event(json!({"type":"turn_aborted","turn_id":SECOND,"reason":"interrupted"}));
    write(&path, &rows);
    let aborted = inspect(&path, TARGET).unwrap();
    assert_eq!(aborted.state, State::Interrupted);
    assert_eq!(aborted.turn_id.as_deref(), Some(SECOND));
    *rows.last_mut().unwrap() =
        event(json!({"type":"task_complete","turn_id":SECOND,"error":{"message":"private"}}));
    write(&path, &rows);
    assert_eq!(inspect(&path, TARGET).unwrap().state, State::Failed);
}

#[test]
fn reply_needs_the_same_request_model_final_answer_and_last_turn() {
    let f = Fixture::new();
    let path = f.source(TARGET);
    let mut rows = history(&f.0);
    rows.extend(follow_up(TURN));
    let check = |id, message, model, answer| {
        inspect_request(
            &path,
            TARGET,
            Some(ExpectedTurn {
                id,
                message,
                end: ExpectedEnd::Reply { model, answer },
            }),
        )
    };
    let valid = || check(TURN, "sensitive request", "reviewed", "sensitive reply");
    write(&path, &rows);
    assert!(valid().is_none());
    rows.insert(
        9,
        json!({"timestamp":WHEN,"type":"turn_context",
        "payload":{"turn_id":TURN, "model":"reviewed","cwd":f.0}}),
    );
    write(&path, &rows);
    assert_eq!(valid().unwrap().native_turns, 1);
    assert!(check(SECOND, "sensitive request", "reviewed", "sensitive reply").is_none());
    assert!(check(TURN, "original request", "reviewed", "sensitive reply").is_none());
    assert!(check(TURN, "sensitive request", "other", "sensitive reply").is_none());
    assert!(check(TURN, "sensitive request", "reviewed", "sensitive reply ").is_none());
    let mut conflict = rows.clone();
    conflict.insert(10, rows[9].clone());
    conflict[10]["payload"]["model"] = json!("other");
    write(&path, &conflict);
    assert!(valid().is_none());
    let mut duplicate = rows.clone();
    duplicate.insert(12, rows[11].clone());
    write(&path, &duplicate);
    assert!(valid().is_none());
    write(&path, &rows[..rows.len() - 1]);
    assert!(valid().is_none());
    rows.extend(follow_up(SECOND));
    write(&path, &rows);
    assert!(valid().is_none());
}

#[test]
fn recovery_matches_only_a_single_request_in_the_last_confirmed_interruption() {
    let f = Fixture::new();
    let path = f.source(TARGET);
    let mut rows = history(&f.0);
    rows.extend(follow_up(TURN));
    let check = |turn, msg| {
        inspect_request(
            &path,
            TARGET,
            Some(ExpectedTurn {
                id: turn,
                message: msg,
                end: ExpectedEnd::Interrupted,
            }),
        )
    };
    let valid = || check(TURN, "sensitive request");
    write(&path, &rows);
    assert!(valid().is_none());
    *rows.last_mut().unwrap() =
        event(json!({"type":"turn_aborted","turn_id":TURN,"reason":"interrupted"}));
    write(&path, &rows);
    assert_eq!(valid().unwrap().native_turns, 1);
    assert!(check(TURN, "stale request").is_none());
    assert!(check(SECOND, "sensitive request").is_none());
    let mut duplicate = rows.clone();
    duplicate.insert(11, rows[10].clone());
    write(&path, &duplicate);
    assert!(valid().is_none());
    write(&path, &rows[..rows.len() - 1]);
    assert!(valid().is_none());
    rows.extend(follow_up(SECOND));
    write(&path, &rows);
    assert!(valid().is_none());
    let latest = inspect(&path, TARGET).unwrap();
    assert_eq!(latest.native_turns, 2);
    let previous = latest.turn(0).unwrap().previous_interruption.unwrap();
    assert_eq!(previous.id, TURN);
    assert!(latest
        .turn(previous.started + 1)
        .unwrap()
        .previous_interruption
        .is_none());
    assert_eq!(latest.turn_id.as_deref(), Some(SECOND));
    rows.extend(follow_up(SOURCE));
    write(&path, &rows);
    assert!(inspect(&path, TARGET)
        .unwrap()
        .previous_interruption
        .is_none());
}

#[test]
fn reject_unrelated_torn_rolled_back_or_conflicting_rollout_records() {
    let f = Fixture::new();
    let path = f.source(TARGET);
    let mut rows = history(&f.0);
    rows.extend(follow_up(TURN));
    for (index, field, value) in [
        (0, "id", json!(SECOND)),
        (0, "session_id", json!(SECOND)),
        (0, "parent_thread_id", json!(SECOND)),
        (4, "message", json!("unverified import")),
        (6, "turn_id", json!("external-import-turn-2")),
        (7, "thread_id", json!(SECOND)),
        (8, "turn_id", json!("external-import-turn-2")),
        (11, "phase", json!("commentary")),
        (12, "turn_id", json!(SECOND)),
        (12, "last_agent_message", json!("other reply")),
    ] {
        let mut changed = rows.clone();
        changed[index]["payload"][field] = value;
        write(&path, &changed);
        assert!(inspect(&path, TARGET).is_none(), "{index} {field}");
    }
    let mut second_import = history(&f.0);
    let mut append = history(&f.0);
    append[1]["payload"]["turn_id"] = json!("external-import-turn-2");
    append[6]["payload"]["turn_id"] = json!("external-import-turn-2");
    second_import.extend_from_slice(&append[1..]);
    write(&path, &second_import);
    assert!(inspect(&path, TARGET).is_none());
    rows.push(event(json!({"type":"thread_rolled_back","num_turns":1})));
    write(&path, &rows);
    assert!(inspect(&path, TARGET).is_none());
    write(&path, &rows[..8]);
    let original = fs::read_to_string(&path).unwrap();
    for torn in [
        original.trim_end().to_owned(),
        format!("{original}{{"),
        format!("{original}{{\n"),
    ] {
        fs::write(&path, torn).unwrap();
        assert!(inspect(&path, TARGET).is_none());
    }
    fs::File::create(&path)
        .unwrap()
        .set_len(progress::MAX_ROLLOUT + 1)
        .unwrap();
    assert!(inspect(&path, TARGET).is_none());
}

#[test]
fn graph_updates_evidence_without_republishing_text_or_changing_link_counts() {
    let f = Fixture::new();
    let source = f.source(SOURCE);
    let path = f.source(TARGET);
    let agents = [
        agent("s:source", "claude", SOURCE, "session"),
        agent("l:target", "codex", TARGET, "local"),
    ];
    let files = HashMap::from([
        ("s:source".into(), source.clone()),
        ("l:target".into(), path.clone()),
    ]);
    let import_at = crate::discovery::millis(WHEN) / 1000;
    let original = import(&source, TARGET, import_at);
    f.ledger(std::slice::from_ref(&original));
    let evidence = || {
        let links = collect(&f.0, &files, &agents);
        assert_eq!(links.len(), 1);
        let link = &links[0];
        assert_eq!(link.kind, "import");
        assert_eq!(link.at, import_at * 1000);
        assert_eq!(link.count, 1);
        assert!(!link.evidence.contains("sensitive") && !link.evidence.contains(TURN));
        link.evidence.clone()
    };
    let mut rows = history(&f.0);
    write(&path, &rows);
    assert!(evidence().contains("No subsequent"));
    rows.extend(follow_up(TURN));
    write(&path, &rows);
    assert!(evidence().contains("recorded a reply"));
    f.ledger(&[import(&source, TARGET, import_at + 1)]);
    assert!(collect(&f.0, &files, &agents)[0]
        .evidence
        .contains("unconfirmed"));
    write(&path, &rows[..8]);
    assert!(collect(&f.0, &files, &agents)[0]
        .evidence
        .contains("No subsequent"));
    write(&path, &rows);
    f.ledger(&[original, import(&f.source(SECOND), TARGET, import_at)]);
    assert!(evidence().contains("unconfirmed"));
}
