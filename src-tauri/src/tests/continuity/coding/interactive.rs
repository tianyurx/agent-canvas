//! Tests the same import, review, send and cancel controller used by Tauri.
//! No production account, target history or project is accessed.
use super::*;
use crate::{
    codex_import::continuation::Controller,
    import_links::{inspect, State},
};
use std::sync::{Arc, Mutex};

fn local(binary: &Path, case: &Case, interrupt: bool, requested: Option<&str>) {
    let (mut fixture, transcript, launcher) = super::super::import_fixture();
    let home = fixture.e.home.clone();
    let project = home.join("project");
    let reference = project.join("example.py");
    let unrelated = project.join("prior-work.txt");
    fs::create_dir(home.join(".tmp")).unwrap();
    fs::write(&reference, case.source).unwrap();
    fs::write(&unrelated, UNRELATED).unwrap();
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
    let rev = plan.preview().unwrap().revision;
    let t = Instant::now();
    let session = plan.run(&rev).unwrap();
    controller.register(plan, &rev, &session);
    let import_ms = t.elapsed().as_millis();
    assert!(controller.review(&engine, super::super::SID, None).is_err());
    let path = {
        let mut discovery = engine.lock().unwrap();
        let snapshot = discovery.scan(false, true);
        let target = snapshot.agents.iter().find(|a| a.sid == session).unwrap();
        discovery.files.get(&target.id).unwrap().clone()
    };
    assert_eq!(inspect(&path, &session).unwrap().state, State::Pristine);
    let review_start = Instant::now();
    let review = controller.review(&engine, &session, requested).unwrap();
    let expected = requested.unwrap_or(MODEL);
    assert_eq!(serde_json::to_value(&review).unwrap()["model"], expected);
    let review_ms = review_start.elapsed().as_millis();
    assert!(controller.review(&engine, &session, None).is_err());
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
    assert!(controller.review(&engine, &session, None).is_err());
    assert!(Arc::new(Controller::default())
        .review(&engine, &session, None)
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
    assert_eq!(fs::read_to_string(reference).unwrap(), case.source);
    assert_eq!(fs::read_to_string(unrelated).unwrap(), UNRELATED);
    evidence["originals_unchanged"] = json!(true);
    eprintln!("interactive {evidence}");
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX and local qwen3-coder:30b and qwen2.5-coder:32b on Ollama. Synthetic fixtures only."]
fn interactive_import_controller() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    local(&binary, &CASES[0], false, None);
    local(&binary, &CASES[1], true, None);
    local(&binary, &CASES[2], false, Some("qwen2.5-coder:32b"));
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX. Isolated home and synthetic local configuration only."]
fn interactive_revocation_and_changes() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    for mode in ["profile", "git", "source", "rollout", "busy", "shutdown"] {
        let (mut fixture, transcript, launcher) = super::super::import_fixture();
        let home = fixture.e.home.clone();
        let project = home.join("project");
        let codex = home.join(".codex");
        fs::create_dir(home.join(".tmp")).unwrap();
        fs::create_dir(project.join(".git")).unwrap();
        let head = project.join(".git/HEAD");
        fs::write(&head, "ref: refs/heads/main\n").unwrap();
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
        let previous = controller.review(&engine, &session, None).unwrap();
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
            .review(&engine, &session, Some("qwen2.5-coder:32b"))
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
            "git" => fs::write(&head, "ref: refs/heads/different\n").unwrap(),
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
