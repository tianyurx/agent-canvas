use super::*;

fn fixture() -> Request {
    Request {
        node: format!("managed:{}", "a".repeat(32)),
        token: "b".repeat(32),
        harness: "codex".into(),
        model: String::new(),
        effort: String::new(),
        prompt: "Do a task".into(),
        history: vec![],
    }
}
#[test]
fn rejects_untrusted_ids_flags_excess_history_and_unsupported_launchers() {
    let mut r = fixture();
    assert!(validate(&r).is_ok());
    for text in ["--help", "a b", "/tmp/tool", "x;ls", "a\nb"] {
        r.model = text.into();
        assert!(validate(&r).is_err());
    }
    r.model.clear();
    for text in ["other", "workbuddy", "ollama"] {
        r.harness = text.into();
        assert!(validate(&r).is_err());
    }
    r.harness = "ollama".into();
    r.model = "qwen3:4b".into();
    assert!(validate(&r).is_ok());
    r.token = "../invalid".into();
    assert!(validate(&r).is_err());
    let mut r = fixture();
    r.history.push(Pair {
        input: "a".into(),
        output: "x".repeat(96001),
    });
    assert!(validate(&r).is_err());
}
#[test]
fn turns_and_stops_are_bound_to_both_ids() {
    let mut r = fixture();
    let mut jobs = Jobs::default();
    let stop = jobs.begin(&r).unwrap();
    assert!(jobs.begin(&r).is_err());
    let stale = "c".repeat(32);
    assert!(jobs.stop(&r.node, &stale).is_err());
    assert!(jobs.stop(&format!("managed:{stale}"), &r.token).is_err());
    assert!(!stop.load(Ordering::Acquire));
    jobs.stop(&r.node, &r.token).unwrap();
    assert!(stop.load(Ordering::Acquire));
    jobs.active.remove(&r.node);
    assert!(jobs.begin(&r).is_err());
    r.token = stale;
    assert!(!jobs.begin(&r).unwrap().load(Ordering::Acquire));
}
#[test]
fn require_terminal_success_and_suppress_client_errors() {
    let frame = r#"{"type":"item.completed","item":{"type":"agent_message","text":"Reply"}}"#;
    assert!(decode("codex", frame).is_err());
    assert_eq!(
        decode(
            "codex",
            &format!("{frame}\n{{\"type\":\"turn.completed\"}}")
        )
        .unwrap()
        .text,
        "Reply"
    );
    assert!(decode("codex", &format!("{frame}\n{{\"type\":\"turn.failed\"}}")).is_err());
    assert!(!decode(
        "claude",
        r#"{"type":"result","subtype":"error","is_error":true,"result":"SECRET"}"#
    )
    .unwrap_err()
    .contains("SECRET"));
    assert_eq!(
        decode(
            "claude",
            r#"{"type":"result","subtype":"success","is_error":false,"result":"Reply"}"#
        )
        .unwrap()
        .text,
        "Reply"
    );
    assert_eq!(
        decode(
            "ollama",
            r#"{"done":true,"message":{"role":"assistant","content":"hello"}}"#
        )
        .unwrap()
        .text,
        "hello"
    );
    assert!(decode(
        "ollama",
        r#"{"done":false,"message":{"role":"assistant","content":"hello"}}"#
    )
    .is_err());
}
#[test]
fn codex_uses_only_terminal_usage() {
    let raw = r#"{"type":"item.completed","item":{"type":"agent_message","text":"Reply"},"usage":{"input_tokens":999}}
{"type":"turn.completed","usage":{"input_tokens":180,"output_tokens":33,"cached_input_tokens":144,"reasoning_output_tokens":12}}"#;
    let reply = serde_json::to_value(decode("codex", raw).unwrap()).unwrap();
    assert_eq!(
        reply,
        json!({"text":"Reply","input":180,"output":33,"cached":144,"cacheWrite":null,"costUsd":null,"model":null,"effort":null})
    );
}
#[test]
fn claude_preserves_reported_usage_cost_and_unambiguous_model() {
    let row = json!({
        "type": "result", "subtype": "success", "is_error": false, "result": "Reply",
        "usage": {"input_tokens": 17, "output_tokens": 4, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 63},
        "total_cost_usd": 0.00021,
        "modelUsage": {"claude-model": {"inputTokens": 17}}
    });
    let reply = serde_json::to_value(decode("claude", &row.to_string()).unwrap()).unwrap();
    assert_eq!(
        reply,
        json!({"text":"Reply","input":17,"output":4,"cached":0,"cacheWrite":63,"costUsd":0.00021,"model":"claude-model","effort":null})
    );
    let mut row = row;
    row["modelUsage"]["another-model"] = json!({"inputTokens": 2});
    row["usage"]["cache_read_input_tokens"] = Value::Null;
    let reply = decode("claude", &row.to_string()).unwrap();
    assert_eq!(reply.model, None);
    assert_eq!(reply.cached, None);
}
#[test]
fn ollama_reports_model_and_counts_and_plain_text_has_no_metadata() {
    let raw = r#"{"done":true,"model":"qwen3:4b","prompt_eval_count":54,"eval_count":8,"message":{"role":"assistant","content":"Reply"}}"#;
    let reply = serde_json::to_value(decode("ollama", raw).unwrap()).unwrap();
    assert_eq!(
        reply,
        json!({"text":"Reply","input":54,"output":8,"cached":null,"cacheWrite":null,"costUsd":null,"model":"qwen3:4b","effort":null})
    );
    let reply = serde_json::to_value(decode("pi", " Reply ").unwrap()).unwrap();
    assert_eq!(
        reply,
        json!({"text":"Reply","input":null,"output":null,"cached":null,"cacheWrite":null,"costUsd":null,"model":null,"effort":null})
    );
}
#[test]
fn effort_is_optional_and_only_allowed_for_codex_and_claude() {
    let fixture = fixture();
    let mut payload = json!({
        "node":fixture.node,"token":fixture.token,"harness":fixture.harness,"model":"",
        "prompt":fixture.prompt,"history":[]
    });
    let request = serde_json::from_value::<Request>(payload.clone()).unwrap();
    assert!(validate(&request).is_ok());
    payload["effort"] = json!(false);
    assert!(serde_json::from_value::<Request>(payload).is_err());

    let mut r = request;
    for harness in ["codex", "claude"] {
        r.harness = harness.into();
        for effort in ["", "low", "medium", "high"] {
            r.effort = effort.into();
            let a = validate(&r).unwrap();
            let cmd = command(&a, Path::new("fake"), &r, &env::temp_dir()).unwrap();
            let args = cmd
                .get_args()
                .map(|a| a.to_str().unwrap())
                .collect::<Vec<_>>();
            if effort.is_empty() {
                assert!(!args.iter().any(|&arg| matches!(arg, "-c" | "--effort")));
            } else if harness == "codex" {
                let config = format!("model_reasoning_effort=\"{effort}\"");
                assert!(args.windows(2).any(|args| args == ["-c", config.as_str()]));
            } else {
                assert!(args.windows(2).any(|args| args == ["--effort", effort]));
            }
        }
        for effort in ["xhigh", "HIGH", " high", "--help", "high; ls"] {
            r.effort = effort.into();
            assert!(validate(&r).is_err());
        }
    }
    for a in catalog()
        .into_iter()
        .filter(|a| a.supported && !matches!(a.id.as_str(), "codex" | "claude"))
    {
        r.harness = a.id;
        r.model = if a.model == "required" {
            "model:1".into()
        } else {
            String::new()
        };
        r.effort.clear();
        assert!(validate(&r).is_ok());
        r.effort = "low".into();
        assert!(validate(&r).is_err());
    }
}
#[test]
fn commands_keep_prompts_off_argv_and_use_isolated_gateway_keys() {
    let mut r = fixture();
    for a in catalog().into_iter().filter(|a| a.supported) {
        r.harness = a.id.clone();
        r.model = if a.model == "required" {
            "model:1".into()
        } else {
            String::new()
        };
        assert!(validate(&r).is_ok());
        let cmd = command(&a, Path::new("fake"), &r, &env::temp_dir()).unwrap();
        assert!(!format!("{cmd:?}").contains("Do a task"));
        let args = cmd
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect::<Vec<_>>();
        if a.id == "openclaw" {
            assert!(args.contains(&format!("agent:main:canvas-{}", r.token)));
        }
        if a.id == "ollama" {
            assert_eq!(args.last().unwrap(), "http://127.0.0.1:11434/api/chat");
        }
    }
}
#[test]
fn context_is_limited_to_prior_completed_pairs() {
    let mut r = fixture();
    assert_eq!(message(&r), "Do a task");
    r.history.push(Pair {
        input: "one".into(),
        output: "two".into(),
    });
    r.harness = "ollama".into();
    let rows: Value = serde_json::from_str(&message(&r)).unwrap();
    assert_eq!(rows["messages"][1]["role"], "assistant");
    assert_eq!(rows["messages"][2]["content"], "Do a task");
}
#[cfg(unix)]
#[test]
fn runs_an_isolated_stdio_fixture_and_interrupts_a_silent_one() {
    let adapter = || validate(&fixture()).unwrap();
    let mut cmd = Command::new("/bin/sh");
    use std::os::unix::process::CommandExt;
    cmd.process_group(0).args([
        "-c",
        r#"test "$(cat)" = "private" || exit 2
echo '{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed"}'"#,
    ]);
    let stop = Arc::new(AtomicBool::new(false));
    assert_eq!(
        supervise(
            &mut cmd,
            adapter(),
            String::new(),
            "private".into(),
            stop.clone()
        )
        .unwrap()
        .text,
        "ok"
    );
    let mut cmd = Command::new("/bin/sleep");
    cmd.process_group(0).arg("30");
    let flag = stop.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(100));
        flag.store(true, Ordering::Release);
    });
    let start = Instant::now();
    assert_eq!(
        supervise(&mut cmd, adapter(), String::new(), "private".into(), stop).unwrap_err(),
        STOP
    );
    assert!(start.elapsed() < Duration::from_secs(3));
}

