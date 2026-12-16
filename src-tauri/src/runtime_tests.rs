use super::*;

fn fixture() -> Request {
    Request {
        mode: ToolMode::Legacy,
        node: format!("managed:{}", "a".repeat(32)),
        token: "b".repeat(32),
        harness: "codex".into(),
        model: String::new(),
        model_config_id: None,
        effort: String::new(),
        prompt: "Do a task".into(),
        suggest_name: false,
        parse_intent: false,
        history: vec![],
        account: None,
    }
}
#[test]
fn agent_args_match_the_selected_client_and_cannot_enable_internal_tools() {
    let mut r = fixture();
    let mut pi = fixture();
    pi.harness = "pi".into();
    pi.mode = ToolMode::Agent;
    let a = validate(&pi).unwrap();
    let cmd = command(&a, Path::new("fixture"), &pi, &env::temp_dir()).unwrap();
    let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
    assert!(args.contains(&"--no-mcp"));
    assert!(args
        .windows(2)
        .any(|a| a == ["--tools", "read,grep,find,ls"]));
    for mode in [ToolMode::Agent, ToolMode::Read, ToolMode::Legacy] {
        r.mode = mode;
        let a = validate(&r).unwrap();
        let cmd = command(&a, Path::new("fixture"), &r, &env::temp_dir()).unwrap();
        let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
        let sandbox = if mode == ToolMode::Agent {
            "workspace-write"
        } else {
            "read-only"
        };
        assert!(args.windows(2).any(|a| a == ["--sandbox", sandbox]));
        assert!(!args.iter().any(|arg| arg.contains("bypass")));
    }
    r.mode = ToolMode::Agent;
    r.parse_intent = true;
    assert!(validate(&r).is_err());
    r.parse_intent = false;
    r.harness = "claude".into();
    for mode in [ToolMode::Chat, ToolMode::Read, ToolMode::Agent] {
        r.mode = mode;
        let a = validate(&r).unwrap();
        let cmd = command(&a, Path::new("fixture"), &r, &env::temp_dir()).unwrap();
        let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
        let tools = args[args.iter().position(|arg| *arg == "--tools").unwrap() + 1];
        assert_eq!(tools.contains("Read"), mode != ToolMode::Chat);
        assert_eq!(tools.contains("Bash"), mode == ToolMode::Agent);
        assert!(args.contains(&"--strict-mcp-config"));
        assert!(!args.contains(&"--dangerously-skip-permissions"));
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
fn stop_before_registration_keeps_the_matching_turn_out_of_preflight() {
    let r = fixture();
    let mut jobs = Jobs::default();
    jobs.stop(&r.node, &r.token).unwrap();
    jobs.stop(&r.node, &r.token).unwrap();
    let result = jobs.begin(&r).err().expect("turn should not start");
    assert_eq!(result.delivery, Delivery::NotSent);
    assert_eq!(result.message, managed_acp::NOT_SENT);
    assert!(jobs.active.is_empty());
    assert!(jobs.destinations.is_empty());
    assert!(jobs.early_stops.is_empty());
    assert!(jobs.stop(&r.node, &r.token).is_err());
    assert_eq!(
        jobs.begin(&r)
            .err()
            .expect("turn should not start")
            .delivery,
        Delivery::Unknown
    );
}

#[test]
fn early_stops_are_bounded_and_can_only_match_the_exact_pair() {
    let mut jobs = Jobs::default();
    let mut r = fixture();
    assert!(jobs.stop("managed:bad", &r.token).is_err());
    assert!(jobs.stop(&r.node, "bad").is_err());
    assert!(jobs.early_stops.is_empty());
    for i in 0..MAX_EARLY_STOPS {
        jobs.stop(&r.node, &format!("{i:032x}")).unwrap();
    }
    assert!(jobs.stop(&r.node, &r.token).is_err());
    let first = "0".repeat(32);
    jobs.stop(&r.node, &first).unwrap();
    let (other_token, _) = jobs.begin(&r).unwrap();
    assert!(!other_token.load(Ordering::Acquire));
    r.token = first;
    assert_eq!(
        jobs.begin(&r)
            .err()
            .expect("turn should not start")
            .delivery,
        Delivery::NotSent
    );
    assert!(!other_token.load(Ordering::Acquire));
    r.token = format!("{:032x}", 1);
    r.node = format!("managed:{}", "c".repeat(32));
    let (other_node, _) = jobs.begin(&r).unwrap();
    assert!(!other_node.load(Ordering::Acquire));
}

#[test]
fn shutdown_stops_existing_turns_and_rejects_delayed_starts() {
    let mut jobs = Jobs::default();
    let mut r = fixture();
    let (first, _) = jobs.begin(&r).unwrap();
    r.node = format!("managed:{}", "d".repeat(32));
    r.token = "c".repeat(32);
    let (second, _) = jobs.begin(&r).unwrap();
    jobs.close();
    assert!(first.load(Ordering::Acquire) && second.load(Ordering::Acquire));
    assert_eq!(
        jobs.begin(&r)
            .err()
            .expect("turn should not start")
            .delivery,
        Delivery::Unknown
    );
    jobs.active.clear();
    r.token = "e".repeat(32);
    assert_eq!(
        jobs.begin(&r)
            .err()
            .expect("turn should not start")
            .delivery,
        Delivery::NotSent
    );
    assert!(jobs.active.is_empty());
}

#[test]
fn a_stopped_preflight_does_not_report_account_or_model_failure() {
    for outcome in [Ok(()), Err("Check the provider.".to_string())] {
        let stop = AtomicBool::new(false);
        assert_eq!(preflight(&stop, || outcome.clone()), outcome);
        let err = preflight(&stop, || {
            stop.store(true, Ordering::Release);
            outcome
        })
        .unwrap_err();
        assert_eq!(err, managed_acp::NOT_SENT);
        assert_eq!(TurnFailure::before(err).delivery, Delivery::NotSent);
        assert!(preflight::<()>(&stop, || panic!("no second check")).is_err());
    }
}

#[cfg(unix)]
#[test]
fn metadata_probe_requires_exit_and_bounded_output_and_reaps_a_stalled_reader() {
    use std::os::unix::process::CommandExt;
    let probe = |script: &str, stop: &AtomicBool| {
        let mut worker = Worker(
            Command::new("/bin/sh")
                .env_clear()
                .args(["-c", script])
                .process_group(0)
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let stdout = worker.0.stdout.take().unwrap();
        crate::runtime_auth::read_probe(
            worker,
            stdout,
            3,
            Instant::now() + Duration::from_secs(4),
            stop,
        )
    };
    let stop = AtomicBool::new(false);
    let (status, bytes) = probe("printf abc; exit 3", &stop).unwrap();
    assert_eq!(status.code(), Some(3));
    assert_eq!(bytes, b"abc");
    assert!(probe("printf abcd", &stop).is_none());
    for script in ["exec /bin/sleep 5", "exec 1>&-; exec /bin/sleep 5"] {
        let stop = AtomicBool::new(false);
        let started = Instant::now();
        thread::scope(|s| {
            s.spawn(|| {
                thread::sleep(Duration::from_millis(120));
                stop.store(true, Ordering::Release);
            });
            assert!(probe(script, &stop).is_none());
        });
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}

#[test]
fn stopped_registered_turn_skips_profile_lookup_and_destination_binding() {
    let r = fixture();
    let adapter = validate(&r).unwrap();
    let mut jobs = Jobs::default();
    let (flag, binding) = jobs.begin(&r).unwrap();
    jobs.stop(&r.node, &r.token).unwrap();
    let result = execute(r, adapter, PathBuf::new(), flag, &binding).unwrap_err();
    assert_eq!(result.delivery, Delivery::NotSent);
    assert_eq!(result.message, managed_acp::NOT_SENT);
    assert!(binding.get().is_none());
}
#[test]
fn turns_and_stops_are_bound_to_both_ids() {
    let mut r = fixture();
    let mut jobs = Jobs::default();
    let (stop, first) = jobs.begin(&r).unwrap();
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
    let (second, again) = jobs.begin(&r).unwrap();
    assert!(!second.load(Ordering::Acquire));
    assert!(Arc::ptr_eq(&first, &again));
    r.token = "d".repeat(32);
    r.node = format!("managed:{}", "e".repeat(32));
    assert!(!Arc::ptr_eq(&first, &jobs.begin(&r).unwrap().1));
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
            r#"{"done":true,"done_reason":"stop","model":"qwen3:4b","message":{"role":"assistant","content":"hello"}}"#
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
    let raw = r#"{"done":true,"done_reason":"stop","model":"qwen3:4b","prompt_eval_count":54,"eval_count":8,"message":{"role":"assistant","content":"Reply"}}"#;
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
    assert_eq!(rows["truncate"], false);
    assert_eq!(rows["shift"], false);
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
#[ignore = "Opt-in synthetic project requests from scripts/verify-project-plan.mjs"]
fn project_ollama_probe() {
    let expected = std::env::var("UAC_TEST_OLLAMA_MODEL").expect("Choose the installed test tag");
    assert_eq!(expected, "qwen3-coder:30b");
    let mut input = Vec::new();
    std::io::stdin()
        .take(65537)
        .read_to_end(&mut input)
        .unwrap();
    assert!(input.len() <= 65536);
    let request: Request = serde_json::from_slice(&input).unwrap();
    assert!(request.harness == "ollama" && request.model == expected);
    assert!(request.account.is_none() && request.history.is_empty());
    let adapter = validate(&request).unwrap();
    let dir = std::env::temp_dir().join(format!("canvas-project-{}", std::process::id()));
    let result = execute(
        request,
        adapter,
        dir.clone(),
        Arc::new(AtomicBool::new(false)),
        &OnceLock::new(),
    );
    let _ = fs::remove_dir(dir.join("turns"));
    let _ = fs::remove_dir(dir);
    // Read from a pipe by the test driver. Do not put prompts in command arguments.
    println!(
        "UAC_PROJECT_REPLY {}",
        serde_json::to_string(&result.unwrap()).unwrap()
    );
}

#[test]
#[ignore = "Requires an installed embedding-only tag and a running local Ollama"]
fn installed_ollama_embedding_is_not_sent() {
    let mut r = fixture();
    r.harness = "ollama".into();
    r.model = "nomic-embed-text:latest".into();
    let a = validate(&r).unwrap();
    assert!(local_tags().unwrap().contains(&r.model));
    let dir = std::env::temp_dir().join(format!("canvas-embedding-{}", std::process::id()));
    let result = execute(
        r,
        a,
        dir.clone(),
        Arc::new(AtomicBool::new(false)),
        &OnceLock::new(),
    )
    .unwrap_err();
    assert_eq!(result.delivery, Delivery::NotSent);
    assert!(result.message.contains("chat model"));
    assert!(!dir.exists());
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
    let response = execute(
        r,
        a,
        dir.clone(),
        Arc::new(AtomicBool::new(false)),
        &OnceLock::new(),
    )
    .unwrap();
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
    // A real client can also exit 127 after consuming a request. Never let a
    // matching exit code authorize an automatic resend.
    let mut launched = Command::new("/bin/sh");
    launched.args(["-c", "cat >/dev/null; exit 127"]);
    assert_eq!(run(&mut launched, false), Delivery::Unknown);
}

#[test]
fn approved_claude_api_turns_require_both_consent_and_a_valid_bound() {
    let mut req = fixture();
    req.harness = "claude".into();
    let named = "a".repeat(32);
    for value in [
        json!({"profile":"default","method":"api-key"}),
        json!({"profile":named,"method":"api-key","budgetCents":100}),
        json!({"profile":named,"method":"api-key","apiConsent":true}),
        json!({"profile":named,"method":"api-key","apiConsent":true,"budgetCents":0}),
        json!({"profile":named,"method":"api-key","apiConsent":true,"budgetCents":100001}),
        json!({"profile":named,"method":"unknown"}),
        json!({"profile":"../escape","method":"subscription"}),
    ] {
        req.account = Some(serde_json::from_value(value).unwrap());
        assert!(validate(&req).is_err());
    }
    for value in [
        json!({"profile":named,"method":"subscription","budgetCents":-1}),
        json!({"profile":named,"method":"subscription","budgetCents":1.1}),
        json!({"profile":named,"method":"subscription","home":"/untrusted"}),
    ] {
        assert!(serde_json::from_value::<Account>(value).is_err());
    }
    for (budget, expected) in [(1, "0.01"), (100_000, "1000.00"), (401, "4.01")] {
        for method in ["api-key", "account", "subscription"] {
            req.harness = "claude".into();
            req.account=Some(serde_json::from_value(json!({
                "profile":named,"method":method,"budgetCents":budget,"apiConsent":method=="api-key",
            })).unwrap());
            let adapter = validate(&req).unwrap();
            let cmd = command(&adapter, Path::new("fake"), &req, &env::temp_dir()).unwrap();
            let args: Vec<_> = cmd.get_args().map(|v| v.to_str().unwrap()).collect();
            assert!(args.contains(&"--print"));
            assert!(args
                .windows(2)
                .any(|pair| pair == ["--max-budget-usd", expected]));
            req.harness = "codex".into();
            assert!(validate(&req).is_err());
            req.harness = "pi".into();
            assert!(validate(&req).is_err());
        }
    }
    assert!(decode(
        "claude",
        r#"{"type":"result","subtype":"error_max_budget_usd","is_error":false,"result":"partial"}"#
    )
    .is_err());
}

// Run in a subprocess so no concurrent test observes modified process
// variables. Both fake clients are resolved through the normal runtime path.
#[cfg(unix)]
#[test]
fn isolated_profile_processes_bind_checks_and_work_to_the_same_cli_home() {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    const KEY: &str = "CANVAS_TEST_ACCOUNT_FIXTURE";
    let Some(folder) = env::var_os(KEY) else {
        let root = private_provider_dir().unwrap().canonicalize().unwrap();
        let child=Command::new(env::current_exe().unwrap())
            .arg("--exact")
            .arg("runtime::tests::isolated_profile_processes_bind_checks_and_work_to_the_same_cli_home")
            .arg("--nocapture")
            .env_clear().env("PATH","/usr/bin:/bin")
            .env("HOME",&root).env(KEY,&root)
            .env("CODEX_HOME",root.join("ambient"))
            .env("ANTHROPIC_API_KEY","unused-test-marker")
            .output().unwrap();
        let checked = root.join("checked").exists();
        fs::remove_dir_all(root).unwrap();
        assert!(
            child.status.success() && checked,
            "{}",
            String::from_utf8_lossy(&child.stderr)
        );
        return;
    };
    let root = PathBuf::from(folder);
    assert_eq!(env::var_os("HOME").as_deref(), Some(root.as_os_str()));
    let bin = root.join(".local/bin");
    fs::create_dir_all(&bin).unwrap();
    let fixture_cli = r#"#!/bin/sh
set -eu
check_status(){
   test -f "$1/ready"
   mkdir "$1/check.lock"
   sleep 0.08
   rmdir "$1/check.lock"
}
case "$1" in
 login) test "$2" = status; check_status "$CODEX_HOME"; echo "Logged in using ChatGPT" >&2 ;;
 app-server)
   read -r request
   printf '{"id":1,"result":{"codexHome":"%s"}}\n' "$CODEX_HOME"
   read -r initialized
   account() {
     read -r query
     case "$query" in *account/read*) ;; *) exit 1 ;; esac
     who=reviewed
     if test -f "$CODEX_HOME/other"; then who=switched; fi
     printf '{"id":%s,"result":{"requiresOpenaiAuth":true,"account":{"type":"chatgpt","email":"%s@example.invalid"}}}\n' "$1" "$who"
   }
   account 1001
   read -r models
   echo '{"id":2,"result":{"data":[{"model":"test","isDefault":true}],"nextCursor":null}}'
   read -r quota
   used=15
   if test -f "$CODEX_HOME/empty"; then used=100; fi
   printf '{"id":1000,"result":{"rateLimits":{"primary":{"usedPercent":%s}}}}\n' "$used"
   account 1002
   ;;
 exec) cat >>"$CODEX_HOME/sent"
   echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
   echo '{"type":"turn.completed"}' ;;
 auth) test "$2" = status
   if test -z "${CLAUDE_CONFIG_DIR-}"; then
     check_status "$HOME/ambient"
     org=first
     if test -f "$HOME/ambient/other"; then org=second; fi
     printf '{"loggedIn":true,"authMethod":"claude.ai","email":"synthetic@example.invalid","orgId":"%s","subscriptionType":"pro"}\n' "$org"
     exit 0
   fi
   check_status "$CLAUDE_CONFIG_DIR"
   if test -f "$CLAUDE_CONFIG_DIR/subscription"; then
     org=first
     if test -f "$CLAUDE_CONFIG_DIR/other"; then org=second; fi
     printf '{"loggedIn":true,"authMethod":"claude.ai","email":"reviewed@example.invalid","orgId":"%s","subscriptionType":"pro"}\n' "$org"
     exit 0
   fi
   echo '{"loggedIn":true,"authMethod":"api_key","email":"omitted@example.invalid"}' ;;
 --print)
   test -z "${ANTHROPIC_API_KEY-}" || exit 1
   if test -n "${CLAUDE_CONFIG_DIR-}"; then
     case "$*" in *"--max-budget-usd 1.03"*) ;; *) exit 1 ;; esac
   else
     CLAUDE_CONFIG_DIR="$HOME/ambient"
   fi
   case "$*" in *"--permission-prompt-tool stdio --tools AskUserQuestion"*) ;; *) exit 1 ;; esac
   read -r packet
   case "$packet" in *'"type":"user"'*|*'"role":"user"'*) ;; *) exit 1 ;; esac
   case "$packet" in *"Do a task"*) printf "Do a task" >>"$CLAUDE_CONFIG_DIR/sent" ;; *) exit 1 ;; esac
   echo '{"type":"result","is_error":false,"subtype":"success","result":"done"}' ;;
 *) exit 1 ;;
