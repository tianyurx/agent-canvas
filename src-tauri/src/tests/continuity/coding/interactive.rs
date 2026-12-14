//! Tests the same import, review, send and cancel controller used by Tauri.
//! No production account, target history or project is accessed.
use super::{git::git, *};
use crate::{
    codex_import::continuation::Controller,
    import_links::{inspect, State},
};
use std::sync::{Arc, Mutex};

mod prospective;

#[derive(Clone, Copy)]
enum Recovery {
    History,
    Restart,
    RestartWithRequirement,
    RestartWithCheck,
    RestartWithSwitch,
    RepeatRequirement,
    Canvas(&'static str),
    BoundaryCue,
    Revoke(&'static str),
}

// The synthetic home has no credentials. Exercise a metadata change without
// ever creating or replacing a real login or contacting a hosted provider.
fn blocked_switch(home: &Path, controller: &Controller, engine: &crate::Shared, ticket: &str) {
    let marker = home.join(".codex/auth.json");
    fs::File::create_new(&marker).unwrap();
    let blocked = controller.send(
        engine,
        ticket,
        "This private draft must never reach the model",
    );
    fs::remove_file(&marker).unwrap();
    assert_eq!(blocked.status, "notSent");
    assert!(blocked.account_changed && blocked.review_available);
    assert!(!blocked.recoverable && blocked.turn.is_none() && blocked.answer.is_none());
    let replay = controller.send(engine, ticket, REQUEST);
    assert_eq!(replay.status, "notSent");
    assert!(!replay.review_available);
}

fn local(
    binary: &Path,
    case: &Case,
    interrupt: bool,
    requested: Option<&str>,
    recover: Option<Recovery>,
) -> bool {
    let (mut fixture, transcript, launcher) = super::super::import_fixture();
    let home = fixture.e.home.clone();
    let project = home.join("project");
    let reference = project.join("example.py");
    let unrelated = project.join("prior-work.txt");
    fs::create_dir(home.join(".tmp")).unwrap();
    fs::write(&reference, case.source).unwrap();
    fs::write(&unrelated, UNRELATED).unwrap();
    git(&project, &["init", "-b", "main"]);
    git(&project, &["add", "example.py"]);
    git(&project, &["commit", "-m", "fixture"]);
    git(&project, &["add", "prior-work.txt"]);
    fs::write(project.join("scratch.txt"), "untracked fixture").unwrap();
    let mut original = git::Checkout::read(&project);
    let original_index = fs::read(project.join(".git/index")).unwrap();
    let head = String::from_utf8(git(&project, &["rev-parse", "HEAD"])).unwrap();
    install_loopback_launcher(&launcher, binary, &home, &project);
    config(&home.join(".codex"));
    let mut tests: Vec<Value> = serde_json::from_str(case.cases).unwrap();
    tests.extend(serde_json::from_str::<Vec<Value>>(case.holdouts).unwrap());
    let initial = evaluate(case, &tests, &home, &reference, &reference);
    assert_ne!(initial["passed"], initial["total"]);
    let (_, setup) = coding_prompts(case);
    seed_claude_transcript(&transcript, &setup);
    let before = fs::read(&transcript).unwrap();
    let engine = Arc::new(Mutex::new(std::mem::take(&mut fixture.e)));
    let controller = Arc::new(Controller::default());
    let plan = engine
        .lock()
        .unwrap()
        .import_plan(&format!("s:{}", super::super::CID))
        .unwrap();
    let preview = plan.preview().unwrap();
    let checkout = serde_json::to_value(&preview).unwrap()["checkout"].clone();
    assert_eq!(
        checkout,
        json!({"branch":"main","commit":head.trim(),"index":true})
    );
    let rev = preview.revision;
    let t = Instant::now();
    let session = plan.run(&rev).unwrap();
    controller.register(plan, &rev, &session);
    let import_ms = t.elapsed().as_millis();
    assert!(controller
        .review(&engine, super::super::SID, None, None)
        .is_err());
    let path = {
        let mut discovery = engine.lock().unwrap();
        let snapshot = discovery.scan(false, true);
        let target = snapshot.agents.iter().find(|a| a.sid == session).unwrap();
        discovery.files.get(&target.id).unwrap().clone()
    };
    assert_eq!(inspect(&path, &session).unwrap().state, State::Pristine);
    let review_start = Instant::now();
    if matches!(recover, Some(Recovery::RestartWithSwitch)) {
        let obsolete = controller
            .review(&engine, &session, requested, None)
            .unwrap();
        let before = fs::read(&path).unwrap();
        blocked_switch(&home, &controller, &engine, &obsolete.ticket);
        assert_eq!(fs::read(&path).unwrap(), before);
        assert!(controller
            .review(&engine, super::super::SID, requested, None)
            .is_err());
    }
    let review = controller
        .review(&engine, &session, requested, None)
        .unwrap();
    assert_eq!(serde_json::to_value(&review).unwrap()["checkout"], checkout);
    let expected = requested.unwrap_or(MODEL);
    assert_eq!(serde_json::to_value(&review).unwrap()["model"], expected);
    let review_ms = review_start.elapsed().as_millis();
    assert!(controller.review(&engine, &session, None, None).is_err());
    assert_eq!(inspect(&path, &session).unwrap().state, State::Pristine);
    assert_eq!(
        controller.send(&engine, "unknown", REQUEST).status,
        "notSent"
    );
    assert_eq!(
        controller.send(&engine, &review.ticket, " ").status,
        "notSent"
    );
    assert!(!controller.cancel("unknown"));
    let send_start = Instant::now();
    let outcome = thread::scope(|s| {
        let handle = s.spawn(|| controller.send(&engine, &review.ticket, REQUEST));
        let mut started = None;
        while !handle.is_finished() && send_start.elapsed() < Duration::from_secs(30) {
            let status = controller.status(&review.ticket);
            if status.phase == "started" {
                started = status.turn;
                assert_eq!(
                    controller.send(&engine, &review.ticket, REQUEST).status,
                    "notSent"
                );
                if interrupt {
                    assert!(controller.cancel(&review.ticket));
                }
                break;
            }
            thread::sleep(Duration::from_millis(3));
        }
        let outcome = handle.join().unwrap();
        assert_eq!(
            outcome.status,
            if interrupt { "interrupted" } else { "replied" }
        );
        assert!(started.is_some() && started == outcome.turn);
        outcome
    });
    let turn_ms = send_start.elapsed().as_millis();
    assert_eq!(outcome.recoverable, interrupt);
    assert_eq!(outcome.history_matched, !interrupt);
    let record = inspect(&path, &session).unwrap();
    assert_eq!(record.turn_id, outcome.turn);
    assert_eq!(
        record.state,
        if interrupt {
            State::Interrupted
        } else {
            State::Replied
        }
    );
    assert_eq!(
        controller.send(&engine, &review.ticket, REQUEST).status,
        "notSent"
    );
    assert!(controller.review(&engine, &session, None, None).is_err());
    assert!(Arc::new(Controller::default())
        .review(&engine, &session, None, None)
        .is_err());
    // A new index after closing the controller sees only the Codex disk evidence.
    let mut restart = crate::discovery::Engine::default();
    restart.home = home.clone();
    let reloaded = restart.scan(false, true);
    let links: Vec<_> = reloaded
        .relations
        .iter()
        .filter(|link| link.kind == "import")
        .collect();
    assert_eq!(links.len(), 1);
    assert!(links[0]
        .evidence
        .contains(if interrupt { "interruption" } else { "reply" }));
    let turn = links[0].import_turn.as_ref().unwrap();
    assert!(turn.started >= links[0].at && turn.at >= turn.started);
    assert_eq!(turn.status, outcome.status);
    assert_eq!(Some(&turn.id), outcome.turn.as_ref());
    let rows: Vec<Value> = fs::read_to_string(&path)
        .unwrap()
        .lines()
        .map(|row| serde_json::from_str(row).unwrap())
        .collect();
    assert!(rows.iter().any(|r| r["type"] == "turn_context"
        && r["payload"]["model"] == expected
        && r["payload"]["turn_id"] == turn.id));
    let count = rows
        .iter()
        .filter(|r| {
            r["type"] == "event_msg"
                && r["payload"]["type"] == "user_message"
                && r["payload"]["message"] == REQUEST
        })
        .count();
    assert_eq!(count, 1);
    assert!(!rows.iter().any(|r| r["type"] == "response_item"
        && matches!(
            r["payload"]["type"].as_str(),
            Some("function_call" | "custom_tool_call" | "web_search_call" | "local_shell_call")
        )));
    let mut evidence = json!({"case":case.name,"model":expected,"explicit_override":requested.is_some(),"import_ms":import_ms,"review_ms":review_ms,"turn_ms":turn_ms,
        "status":outcome.status,"new_requests":count,"turn_id_matches":true,"graph_after_restart":true,
        "wrong_session_blocked":true,"replay_blocked":true,"observed_tool_calls":0});
    if interrupt {
        assert!(outcome.answer.is_none())
    } else {
        let turn = Turn {
            answer: outcome.answer.unwrap(),
            complete: true,
            ..Turn::default()
        };
        let verdict = apply_and_check(case, &tests, &home, &reference, &turn, true);
        for key in ["passed", "total", "prior_passed", "prior_total"] {
            evidence[key] = verdict[key].clone();
        }
        evidence["candidate_allowed"] = verdict["candidate_allowed"].clone();
        evidence["accepted"] = json!(accepted(&verdict));
        if let Some(reason) = verdict["rejected"].as_str() {
            evidence["rejection"] = json!(reason);
        }
    }
    assert_eq!(fs::read(&transcript).unwrap(), before);
    assert_eq!(fs::read_to_string(&reference).unwrap(), case.source);
    assert_eq!(fs::read_to_string(unrelated).unwrap(), UNRELATED);
    assert_eq!(
        fs::read(project.join(".git/index")).unwrap(),
        original_index
    );
    assert_eq!(git(&project, &["rev-parse", "HEAD"]), head.as_bytes());
    evidence["originals_unchanged"] = json!(true);
    assert!(original == git::Checkout::read(&project));
    eprintln!("interactive {evidence}");
    let Some(strategy) = recover else {
        return true;
    };
    // Compare the application's reviewed follow-up with manual CLI recovery.
    let model = match strategy {
        Recovery::Canvas(selected) => selected,
        _ => MODEL,
    };
    assert!(interrupt && model != expected);
    let first = fs::read(&path).unwrap();
    // Use the first failure in the public baseline in file order. Never
    // expose a holdout or a failed model output from a different attempt.
    let hint = if matches!(strategy, Recovery::RestartWithCheck) {
        let public: Vec<Value> = serde_json::from_str(case.cases).unwrap();
        let (hint, index) = repair_feedback(&initial, &public).unwrap();
        assert!(index.is_some());
        hint
    } else {
        String::new()
    };
    let follow = match strategy {
        Recovery::RestartWithCheck=>format!("The last attempt was interrupted. {hint} {REQUEST}"),
        Recovery::History | Recovery::Canvas(_) | Recovery::Revoke(_) | Recovery::Restart | Recovery::RestartWithSwitch => {
            format!("The last attempt was interrupted. {REQUEST}")
        }
        Recovery::BoundaryCue => format!(
            "The last attempt was interrupted. Check each stated requirement and its boundary cases before returning your answer. {REQUEST}"
        ),
        Recovery::RepeatRequirement | Recovery::RestartWithRequirement => format!(
            "The last attempt was interrupted. {} {REQUEST}",
            case.requirement
        ),
    };
    let mut reported = None;
    let mut history_matched = None;
    let next = if matches!(
        strategy,
        Recovery::Restart
            | Recovery::RestartWithRequirement
            | Recovery::RestartWithCheck
            | Recovery::RestartWithSwitch
    ) {
        let start = Instant::now();
        let key = format!("s:{}", super::super::CID);
        let import = || {
            engine
                .lock()
                .unwrap()
                .import_plan(&key)
                .unwrap()
                .import_preview()
                .unwrap()
        };
        let preview = serde_json::to_value(import()).unwrap();
        assert_eq!(preview["previous"]["status"], "interrupted");
        assert!(preview["previous"].get("checkpoint").is_none());
        assert!(controller
            .save(&engine, &session, super::super::SID)
            .is_err());
        let saved = controller.save(&engine, &session, &turn.id).unwrap();
        assert!(controller.save(&engine, &session, &turn.id).is_err());
        assert!(controller
            .review(&engine, &session, None, Some(&turn.id))
            .is_err());
        let preview = serde_json::to_value(import()).unwrap();
        assert_eq!(preview["previous"]["checkpoint"]["proof"], saved.proof);
        assert_eq!(preview["previous"]["turn"], turn.id);
        assert_eq!(preview["previous"]["session"], session);
        controller.shutdown();
        drop(controller);
        drop(engine);
        // Start a separate test process with a fresh Engine and Controller.
        // The child reads only the fixture and its public instruction. No IDs or tickets cross processes.
        let child = Command::new(env::current_exe().unwrap())
            .args([
                "--exact",
                "tests::continuity::coding::interactive::restart_receiver",
                "--ignored",
                "--nocapture",
                "--test-threads=1",
            ])
            .env_clear()
            .env("HOME", &home)
            .env("UAC_RESTART_RECEIVER", "1")
            .env(
                "UAC_SWITCH_FIXTURE",
                if matches!(strategy, Recovery::RestartWithSwitch) {
                    "1"
                } else {
                    "0"
                },
            )
            .env("UAC_FIXTURE_FOLLOWUP", &follow)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .output()
            .unwrap();
        assert!(
            child.status.success(),
            "Restart receiver failed: {}",
            String::from_utf8_lossy(&child.stderr)
        );
        let output = String::from_utf8(child.stdout).unwrap();
        let result: Value = serde_json::from_str(
            output
                .lines()
                .find_map(|row| row.strip_prefix("receiver "))
                .unwrap(),
        )
        .unwrap();
        assert_eq!(result["session"], session);
        assert_eq!(result["previous"], turn.id);
        assert_eq!(result["checkout"], checkout);
        assert_eq!(result["history_matched"], true);
        history_matched = result["history_matched"].as_bool();
        reported = Some(result["turn"].as_str().unwrap().to_owned());
        Turn {
            id: Some(session.clone()),
            answer: result["answer"].as_str().unwrap().into(),
            complete: true,
            elapsed_ms: start.elapsed().as_millis(),
            ..Turn::default()
        }
    } else if matches!(
        strategy,
        Recovery::Canvas(_) | Recovery::BoundaryCue | Recovery::Revoke(_)
    ) {
        let prior = outcome.turn.as_deref();
        assert!(controller
            .review(&engine, &session, Some(model), Some(super::super::SID))
            .is_err());
        assert!(controller
            .review(&engine, super::super::SID, Some(model), prior)
            .is_err());
        assert!(Arc::new(Controller::default())
            .review(&engine, &session, Some(model), prior)
            .is_err());
        let discarded = controller
            .review(&engine, &session, Some(model), prior)
            .unwrap();
        assert!(controller.cancel(&discarded.ticket));
        let start = Instant::now();
        let verified = controller
            .review(&engine, &session, Some(model), prior)
            .unwrap();
        let details = serde_json::to_value(&verified).unwrap();
        assert_eq!(details["afterTurn"], turn.id);
        assert_eq!(details["checkout"], checkout);
        assert_eq!(details["model"], model);
        assert_eq!(details["workspace"], project.to_str().unwrap());
        assert_ne!(verified.ticket, review.ticket);
        for consumed in [&review.ticket, &discarded.ticket] {
            assert_eq!(
                controller.send(&engine, consumed, &follow).status,
                "notSent"
            );
            assert!(!controller.cancel(consumed));
        }
        if let Recovery::Revoke(mode) = strategy {
            match mode {
                "branch" => {
                    git(&project, &["switch", "-c", "another"]);
                }
                "index" => {
                    git(&project, &["add", "scratch.txt"]);
                }
                "profile" => fs::write(home.join(".codex/auth.json"), "{}").unwrap(),
                "source" => fs::write(&transcript, "changed").unwrap(),
                "busy" => fixture
                    .writer
                    .execute_batch("UPDATE sessions SET status='working'")
                    .unwrap(),
                "closed" => controller.shutdown(),
                "edit" => {
                    let history = fs::read_to_string(&path).unwrap();
                    // The complete instruction contains JSON-escaped quotes on disk.
                    let changed = history.replace("the saved bugfix", "the other bugfix");
                    assert!(changed != history && changed.len() == history.len());
                    fs::write(&path, changed).unwrap();
                }
                "new_turn" => {
                    use std::io::Write;
                    let mut log = fs::OpenOptions::new().append(true).open(&path).unwrap();
                    let id = uuid::Uuid::new_v4().to_string();
                    for payload in [
                        json!({"type":"task_started","turn_id":id}),
                        json!({"type":"user_message","message":"another user"}),
                        json!({"type":"turn_aborted","turn_id":id,"reason":"interrupted"}),
                    ] {
                        writeln!(log,"{}",json!({"timestamp":chrono::Utc::now().to_rfc3339(),"type":"event_msg","payload":payload})).unwrap();
                    }
                    let other = inspect(&path, &session).unwrap();
                    assert_eq!(other.turn_id.as_ref(), Some(&id));
                    assert_eq!(other.state, State::Interrupted);
                }
                _ => unreachable!(),
            }
            let snapshot = fs::read(&path).unwrap();
            let blocked = controller.send(&engine, &verified.ticket, &follow);
            assert_eq!(blocked.status, "notSent");
            assert_eq!(blocked.review_available, mode == "profile");
            assert_eq!(fs::read(&path).unwrap(), snapshot);
            if mode == "profile" {
                fs::remove_file(home.join(".codex/auth.json")).unwrap();
                assert!(controller
                    .review(&engine, &session, Some(model), None)
                    .is_err());
                let fresh = controller
                    .review(&engine, &session, Some(model), prior)
                    .unwrap();
                assert_ne!(fresh.ticket, verified.ticket);
                assert_eq!(
                    controller.send(&engine, &verified.ticket, &follow).status,
                    "notSent"
                );
                assert!(controller.cancel(&fresh.ticket));
                assert_eq!(inspect(&path, &session).unwrap().state, State::Interrupted);
            } else {
                assert!(controller
                    .review(&engine, &session, Some(model), prior)
                    .is_err());
            }
            eprintln!("recovery guard {mode} blocked with no follow-up");
            return true;
        }
        let reply = controller.send(&engine, &verified.ticket, &follow);
        assert_eq!(reply.status, "replied");
        assert!(!reply.recoverable);
        assert!(reply.history_matched);
        history_matched = Some(reply.history_matched);
        assert!(reply.turn.is_some() && reply.turn != outcome.turn);
        reported = reply.turn;
        assert_eq!(
            controller.send(&engine, &verified.ticket, &follow).status,
            "notSent"
        );
        assert!(controller
            .review(&engine, &session, Some(model), prior)
            .is_err());
        assert!(controller
            .review(&engine, &session, None, reported.as_deref())
            .is_err());
        Turn {
            id: Some(session.clone()),
            answer: reply.answer.unwrap(),
            complete: true,
            elapsed_ms: start.elapsed().as_millis(),
            ..Turn::default()
        }
    } else {
        drop(controller);
        super::super::execute_model(&launcher, &home, "recovery", Some(&session), &follow, model)
    };
    let after = fs::read(&path).unwrap();
    assert_eq!(next.id.as_deref(), Some(session.as_str()));
    assert!(recovery::requested_model(&first, &after, &session, model));
    let appended: Vec<Value> = after[first.len()..]
        .split(|&b| b == b'\n')
        .filter(|line| !line.is_empty())
        .map(|line| serde_json::from_slice(line).unwrap())
        .collect();
    let requests: Vec<_> = appended
        .iter()
        .filter(|r| r["type"] == "event_msg" && r["payload"]["type"] == "user_message")
        .collect();
    assert_eq!(requests.len(), 1);
    assert!(!appended.iter().any(|r| r["type"] == "response_item"
        && matches!(
            r["payload"]["type"].as_str(),
            Some("function_call" | "custom_tool_call" | "web_search_call" | "local_shell_call")
        )));
    assert!(requests[0]["payload"]["message"] == follow);
    assert!(next.complete && next.failure.is_none() && next.tool_attempts() == 0);
    let usage = appended
        .iter()
        .rev()
        .find(|r| r["type"] == "event_msg" && r["payload"]["type"] == "token_count")
        .map(|r| &r["payload"]["info"]["last_token_usage"]);
    let latest = inspect(&path, &session).unwrap();
    if reported.is_some() {
        assert_eq!(reported, latest.turn_id);
    }
    assert_eq!(latest.native_turns, 2);
    assert_eq!(latest.state, State::Replied);
    assert!(latest.turn_id.is_some() && latest.turn_id != outcome.turn);
    assert!(appended.iter().any(|r| r["type"] == "turn_context"
        && r["payload"]["model"] == model
        && r["payload"]["turn_id"].as_str() == latest.turn_id.as_deref()));
    let snapshot = restart.scan(false, true);
    let recovered: Vec<_> = snapshot
        .relations
        .iter()
        .filter(|r| r.kind == "import")
        .collect();
    assert_eq!(recovered.len(), 1);
    let receipt = recovered[0].import_turn.as_ref().unwrap();
    let previous = receipt.previous_interruption.as_ref().unwrap();
    assert_eq!(previous.id, turn.id);
    assert!(previous.started <= previous.at && previous.at <= receipt.started);
    assert_eq!(Some(&receipt.id), latest.turn_id.as_ref());
    assert_eq!(receipt.status, "replied");
    assert!(original == git::Checkout::read(&project));
    let verdict = apply_and_check(case, &tests, &home, &reference, &next, true);
    let success = accepted(&verdict);
    if success {
        let baseline = home.join("before.py");
        fs::copy(&reference, &baseline).unwrap();
        original.apply_once(&project, fs::read(home.join("candidate.py")).unwrap());
        assert!(accepted(&evaluate(
            case, &tests, &home, &baseline, &reference
        )));
    }
    assert_eq!(fs::read(&transcript).unwrap(), before);
    assert!(original == git::Checkout::read(&project));
    assert!(!home.join(".codex/auth.json").exists());
    eprintln!(
        "resumed-git {}",
        json!({
            "case":case.name,"stopped_model":expected,"resumed_model":model,
            "canvas_reviewed":reported.is_some(),"history_matched":history_matched,
            "fresh_process":matches!(strategy,Recovery::Restart|Recovery::RestartWithRequirement|Recovery::RestartWithCheck|Recovery::RestartWithSwitch),
            "switch_rechecked":matches!(strategy,Recovery::RestartWithSwitch),
            "public_failure":matches!(strategy,Recovery::RestartWithCheck),
            "requirement_repeated":matches!(strategy,Recovery::RepeatRequirement|Recovery::RestartWithRequirement),
            "same_thread":true,"new_turn":true,"prefix_preserved":true,"one_follow_up":true,
            "graph_recovered":true,"elapsed_ms":next.elapsed_ms,"tool_attempts":next.tool_attempts(),
            "accepted":success,"applied_once_and_replay_blocked":success,"prior_work_unchanged":true,
            "failed_indices":verdict["failed_case_indices"],
            "previous_id_matched":true,
            "boundary_cue":matches!(strategy,Recovery::BoundaryCue),
            "reported_input":usage.and_then(|u|u["input_tokens"].as_u64()),
            "reported_output":usage.and_then(|u|u["output_tokens"].as_u64()),
            "reported_cached":usage.and_then(|u|u["cached_input_tokens"].as_u64()),
            "passed":verdict["passed"],"total":verdict["total"],"helper_passed":verdict["prior_passed"],
            "helper_total":verdict["prior_total"],"rejected":verdict["rejected"]
        })
    );
    success
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX and local qwen3-coder:30b and qwen2.5-coder:32b on Ollama. Synthetic fixtures only."]
fn interactive_import_controller() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    local(&binary, &CASES[0], false, None, None);
    local(&binary, &CASES[1], true, None, None);
    local(&binary, &CASES[2], false, Some("qwen2.5-coder:32b"), None);
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX, Apple Git, Python 3 and two local Ollama models. Synthetic fixtures only."]
fn interrupted_git_model_switch() {
    interrupted_cases(Recovery::History)
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX, Apple Git, Python 3 and two local Ollama models. Synthetic fixtures only."]
fn interrupted_git_with_original_requirement() {
    interrupted_cases(Recovery::RepeatRequirement)
}

#[test]
#[ignore = "Requires a local Codex CLI, two local Ollama models and disposable Mac fixtures"]
fn verified_canvas_recovery() {
    interrupted_cases(Recovery::Canvas(MODEL))
}

#[test]
#[ignore = "Also requires qwen3-coder-next:latest on localhost. Same fixtures and acceptance criteria"]
fn verified_canvas_recovery_alternative() {
    interrupted_cases(Recovery::Canvas("qwen3-coder-next:latest"))
}

#[test]
#[ignore = "Local Ollama only. Uses a separate Mac fixture for each invalidation"]
fn verified_canvas_recovery_guards() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    for mode in [
        "branch", "index", "profile", "source", "busy", "edit", "new_turn", "closed",
    ] {
        local(
            &binary,
            &CASES[0],
            true,
            Some("qwen2.5-coder:32b"),
            Some(Recovery::Revoke(mode)),
        );
    }
}

// A separate prospective run. Two holdouts per task. No feedback or retries.
// The original three-case acceptance tests keep their own independent gates.
#[test]
#[ignore = "Requires an isolated Mac and local Ollama. See docs/CODING_TRIAL.md"]
fn fresh_canvas_recovery() {
    run_cases(Recovery::Canvas(MODEL), &schedule_cases())
}

fn schedule_cases() -> [Case; 3] {
    [
        Case {
            name: "daily-quiet-hours",
            target: "is_quiet",
            helper: "minute_of_day",
            source: "def minute_of_day(value):\n    return value % 1440\n\ndef is_quiet(now, start, end):\n    return start <= now < end\n",
            buggy: "start <= now < end",
            requirement: "All inputs are integer minutes from 0 through 1439. Return a bool for whether now belongs to the daily quiet window. Include start and exclude end. When end is earlier than start the interval passes through midnight. Equal endpoints mean an empty window.",
            cases: "[[[3,1,4],true],[[5,5,8],true],[[8,3,8],false],[[13,7,12],false],[[0,1380,240],true],[[1380,1380,240],true],[[720,1380,240],false],[[3,3,3],false],[[1439,1439,0],true]]",
            holdouts: "[[[0,1439,0],false],[[17,500,500],false]]",
            helper_cases: "[[[-1],1439],[[1440],0],[[44],44]]",
        },
        Case {
            name: "metered-blocks",
            target: "paid_blocks",
            helper: "remaining",
            source: "def remaining(used, free):\n    return max(0, used - free)\n\ndef paid_blocks(used, free, block):\n    return remaining(used, free) // block\n",
            buggy: "remaining(used, free) // block",
            requirement: "Usage and free allowance are nonnegative integers. Block size is a positive integer. Charge nothing up to and including the free allowance. Return the integer count of paid blocks required to cover the excess. A partially used block counts as one.",
            cases: "[[[0,0,1],0],[[3,4,3],0],[[3,3,2],0],[[5,4,8],1],[[8,0,4],2],[[11,0,4],3],[[100,80,20],1],[[101,80,20],2],[[17,9,1],8]]",
            holdouts: "[[[9901,600,37],252],[[31,1,13],3]]",
            helper_cases: "[[[4,9],0],[[6,6],0],[[13,10],3]]",
        },
        Case {
            name: "next-periodic-tick",
            target: "wait_for_tick",
            helper: "phase_at",
            source: "def phase_at(timestamp, period):\n    return timestamp % period\n\ndef wait_for_tick(now, period, phase):\n    return phase - phase_at(now, period)\n",
            buggy: "phase - phase_at(now, period)",
            requirement: "Ticks repeat every period seconds at timestamps phase + k * period for every integer k. The period is a positive integer and phase is an integer from zero through period minus one. Return the strictly positive integer number of seconds until the first tick after now, including when now lies on a tick. Timestamps can be negative.",
            cases: "[[[0,10,0],10],[[0,10,1],1],[[1,10,1],10],[[9,10,0],1],[[19,20,2],3],[[-1,10,0],1],[[-10,10,0],10],[[-14,13,3],4],[[13,1,0],1]]",
            holdouts: "[[[9017,30,29],12],[[-721,17,10],17]]",
            helper_cases: "[[[-1,7],6],[[15,7],1],[[8,8],0]]",
        },
    ]
}

// The first three fixtures informed the hypothesis. The last three are
// prospective. Alternate arm order and use a separate history for every run.
#[test]
#[ignore = "Six isolated local model switches on the initial cases. See docs/EFFICIENCY.md"]
fn paired_boundary_cue_known() {
    run_pairs(&schedule_cases(), 0);
}

// A timeout in one group must never trigger a retry to reach the other.
#[test]
#[ignore = "Six isolated local model switches on unseen cases. See docs/EFFICIENCY.md"]
fn paired_boundary_cue_prospective() {
    let prospective = [
        Case {
            name: "final-batch",
            target: "last_batch",
            helper: "batch_count",
            source: "def batch_count(count, capacity):\n    return (count + capacity - 1) // capacity\n\ndef last_batch(count, capacity):\n    return count % capacity\n",
            buggy: "count % capacity",
            requirement: "Pack a nonnegative integer count into consecutive batches of positive integer capacity. Return the number of items in the last batch, or zero for no items. If all batches are full the last batch is full too.",
            cases: "[[[0,4],0],[[1,4],1],[[3,4],3],[[4,4],4],[[5,4],1],[[8,4],4],[[16,1],1],[[20,3],2],[[100,9],1]]",
            holdouts: "[[[58,29],29],[[57,29],28]]",
            helper_cases: "[[[1,10],1],[[0,16],0],[[8,4],2]]",
        },
        Case {
            name: "quota-percent",
            target: "percent",
            helper: "bounded",
            source: "def bounded(used, limit):\n    return max(0, min(used, limit))\n\ndef percent(used, limit):\n    return 100 * used // limit\n",
            buggy: "100 * used // limit",
            requirement: "Return an integer percentage from 0 to 100 for signed integer usage and a positive integer limit. Treat usage below zero as zero and above the limit as the limit. Round to the nearest whole percent, with exact halves rounded up.",
            cases: "[[[0,7],0],[[-1,4],0],[[9,7],100],[[3,3],100],[[1,3],33],[[2,3],67],[[1,8],13],[[5,8],63],[[43,100],43]]",
            holdouts: "[[[1,200],1],[[1,201],0]]",
            helper_cases: "[[[1,4],1],[[-1,10],0],[[14,7],7]]",
        },
        Case {
            name: "lease-validity",
            target: "is_active",
            helper: "expiry",
            source: "def expiry(created, ttl):\n    return created + ttl\n\ndef is_active(created, ttl, now):\n    return now <= expiry(created, ttl)\n",
            buggy: "now <= expiry(created, ttl)",
            requirement: "A lease covers ttl whole seconds starting at created. Return a boolean for whether the lease covers now. The creation second is included and the expiration second is excluded. Zero duration covers no seconds. Timestamps may be negative. Duration is a nonnegative integer.",
            cases: "[[[0,0,0],false],[[2,5,1],false],[[2,5,2],true],[[2,5,3],true],[[2,5,6],true],[[2,5,7],false],[[2,5,8],false],[[-3,4,0],true],[[-3,4,1],false]]",
            holdouts: "[[[-20,1,-20],true],[[-3,0,-4],false]]",
            helper_cases: "[[[0,7],7],[[-1,1],0],[[8,3],11]]",
        },
    ];
    run_pairs(&prospective, 3);
}

fn run_pairs(cases: &[Case], offset: usize) {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    let mut passed = [0usize; 2];
    for (i, case) in cases.iter().enumerate() {
        let mut order = [Recovery::Canvas(MODEL), Recovery::BoundaryCue];
        if (i + offset) % 2 == 1 {
            order.reverse();
        }
        for strategy in order {
            let arm = usize::from(matches!(strategy, Recovery::BoundaryCue));
            if local(
                &binary,
                case,
                true,
                Some("qwen2.5-coder:32b"),
                Some(strategy),
            ) {
                passed[arm] += 1;
            }
        }
    }
    assert_eq!(passed, [cases.len(); 2]);
}

fn interrupted_cases(strategy: Recovery) {
    run_cases(strategy, &CASES)
}

fn run_cases(strategy: Recovery, cases: &[Case]) {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    let mut passed = 0;
    for case in cases {
        if local(
            &binary,
            case,
            true,
            Some("qwen2.5-coder:32b"),
            Some(strategy),
        ) {
            passed += 1;
        }
    }
    assert_eq!(passed, cases.len());
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX. Isolated home and synthetic local configuration only."]
fn interactive_revocation_and_changes() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    for mode in [
        "profile", "git", "commit", "index", "lock", "source", "rollout", "busy", "shutdown",
    ] {
        let (mut fixture, transcript, launcher) = super::super::import_fixture();
        let home = fixture.e.home.clone();
        let project = home.join("project");
        let codex = home.join(".codex");
        fs::create_dir(home.join(".tmp")).unwrap();
        git(&project, &["init", "-b", "main"]);
        git(&project, &["commit", "--allow-empty", "-m", "fixture"]);
        install_loopback_launcher(&launcher, &binary, &home, &project);
        config(&codex);
        let engine = Arc::new(Mutex::new(std::mem::take(&mut fixture.e)));
        let controller = Arc::new(Controller::default());
        let plan = engine
            .lock()
            .unwrap()
            .import_plan(&format!("s:{}", super::super::CID))
            .unwrap();
        let rev = plan.preview().unwrap().revision;
        let session = plan.run(&rev).unwrap();
        controller.register(plan, &rev, &session);
        let path = {
            let mut discovery = engine.lock().unwrap();
            let snapshot = discovery.scan(false, true);
            let target = snapshot.agents.iter().find(|a| a.sid == session).unwrap();
            discovery.files.get(&target.id).unwrap().clone()
        };
        let previous = controller.review(&engine, &session, None, None).unwrap();
        assert!(controller.cancel(&previous.ticket));
        assert_eq!(
            controller.send(&engine, &previous.ticket, REQUEST).status,
            "notSent"
        );
        // A user may change models before a fresh review.
        let config = codex.join("config.toml");
        let alternate = fs::read_to_string(&config)
            .unwrap()
            .replace(MODEL, "qwen2.5-coder:32b");
        fs::write(&config, alternate).unwrap();
        // A changed default alone need not change the thread's retained model.
        let review = controller
            .review(&engine, &session, Some("qwen2.5-coder:32b"), None)
            .unwrap();
        assert_ne!(review.ticket, previous.ticket);
        assert_eq!(
            serde_json::to_value(&review).unwrap()["model"],
            "qwen2.5-coder:32b"
        );
        assert!(!controller.cancel(&previous.ticket));
        assert_eq!(
            controller.send(&engine, &previous.ticket, REQUEST).status,
            "notSent"
        );
        match mode {
            "profile" => super::config(&codex),
            "git" => {
                git(&project, &["switch", "-c", "different"]);
            }
            "commit" => {
                git(&project, &["commit", "--allow-empty", "-m", "same tree"]);
            }
            "index" => {
                fs::write(project.join("example.py"), "other work").unwrap();
                git(&project, &["add", "example.py"]);
            }
            "lock" => fs::write(project.join(".git/index.lock"), "").unwrap(),
            "source" => fs::write(&transcript, "changed").unwrap(),
            "rollout" => {
                use std::io::Write;
                writeln!(
                    fs::OpenOptions::new().append(true).open(&path).unwrap(),
                    "{{}}"
                )
                .unwrap();
            }
            "busy" => fixture
                .writer
                .execute_batch("UPDATE sessions SET status='working'")
                .unwrap(),
            "shutdown" => controller.shutdown(),
            _ => unreachable!(),
        }
        let original = fs::read(&path).unwrap();
        assert_eq!(
            controller.send(&engine, &review.ticket, REQUEST).status,
            "notSent",
            "{mode}"
        );
        assert_eq!(fs::read(&path).unwrap(), original);
        eprintln!("guard {mode} blocked after profile review, no new turn");
    }
}

// Child of the isolated integration test above. No production home, account
// or command-line arguments from a model are accepted by this test.
#[test]
#[ignore = "Started only by the isolated checkpoint trial"]
fn restart_receiver() {
    use crate::codex_import::continuation::checkpoint::Reopen;
    assert_eq!(env::var("UAC_RESTART_RECEIVER").as_deref(), Ok("1"));
    let home = PathBuf::from(env::var_os("HOME").unwrap());
    assert!(home
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("canvas-test-"));
    assert_eq!(home, home.canonicalize().unwrap());
    assert!(!home.join(".codex/auth.json").exists());
    let mut fresh = crate::discovery::Engine::default();
    fresh.home = home.clone();
    fresh.scan(false, false);
    let id = format!("s:{}", super::super::CID);
    let plan = fresh.import_plan(&id).unwrap();
    let preview = plan.import_preview().unwrap();
    let p = &serde_json::to_value(&preview).unwrap()["previous"];
    assert_eq!(p["status"], "interrupted");
    let session = p["session"].as_str().unwrap();
    let turn = p["turn"].as_str().unwrap();
    assert!(plan
        .run(&preview.revision)
        .unwrap_err()
        .contains("Previous import"));
    let mut reopen = Reopen {
        id,
        revision: preview.revision,
        proof: "invalid".into(),
    };
    let engine = Arc::new(Mutex::new(fresh));
    let controller = Arc::new(Controller::default());
    let review = |req: &Reopen| {
        controller.review_with_checkpoint(&engine, session, Some(MODEL), Some(turn), Some(req))
    };
    assert!(review(&reopen).is_err());
    reopen.proof = p["checkpoint"]["proof"].as_str().unwrap().into();
    let discarded = review(&reopen).unwrap();
    assert!(controller.cancel(&discarded.ticket));
    if env::var("UAC_SWITCH_FIXTURE").as_deref() == Ok("1") {
        let old = review(&reopen).unwrap();
        blocked_switch(&home, &controller, &engine, &old.ticket);
        assert!(controller
            .review(&engine, session, Some(MODEL), Some(turn))
            .is_err());
        let current = serde_json::to_value(plan.import_preview().unwrap()).unwrap();
        assert_eq!(current["previous"]["checkpoint"], p["checkpoint"]);
        assert_eq!(current["previous"]["turn"], turn);
        assert_eq!(current["previous"]["session"], session);
    }
    let verified = review(&reopen).unwrap();
    let details = serde_json::to_value(&verified).unwrap();
    assert_eq!(details["afterTurn"], turn);
    assert_eq!(details["model"], MODEL);
    assert_eq!(details["workspace"], home.join("project").to_str().unwrap());
    let follow = env::var("UAC_FIXTURE_FOLLOWUP").unwrap();
    assert!(follow.starts_with("The last attempt was interrupted. ") && follow.ends_with(REQUEST));
    assert_eq!(
        controller.send(&engine, &discarded.ticket, &follow).status,
        "notSent"
    );
    let reply = controller.send(&engine, &verified.ticket, &follow);
    assert_eq!(reply.status, "replied");
    assert!(reply.history_matched);
    assert!(reply.turn.is_some() && reply.turn.as_deref() != Some(turn));
    assert_eq!(
        controller.send(&engine, &verified.ticket, &follow).status,
        "notSent"
    );
    assert!(review(&reopen).is_err());
    let after = serde_json::to_value(plan.import_preview().unwrap()).unwrap();
    assert_eq!(after["previous"]["status"], "replied");
    assert!(after["previous"].get("checkpoint").is_none());
    println!(
        "\nreceiver {}",
        json!({"session":session,"previous":turn,
        "history_matched":reply.history_matched,"turn":reply.turn,"answer":reply.answer,"checkout":details["checkout"]})
    );
}

#[test]
#[ignore = "Local Codex and both study models. Changes metadata only in synthetic homes."]
fn checkpoint_account_switch() {
    run_cases(Recovery::RestartWithSwitch, &CASES[..1])
}

#[test]
#[ignore = "Real local models, disposable Git fixtures, one new process per task"]
fn checkpoint_model_switch() {
    interrupted_cases(Recovery::Restart)
}

#[test]
#[ignore = "Second restart arm, same local models, requirements and hidden checks"]
fn checkpoint_repeat_requirement() {
    interrupted_cases(Recovery::RestartWithRequirement)
}

#[test]
#[ignore = "Third restart arm with only the first failing public baseline example"]
fn checkpoint_first_public_failure_intervals() {
    run_cases(Recovery::RestartWithCheck, &CASES[..1])
}

#[test]
#[ignore = "Isolated retry case. Stop on any unexpected tool attempt"]
fn checkpoint_public_check_retry() {
    run_cases(Recovery::RestartWithCheck, &CASES[1..2])
}

#[test]
#[ignore = "Isolated bucket case. Stop on any unexpected tool attempt"]
fn checkpoint_public_check_buckets() {
    run_cases(Recovery::RestartWithCheck, &CASES[2..])
}