#[test]
#[ignore = "Requires an explicitly chosen, already installed local text model"]
fn installed_ollama_round_trip() {
    let mut r = fixture();
    r.harness = "ollama".into();
    r.model = std::env::var("UAC_TEST_OLLAMA_MODEL").expect("Select a local model tag");
    r.prompt="Rewrite the following sentence clearly in one short English sentence. The cat slept on the mat.".into();
    let a = validate(&r).unwrap();
    assert!(local_tags().unwrap().contains(&r.model));
    let dir = std::env::temp_dir().join(format!("canvas-local-model-{}", std::process::id()));
    let response = execute(r, a, dir.clone(), Arc::new(AtomicBool::new(false))).unwrap();
    assert!(!response.text.trim().is_empty());
    let _ = fs::remove_dir(dir.join("turns"));
    let _ = fs::remove_dir(dir);
}

#[test]
fn only_catalog_acp_entries_can_be_probed() {
    for name in [
        "",
        "workbuddy",
        "codex",
        "claude",
        "ollama",
        "pi",
        "muse --help",
        "../muse",
        "agent",
    ] {
        assert!(acp_profile(name).is_err());
    }
    let mut unique = HashSet::new();
    for a in catalog() {
        assert!(unique.insert(a.id.clone()));
        if a.protocol != "ACP" {
            continue;
        }
        let adapter = acp_profile(&a.id).unwrap();
        let mut cmd = Command::new("fixture");
        acp_args(&mut cmd, &adapter);
        let args = cmd
            .get_args()
            .map(|s| s.to_str().unwrap())
            .collect::<Vec<_>>();
        assert!(args.iter().all(|arg| !matches!(
            *arg,
            "--yolo" | "--always-approve" | "--allow-all-tools" | "--skip-permissions-unsafe"
        )));
        match a.id.as_str() {
            "antigravity" => assert_eq!(
                args,
                [
                    "acp",
                    "--process-per-session",
                    "--sandbox",
                    "--disable-telemetry"
                ]
            ),
            "muse" => assert_eq!(
                args,
                [
                    "acp",
                    "--no-session-log",
                    "--disable-shell",
                    "--disable-write",
                    "--disable-request-user-input"
                ]
            ),
            "goose" => assert!(cmd
                .get_envs()
                .any(|(k, v)| k == "GOOSE_MODE" && v == Some(std::ffi::OsStr::new("approve")))),
            _ => {}
        }
    }
}