esac
"#;
    for harness in ["codex", "claude"] {
        let binary = bin.join(harness);
        fs::write(&binary, fixture_cli).unwrap();
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(find(harness), Some(binary));
    }
    let id = "c".repeat(32);
    for harness in ["codex", "claude"] {
        let folder = root.join("provider-profiles").join(harness).join(&id);
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&folder)
            .unwrap();
        fs::write(folder.join("ready"), "").unwrap();
        let identity=crate::runtime_auth::identity::codex(&json!({
            "requiresOpenaiAuth":true,"account":{"type":"chatgpt","email":"reviewed@example.invalid"}
        })).unwrap().unwrap().unwrap();
        let send = |api: bool, worker: &str| {
            let mut r = fixture();
            r.token = worker.repeat(32);
            r.node = format!("managed:{}", r.token);
            r.harness = harness.into();
            r.account = Some(
                serde_json::from_value(if api {
                    json!({"profile":id,"method":"api-key","budgetCents":103,"apiConsent":true})
                } else {
                    json!({"profile":id,"method":"account","identity":identity})
                })
                .unwrap(),
            );
            let a = validate(&r).unwrap();
            execute(
                r,
                a,
                root.clone(),
                Arc::new(AtomicBool::new(false)),
                &OnceLock::new(),
            )
        };
        if harness == "codex" {
            fs::write(folder.join("empty"), "").unwrap();
        }
        // Codex reports no quota. Claude reports a changed billing method.
        assert_eq!(send(false, "a").unwrap_err().delivery, Delivery::NotSent);
        assert!(!folder.join("sent").exists());
        if harness == "codex" {
            fs::remove_file(folder.join("empty")).unwrap();
            fs::write(folder.join("other"), "").unwrap();
            assert_eq!(send(false, "d").unwrap_err().delivery, Delivery::NotSent);
            assert!(!folder.join("sent").exists());
            fs::remove_file(folder.join("other")).unwrap();
        }
        let barrier = std::sync::Barrier::new(2);
        let run = |worker| {
            barrier.wait();
            assert_eq!(send(harness == "claude", worker).unwrap().text, "done");
        };
        thread::scope(|s| {
            s.spawn(|| run("b"));
            s.spawn(|| run("c"));
        });
        assert_eq!(
            fs::read_to_string(folder.join("sent")).unwrap(),
            fixture().prompt.repeat(2)
        );
    }
    // Real CLI subprocesses, simulated identities. A restart must rotate the
    // dispatch marker but retain the named approval only for the same login.
    let home = |harness: &str| root.join("provider-profiles").join(harness).join(&id);
    fs::write(home("claude").join("subscription"), "").unwrap();
    let restart = || {
        let child = Command::new(env::current_exe().unwrap())
            .arg("--exact")
            .arg("runtime_auth::profiles::review::tests::review_in_fresh_process")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", &root)
            .env("CANVAS_TEST_REVIEW_ROOT", &root)
            .output()
            .unwrap();
        assert!(
            child.status.success(),
            "{}",
            String::from_utf8_lossy(&child.stdout)
        );
        ["codex", "claude"].map(|provider| {
            let path = root.join(provider);
            let result = fs::read_to_string(&path).unwrap();
            fs::remove_file(path).unwrap();
            let (marker, tag) = result.split_once(' ').unwrap();
            assert_eq!((marker.len(), tag.len()), (64, 64));
            (marker.to_owned(), tag.to_owned())
        })
    };
    let original = restart();
    let same = restart();
    for provider in ["codex", "claude"] {
        fs::write(home(provider).join("other"), "").unwrap();
    }
    let changed = restart();
    for (i, provider) in ["codex", "claude"].iter().enumerate() {
        assert_ne!(same[i].0, original[i].0);
        assert_eq!(same[i].1, original[i].1);
        assert_ne!(changed[i].1, original[i].1);
        assert_eq!(
            fs::read_to_string(home(provider).join("sent")).unwrap(),
            fixture().prompt.repeat(2)
        );
    }
    let ambient = root.join("ambient");
    assert!(!ambient.exists());
    fs::create_dir(&ambient).unwrap();
    fs::write(ambient.join("ready"), "").unwrap();
    for harness in ["claude", "codex"] {
        let binding = OnceLock::new();
        let attempt = |binding: &OnceLock<Destination>, token: &str| {
            let mut r = fixture();
            r.harness = harness.into();
            r.token = token.repeat(32);
            let a = validate(&r).unwrap();
            execute(
                r,
                a,
                root.clone(),
                Arc::new(AtomicBool::new(false)),
                binding,
            )
        };
        assert_eq!(attempt(&binding, "a").unwrap().text, "done");
        fs::write(ambient.join("other"), "").unwrap();
        let fail = attempt(&binding, "b").unwrap_err();
        assert_eq!(fail.delivery, Delivery::NotSent);
        assert!(fail.message.contains("Account changed"));
        assert_eq!(
            fs::read_to_string(ambient.join("sent")).unwrap(),
            fixture().prompt
        );
        // The new account can start independently without inheriting this node.
        assert_eq!(attempt(&OnceLock::new(), "c").unwrap().text, "done");
        fs::remove_file(ambient.join("other")).unwrap();
        assert_eq!(attempt(&binding, "d").unwrap().text, "done");
        assert_eq!(
            fs::read_to_string(ambient.join("sent")).unwrap(),
            fixture().prompt.repeat(3)
        );
        fs::remove_file(ambient.join("sent")).unwrap();
    }
    cleanup_provider_cwd();
    fs::write(root.join("checked"), "").unwrap();
}

