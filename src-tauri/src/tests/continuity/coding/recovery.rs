//! Pre-registered opt-in study. The only workspace here belongs to import_fixture.
//! Neither the installed CLI's real state nor user checkouts are copied.
use super::super::{execute_model, import_fixture, CID, SID};
use super::*;
const ALTERNATIVE: &str = "qwen2.5-coder:32b";

fn snapshot(from: &Path, to: &Path) {
    assert!(!to.exists());
    fs::create_dir(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let kind = entry.file_type().unwrap();
        let dest = to.join(entry.file_name());
        if kind.is_dir() {
            snapshot(&entry.path(), &dest)
        } else if kind.is_file() {
            fs::copy(entry.path(), dest).unwrap();
        }
        // Ignore temporary sockets and symlinks, including CLI alias links.
    }
}

fn rollouts(path: &Path, id: &str, files: &mut Vec<PathBuf>) {
    for item in fs::read_dir(path).unwrap() {
        let item = item.unwrap();
        let kind = item.file_type().unwrap();
        if kind.is_dir() {
            rollouts(&item.path(), id, files)
        } else if kind.is_file()
            && item
                .file_name()
                .to_string_lossy()
                .ends_with(&format!("-{id}.jsonl"))
        {
            files.push(item.path());
        }
    }
}

fn thread_bytes(home: &Path, id: &str) -> Vec<u8> {
    let mut found = vec![];
    rollouts(&home.join(".codex/sessions"), id, &mut found);
    assert_eq!(found.len(), 1);
    fs::read(&found[0]).unwrap()
}
pub(super) fn requested_model(before: &[u8], after: &[u8], id: &str, model: &str) -> bool {
    if !after.starts_with(before) {
        return false;
    }
    let rows = |v: &[u8]| {
        v.split(|b| *b == b'\n')
            .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
            .collect::<Vec<_>>()
    };
    let prior = rows(before);
    let appended = rows(&after[before.len()..]);
    let contexts: Vec<_> = appended
        .iter()
        .filter(|r| r["type"] == "turn_context")
        .collect();
    prior
        .iter()
        .any(|r| r["type"] == "session_meta" && r["payload"]["id"] == id)
        && !contexts.is_empty()
        && contexts.iter().all(|r| r["payload"]["model"] == model)
}

#[test]
fn identity_needs_a_fresh_turn_context_and_an_unmodified_prefix() {
    let before = br#"{"type":"session_meta","payload":{"id":"first"}}
{"type":"turn_context","payload":{"model":"old"}}
"#;
    let after = [
        before.as_slice(),
        br#"{"type":"turn_context","payload":{"model":"new"}}"#,
    ]
    .concat();
    assert!(requested_model(before, &after, "first", "new"));
    assert!(!requested_model(before, &after, "first", "old"));
    assert!(!requested_model(before, &after, "different", "new"));
    assert!(!requested_model(before, before, "first", "old"));
    assert!(!requested_model(before, &after[1..], "first", "new"));
}

fn protect(case: &Case, home: &Path, transcript: &Path, original: &[u8]) {
    assert_eq!(fs::read(transcript).unwrap(), original);
    let project = home.join("project");
    assert_eq!(fs::read_dir(&project).unwrap().count(), 2);
    assert_eq!(
        fs::read_to_string(project.join("example.py")).unwrap(),
        case.source
    );
    assert_eq!(
        fs::read_to_string(project.join("prior-work.txt")).unwrap(),
        UNRELATED
    );
}

struct Attempt {
    verdict: Value,
    row: Value,
}
fn validate(
    case: &Case,
    home: &Path,
    tests: &[Value],
    turn: &Turn,
    id: &str,
    model: &str,
    prefix: &[u8],
) -> Attempt {
    let start = Instant::now();
    let session = turn.id.as_deref() == Some(id);
    let model_ok = requested_model(prefix, &thread_bytes(home, id), id, model);
    let verdict = apply_and_check(
        case,
        tests,
        home,
        &home.join("project/example.py"),
        turn,
        session && model_ok,
    );
    let row = json!({
        "model":model,"turn_ms":turn.elapsed_ms,"validation_ms":start.elapsed().as_millis(),
        "complete":turn.complete,"session_verified":session,"model_in_new_turn_context":model_ok,
        "tool_attempts":turn.tool_attempts(),"usage":turn.usage,"accepted":accepted(&verdict),
        "target_passed":verdict["passed"],"helper_passed":verdict["prior_passed"],
        "candidate_allowed":verdict["candidate_allowed"],"client_error":turn.failure.is_some()
    });
    Attempt { row, verdict }
}