#[cfg(unix)]
#[test]
#[ignore = "Requires a Muse CLI with the built-in echo provider. Uses a disposable home."]
fn official_muse_acp_echo_round_trip() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_MUSE").expect("Choose a Muse CLI"));
    assert!(binary.is_absolute());
    let dir = private_provider_dir().unwrap().canonicalize().unwrap();
    let mut r = fixture();
    r.harness = "muse".into();
    r.prompt = "Canvas synthetic echo".into();
    let profile = validate(&r).unwrap();
    let spawn = || {
        let mut cmd = command(&profile, &binary, &r, &dir).unwrap();
        cmd.env_clear()
            .env("HOME", &dir)
            .env("TMPDIR", &dir)
            .env("PATH", "/usr/bin:/bin")
            .args(["--provider", "echo"]);
        cmd
    };
    let probe = managed_acp::probe(&mut spawn());
    let mut turn = spawn();
    let result = supervise(
        &mut turn,
        profile,
        dir.to_str().unwrap().to_owned(),
        message(&r),
        Arc::new(AtomicBool::new(false)),
    );
    let _ = fs::remove_dir_all(dir);
    assert_eq!(probe.unwrap()["protocolVersion"], 1);
    assert!(result.unwrap().text.contains(&r.prompt));
}

#[cfg(unix)]
#[test]
#[ignore = "Uses an explicitly chosen local ACP CLI and a disposable home. No session or prompt."]
fn official_acp_initialize_only() {
    let harness = env::var("UAC_TEST_PROFILE").expect("Choose a supported ACP profile");
    let binary = PathBuf::from(env::var_os("UAC_TEST_BINARY").expect("Choose its CLI"));
    let profile = acp_profile(&harness).unwrap();
    assert!(binary.is_absolute());
    let dir = private_provider_dir().unwrap().canonicalize().unwrap();
    let mut cmd = cli_command(&binary, &harness, &dir).unwrap();
    cmd.env_clear()
        .env("HOME", &dir)
        .env("TMPDIR", &dir)
        .env("PATH", "/usr/bin:/bin");
    acp_args(&mut cmd, &profile);
    let result = managed_acp::probe(&mut cmd);
    let _ = fs::remove_dir_all(dir);
    let report = result.unwrap();
    eprintln!("ACP initialization {report}");
    assert_eq!(report["protocolVersion"], 1);
}