#[test]
fn model_config_cannot_become_a_cli_flag_or_change_a_non_acp_client() {
    let mut r = fixture();
    r.model = "fixture-coder(openai)".into();
    r.model_config_id = Some("model".into());
    for name in ["codex", "claude", "ollama", "openclaw", "workbuddy", "pi"] {
        r.harness = name.into();
        assert!(validate(&r).is_err());
    }
    for name in ["kimi", "qwen", "antigravity", "muse", "gemini"] {
        r.harness = name.into();
        let adapter = validate(&r).unwrap();
        let cmd = command(&adapter, Path::new("fixture"), &r, Path::new(".")).unwrap();
        assert!(cmd
            .get_args()
            .all(|s| s != "--model" && s != "fixture-coder(openai)"));
    }
    r.model_config_id = None;
    assert!(validate(&r).is_err());
    assert_eq!(
        TurnFailure::supervisor(managed_acp::models::UNAVAILABLE.into()).delivery,
        Delivery::NotSent
    );
}

#[cfg(unix)]
#[test]
#[ignore = "Run scripts/qwen-model-check.py with an installed Qwen Code CLI and a local reply fixture."]
fn qwen_model_fixture() {
    let binary = PathBuf::from(env::var_os("UAC_QWEN_BINARY").unwrap());
    let node = PathBuf::from(env::var_os("UAC_QWEN_NODE").unwrap());
    assert!(binary.is_absolute() && node.is_absolute());
    let port = env::var("UAC_QWEN_PORT").unwrap().parse::<u16>().unwrap();
    let url = format!("http://127.0.0.1:{port}/v1");
    let dir = private_provider_dir().unwrap().canonicalize().unwrap();
    let home = dir.join("home");
    let cwd = dir.join("task");
    fs::create_dir_all(home.join(".qwen")).unwrap();
    fs::create_dir(&cwd).unwrap();
    let providers = ["fixture-general", "fixture-coder"]
        .map(|id| json!({"id":id,"name":id,"envKey":"OPENAI_API_KEY","baseUrl":url}));
    fs::write(
        home.join(".qwen/settings.json"),
        json!({"security":{"auth":{"selectedType":"openai"}},
        "model":{"name":"fixture-general"},"modelProviders":{"openai":providers}})
        .to_string(),
    )
    .unwrap();
    let mut r = fixture();
    r.harness = "qwen".into();
    r.prompt = "Implement a function to parse CSV files.".into();
    r.model = "fixture-coder(openai)".into();
    r.model_config_id = Some("model".into());
    let adapter = validate(&r).unwrap();
    let launch = || {
        let mut cmd = command(&adapter, &binary, &r, &cwd).unwrap();
        cmd.env_clear()
            .env("HOME", &home)
            .env("TMPDIR", &dir)
            .env(
                "PATH",
                env::join_paths([
                    node.parent().unwrap(),
                    Path::new("/usr/bin"),
                    Path::new("/bin"),
                ])
                .unwrap(),
            )
            .env("OPENAI_API_KEY", "synthetic")
            .env("OPENAI_BASE_URL", &url)
            .env("QWEN_CODE_DISABLE_AUTO_UPDATE", "true")
            .env("CI", "1")
            .env("NO_PROXY", "127.0.0.1")
            .env("HTTP_PROXY", "http://127.0.0.1:1")
            .env("HTTPS_PROXY", "http://127.0.0.1:1");
        cmd
    };
    let list = managed_acp::model_choices(&mut launch(), cwd.to_str().unwrap()).unwrap();
    assert_eq!(
        list,
        json!({"configId":"model","current":"fixture-general(openai)",
        "models":["fixture-general(openai)","fixture-coder(openai)"]})
    );
    let mut cmd = launch();
    let reply = supervise_turn(
        &mut cmd,
        adapter,
        cwd.to_str().unwrap().to_owned(),
        message(&r),
        Arc::new(AtomicBool::new(false)),
        &r.node,
        Some((r.model_config_id.unwrap(), r.model)),
        ToolMode::Legacy,
    );
    let _ = fs::remove_dir_all(&dir);
    assert!(reply.unwrap().text.contains("fixture verified"));
}