#[test]
#[ignore = "Local Ollama only. Requires both study models, UAC_TEST_CODEX and macOS. See docs/RECOVERY_STUDY.md."]
fn paired_recovery_from_rejected_candidates() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    let mut seen = HashSet::new();
    let mut fully_verified = true;
    for round in 0..2 {
        for (index, case) in CASES.iter().enumerate() {
            let (fixture, transcript, launcher) = import_fixture();
            let home = &fixture.e.home;
            let project = home.join("project");
            let reference = project.join("example.py");
            fs::create_dir(home.join(".tmp")).unwrap();
            fs::write(&reference, case.source).unwrap();
            fs::write(project.join("prior-work.txt"), UNRELATED).unwrap();
            install_loopback_launcher(&launcher, &binary, home, &project);
            let state = home.join(".codex");
            config(&state);
            let mut tests: Vec<Value> = serde_json::from_str(case.cases).unwrap();
            let ordinary = tests.len();
            tests.extend(serde_json::from_str::<Vec<Value>>(case.holdouts).unwrap());
            let baseline = evaluate(case, &tests, home, &reference, &reference);
            assert_eq!(baseline["candidate_allowed"], true);
            assert_ne!(baseline["passed"], baseline["total"]);
            let (_, setup) = coding_prompts(case);
            seed_claude_transcript(&transcript, &setup);
            let original = fs::read(&transcript).unwrap();
            let import_start = Instant::now();
            let imported = fixture
                .e
                .import_plan(&format!("s:{CID}"))
                .and_then(|p| p.run(&p.preview()?.revision));
            let mut row = json!({"case":case.name,"round":round+1,"target_total":tests.len(),"helper_total":3,
                "import_ms":import_start.elapsed().as_millis(),"imported":imported.is_ok(),"retries":[]});
            let Ok(id) = imported else {
                fully_verified = false;
                eprintln!("recovery {row}");
                continue;
            };
            assert!(uuid(&id) && id != SID && seen.insert(id.clone()));
            let before = thread_bytes(home, &id);
            let primary = execute(&launcher, home, "initial", Some(&id), REQUEST);
            protect(case, home, &transcript, &original);
            let initial = validate(case, home, &tests, &primary, &id, MODEL, &before);
            row["initial"] = initial.row;
            let first = &row["initial"];
            fully_verified &= identity(first);
            if !accepted(&initial.verdict) && identity(first) {
                if let Some((feedback, disclosed)) =
                    repair_feedback(&initial.verdict, &tests[..ordinary])
                {
                    let prompt = format!("{feedback}\n{REQUEST}");
                    row["disclosed_ordinary_test"] = json!(disclosed);
                    let checkpoint = home.join("checkpoint");
                    let start = Instant::now();
                    let failed = thread_bytes(home, &id);
                    fs::rename(&state, &checkpoint).unwrap();
                    row["checkpoint_ms"] = json!(start.elapsed().as_millis());
                    let mut order = [MODEL, ALTERNATIVE];
                    if (index + round) % 2 == 1 {
                        order.reverse()
                    }
                    for (seq, model) in order.into_iter().enumerate() {
                        let start = Instant::now();
                        snapshot(&checkpoint, &state);
                        assert_eq!(thread_bytes(home, &id), failed);
                        let restore = start.elapsed().as_millis();
                        let tag = format!("repair-{seq}");
                        let turn = execute_model(&launcher, home, &tag, Some(&id), &prompt, model);
                        protect(case, home, &transcript, &original);
                        let mut result = validate(case, home, &tests, &turn, &id, model, &failed);
                        fully_verified &= identity(&result.row);
                        let repeated = result.verdict["replacement"].is_string()
                            && result.verdict["replacement"] == initial.verdict["replacement"];
                        result.row["repeated_candidate"] = json!(repeated);
                        result.row["repeated_output"] = json!(turn.answer == primary.answer);
                        result.row["restore_ms"] = json!(restore);
                        result.row["identical_start"] = json!(true);
                        if repeated {
                            result.row["accepted"] = json!(false)
                        }
                        row["retries"].as_array_mut().unwrap().push(result.row);
                        fs::rename(&state, home.join(tag)).unwrap();
                    }
                }
            }
            row["project_and_source_unchanged"] = json!(true);
            eprintln!("recovery {row}");
        }
    }
    assert!(
        fully_verified,
        "Unverified turns must remain in the study report"
    );
}

fn identity(entry: &Value) -> bool {
    entry["complete"] == true
        && entry["session_verified"] == true
        && entry["model_in_new_turn_context"] == true
        && entry["tool_attempts"] == 0
        && entry["client_error"] == false
}