#[test]
fn delivery_is_explicit_for_verified_outcomes_and_unknown_by_default() {
    for (message, label) in [
        (LAUNCH_ERROR, "not_sent"),
        (managed_acp::NOT_SENT, "not_sent"),
        (managed_acp::CANCEL_CONFIRMED, "canceled"),
        (STOP, "stopped"),
        (managed_acp::CANCEL_UNCONFIRMED, "stopped"),
        (EXIT, "unknown"),
        (LOST, "unknown"),
        ("Canceled", "unknown"),
        ("Provider says it was never delivered", "unknown"),
    ] {
        let failure = TurnFailure::supervisor(message.into());
        assert_eq!(
            serde_json::to_value(&failure).unwrap(),
            json!({"delivery":label,"message":message})
        );
    }
    let mut invalid = fixture();
    invalid.harness = "invalid".into();
    let failure = validate(&invalid).err().map(TurnFailure::before).unwrap();
    assert_eq!(failure.delivery, Delivery::NotSent);
}

#[cfg(unix)]
#[test]
fn a_missing_executable_cannot_be_mistaken_for_an_interrupted_turn() {
    let mut cmd = Command::new("/nonexistent/canvas-missing-executable");
    let run = |cmd: &mut Command, stop: bool| {
        let failure = supervise(
            cmd,
            validate(&fixture()).unwrap(),
            String::new(),
            String::from("fixture"),
            Arc::new(AtomicBool::new(stop)),
        )
        .unwrap_err();
        TurnFailure::supervisor(failure).delivery
    };
    assert_eq!(run(&mut cmd, false), Delivery::NotSent);
    assert_eq!(run(&mut cmd, true), Delivery::NotSent);
}