#[test]
fn chat_intent_is_structured_local_and_stateless() {
    let mut r = fixture();
    r.parse_intent = true;
    assert!(validate(&r).is_err());
    r.harness = "ollama".into();
    r.model = "local:latest".into();
    assert!(validate(&r).is_ok());
    let body: Value = serde_json::from_str(&message(&r)).unwrap();
    assert_eq!(body["format"]["additionalProperties"], false);
    assert_eq!(
        body["format"]["required"],
        json!(["intent", "name", "goal"])
    );
    assert_eq!(body["think"], false);
    assert_eq!(body["options"]["num_predict"], 384);
    r.suggest_name = true;
    assert!(validate(&r).is_err());
    r.suggest_name = false;
    r.history.push(Pair {
        input: "input".into(),
        output: "output".into(),
    });
    assert!(validate(&r).is_err());
    r.history.clear();
    r.prompt = "x".repeat(3201);
    assert!(validate(&r).is_err());
    r.parse_intent = false;
    let normal: Value = serde_json::from_str(&message(&r)).unwrap();
    assert!(normal.get("format").is_none());
}

#[test]
fn name_suggestions_only_use_bounded_local_inference() {
    let mut r = fixture();
    r.suggest_name = true;
    assert!(validate(&r).is_err());
    r.harness = "ollama".into();
    r.model = "local:latest".into();
    assert!(validate(&r).is_ok());
    let body: Value = serde_json::from_str(&message(&r)).unwrap();
    assert_eq!(body["options"]["num_predict"], 64);
    assert_eq!(body["think"], false);
    r.prompt = "a".repeat(3201);
    assert!(validate(&r).is_err());
    r.prompt = "task".into();
    r.history.push(Pair {
        input: "input".into(),
        output: "output".into(),
    });
    assert!(validate(&r).is_err());
    r.suggest_name = false;
    let body: Value = serde_json::from_str(&message(&r)).unwrap();
    assert!(body.get("options").is_none());
}
