use super::*;

const SID: &str = "12345678-4321-4000-8000-123456789abc";
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        Self(private_provider_dir().unwrap().canonicalize().unwrap())
    }
    fn engine(&self) -> Engine {
        let mut engine = Engine::default();
        engine.home = self.0.clone();
        engine
    }
    fn claude(&self) -> PathBuf {
        let name: String = self
            .0
            .to_str()
            .unwrap()
            .chars()
            .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
            .collect();
        let path = self
            .0
            .join(".claude/projects")
            .join(name)
            .join(format!("{SID}.jsonl"));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let row = json!({"type":"assistant","cwd":self.0,"sessionId":SID,"message":{"role":"assistant","content":"Ready"}});
        fs::write(&path, format!("{row}\n")).unwrap();
        path
    }
    fn codex(&self) -> PathBuf {
        let path = self
            .0
            .join(".codex/sessions/2026/01/01/rollout-example.jsonl");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let meta = json!({"type":"session_meta","payload":{"id":SID,"cwd":self.0}});
        let row = json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Ready"}]}});
        fs::write(&path, format!("{meta}\n{row}\n")).unwrap();
        path
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn updated(path: &Path) -> i64 {
    Stamp::read(path).unwrap().millis().unwrap()
}

#[test]
fn message_models_are_bounded_and_never_change_client() {
    for provider in ["claude", "codex", "copilot"] {
        assert!(check_model(provider, None).is_ok());
        for bad in [
            "",
            "--help",
            "x y",
            "claude-a\nb",
            "sk-private",
            "ghp_demo",
            "http:demo",
            &"a".repeat(129),
        ] {
            assert_eq!(
                check_model(provider, Some(bad)).unwrap_err().delivery,
                Delivery::NotSent
            );
        }
    }
    for (provider, model) in [
        ("claude", "gpt-fixture"),
        ("codex", "opus"),
        ("copilot", "model-a"),
    ] {
        assert!(check_model(provider, Some(model)).is_err());
    }
}

#[test]
fn same_uuid_different_clients_changed_files_and_ambiguous_logs() {
    let dir = Temp::new();
    let c = dir.codex();
    let a = dir.claude();
    let mut e = dir.engine();
    let id = format!("l:codex:{SID}");
    let exact = resolve_target(&mut e, &id, updated(&c), &c).unwrap();
    assert!(exact.unchanged());
    assert!(resolve_target(&mut e, &format!("l:claude:{SID}"), updated(&a), &a).is_some());
    assert!(resolve_target(&mut e, &id, updated(&c), &a).is_none());
    assert!(resolve_target(&mut e, &id, updated(&c) - 1, &c).is_none());
    assert!(resolve_target(&mut e, &format!("cx:{SID}"), updated(&c), &c).is_none());
    fs::copy(&c, c.with_file_name("rollout-duplicate.jsonl")).unwrap();
    assert!(resolve_target(&mut e, &id, updated(&c), &c).is_none());
    fs::write(c, b"changed").unwrap();
    assert!(!exact.unchanged());
}

#[test]
fn claude_requires_exact_project_uuid_and_success() {
    let dir = Temp::new();
    let path = dir.claude();
    assert_eq!(claude_project(&path, SID).unwrap(), dir.0);
    assert!(claude_project(&path, "another").is_none());
    let other = dir.0.join("other");
    fs::create_dir(&other).unwrap();
    let moved = other.join("elsewhere.jsonl");
    fs::copy(path, &moved).unwrap();
    assert!(claude_project(&moved, SID).is_none());
    let mut response = json!({"type":"result","session_id":SID,"subtype":"success","is_error":false,"result":"ok"});
    let check = |row: &Value| claude_reply(row.to_string().as_bytes(), SID);
    assert_eq!(check(&response).unwrap(), "ok");
    for (field, value) in [
        ("session_id", json!("other")),
        ("subtype", json!("error")),
        ("is_error", json!(true)),
        ("result", json!("")),
    ] {
        let old = response[field].take();
        response[field] = value;
        assert_eq!(check(&response).unwrap_err().delivery, Delivery::Unknown);
        response[field] = old;
    }
    assert!(claude_reply(&b"ok"[..], SID).is_err());
}

#[cfg(unix)]
#[test]
fn claude_fake_client_receives_only_stdin_and_explicit_resume_id() {
    let dir = Temp::new();
    let path = dir.claude();
    let target = resolve_target(
        &mut dir.engine(),
        &format!("l:claude:{SID}"),
        updated(&path),
        &path,
    )
    .unwrap();
    let mut cmd = cli_command(Path::new("/bin/sh"), "claude", &dir.0).unwrap();
    let reply = json!({"type":"result","session_id":SID,"subtype":"success","is_error":false,"result":"ok"});
    cmd.args([
        "-c",
        &format!(
            r#"
        test "$1" = "--print" && test "$2" = "--resume" && test "$3" = "{SID}" || exit 8
        case " $* " in *" --model sonnet "*) ;; *) exit 7 ;; esac
        test "$(cat)" = "draft --not-a-flag" || exit 9
        printf '%s\n' '{reply}'
    "#
        ),
        "fixture",
    ]);
    assert_eq!(
        client(
            cmd,
            target,
            "draft --not-a-flag".into(),
            Arc::default(),
            ToolMode::Chat,
            Some("sonnet"),
        )
        .unwrap(),
        "ok"
    );
}

#[cfg(unix)]
#[test]
fn claude_agent_resumes_in_the_verified_project_and_scopes_its_tools() {
    let dir = Temp::new();
    let path = dir.claude();
    let target = resolve_target(
        &mut dir.engine(),
        &format!("l:claude:{SID}"),
        updated(&path),
        &path,
    )
    .unwrap();
    for mode in [ToolMode::Read, ToolMode::Agent] {
        let mut cmd = Command::new("/bin/sh");
        configure(&mut cmd, &target, mode, Some("claude-fixture")).unwrap();
        assert!(cmd.get_args().any(|a| a == "claude-fixture"));
        let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
        assert_eq!(cmd.get_current_dir(), Some(dir.0.as_path()));
        assert!(args
            .windows(2)
            .any(|a| a == ["--permission-prompt-tool", "stdio"]));
        assert!(args
            .windows(2)
            .any(|a| a == ["--permission-mode", "default"]));
        let tools = args[args.iter().position(|arg| *arg == "--tools").unwrap() + 1];
        assert!(tools.contains("Read"));
        assert_eq!(tools.contains("Bash"), mode == ToolMode::Agent);
    }
    assert!(checked_workspace(Path::new("/"), ToolMode::Agent).is_err());
    let mut cmd = cli_command(Path::new("/bin/sh"), "claude", &dir.0).unwrap();
    let init = json!({"type":"system","subtype":"init","session_id":SID,"tools":["Read","Bash"]});
    let reply = json!({"type":"result","session_id":SID,"subtype":"success","is_error":false,"result":"ok"});
    cmd.args([
        "-c",
        &format!(
            r#"
        test "$2" = "--resume" && test "$3" = "{SID}" || exit 8
        IFS= read -r line || exit 9
        case "$line" in *'fixture message'*) ;; *) exit 10;; esac
        printf '%s\n' '{init}' '{reply}'
    "#
        ),
        "fixture",
    ]);
    assert_eq!(
        client(
            cmd,
            target,
            "fixture message".into(),
            Arc::default(),
            ToolMode::Agent,
            None,
        )
        .unwrap(),
        "ok"
    );
}

#[cfg(unix)]
#[test]
fn codex_app_server_checks_before_one_turn_and_rejects_account_changes() {
    let dir = Temp::new();
    let path = dir.codex();
    let home = dir.0.join(".codex");
    let target = resolve_target(
        &mut dir.engine(),
        &format!("l:codex:{SID}"),
        updated(&path),
        &path,
    )
    .unwrap();
    let run = |changed, model: Option<&str>| {
        let mut script = resume::tests::server_script(&home, &dir.0, &path, SID, changed, None);
        if let Some(expected) = model {
            for method in ["thread/resume", "turn/start"] {
                let check = format!(r#""method":"{method}""#);
                script = script.replace(&check, &format!(r#"{check}'*'"model":"{expected}""#));
            }
        }
        let mut cmd = Command::new("/bin/sh");
        cmd.env_clear().args(["-c", &script]);
        codex(
            &mut cmd,
            &home,
            &target,
            "Can you check this?",
            &Arc::default(),
            ToolMode::Read,
            model,
        )
    };
    assert_eq!(run(false, None).unwrap(), "answer");
    assert_eq!(run(false, Some("model-a")).unwrap(), "answer");
    assert_eq!(
        run(false, Some("model-b")).unwrap_err().delivery,
        Delivery::NotSent
    );
    assert_eq!(
        run(true, Some("model-a")).unwrap_err().delivery,
        Delivery::NotSent
    );
    let agent = |scope: &str| {
        let script = resume::tests::server_script(&home, &dir.0, &path, SID, false, None)
            .replace(r#""type":"readOnly""#, scope)
            .replace(
                r#""method":"turn/start""#,
                r#""method":"turn/start"'*'"type":"workspaceWrite""#,
            );
        let mut cmd = Command::new("/bin/sh");
        cmd.env_clear().args(["-c", &script]);
        codex(
            &mut cmd,
            &home,
            &target,
            "fixture",
            &Arc::default(),
            ToolMode::Agent,
            None,
        )
    };
    assert_eq!(
        agent(r#""type":"workspaceWrite","writableRoots":[]"#).unwrap(),
        "answer"
    );
    for bad in [
        r#""type":"readOnly""#,
        r#""type":"workspaceWrite","writableRoots":["/"]"#,
    ] {
        assert_eq!(agent(bad).unwrap_err().delivery, Delivery::NotSent);
    }
}

#[test]
fn acp_needs_exact_load_replay_before_message_and_never_falls_back_to_new() {
    let exchange = |can_load: bool, session: &str, last: &str, ack: Value| {
        let rows = [
            json!({"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":can_load}}}),
            json!({"method":"session/update","params":{"sessionId":session,"update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":last}}}}),
            json!({"id":2,"result":ack}),
            json!({"method":"session/update","params":{"sessionId":SID,"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"answer"}}}}),
            json!({"id":3,"result":{"stopReason":"end_turn"}}),
        ];
        let stdout = rows
            .into_iter()
            .map(|mut v| {
                v["jsonrpc"] = json!("2.0");
                format!("{v}\n")
            })
            .collect::<String>();
        let mut writes = Vec::new();
        let result = managed_acp::resume(
            &mut writes,
            stdout.as_bytes(),
            "/fixture",
            SID,
            "only-this-draft",
            Arc::default(),
            |text| text == Some("known"),
        );
        let text = String::from_utf8(writes).unwrap();
        assert!(!text.contains("session/new"));
        assert!(!text.contains("known"));
        (result, text)
    };
    let (answer, sent) = exchange(true, SID, "known", json!({}));
    assert_eq!(answer.unwrap(), "answer");
    assert_eq!(sent.matches("session/load").count(), 1);
    assert_eq!(sent.matches("session/prompt").count(), 1);
    assert_eq!(sent.matches(SID).count(), 2);
    for (failed, requests) in [
        exchange(false, SID, "known", json!({})),
        exchange(true, "other", "known", json!({})),
        exchange(true, SID, "other", json!({})),
        exchange(true, SID, "known", json!({"sessionId":"other"})),
    ] {
        assert_eq!(failed.unwrap_err(), managed_acp::NOT_SENT);
        assert!(!requests.contains("only-this-draft"));
    }
}

#[test]
fn working_and_recent_unanswered_threads_are_not_dispatch_targets() {
    let dir = Temp::new();
    let mut e = dir.engine();
    let path = dir.codex();
    let start = json!({"timestamp":chrono::Utc::now().to_rfc3339(),"type":"event_msg",
        "payload":{"type":"task_started","turn_id":"active","thread_id":SID}});
    writeln!(
        fs::OpenOptions::new().append(true).open(&path).unwrap(),
        "{start}"
    )
    .unwrap();
    assert!(resolve_target(&mut e, &format!("l:codex:{SID}"), updated(&path), &path).is_none());
    let path = dir.claude();
    let row = json!({"type":"user","sessionId":SID,"cwd":dir.0,"message":{"role":"user","content":"Pending"}});
    writeln!(
        fs::OpenOptions::new().append(true).open(&path).unwrap(),
        "{row}"
    )
    .unwrap();
    assert!(resolve_target(&mut e, &format!("l:claude:{SID}"), updated(&path), &path).is_none());
}

#[test]
fn antigravity_app_needs_replay_and_never_crosses_colliding_surfaces() {
    let dir = Temp::new();
    let mut e = dir.engine();
    let session = |kind: &str| {
        dir.0
            .join(".gemini")
            .join(kind)
            .join("brain")
            .join(SID)
            .join(".system_generated/logs/transcript.jsonl")
    };
    let path = session("antigravity");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let question =
        json!({"type":"USER_INPUT","source":"USER_EXPLICIT","content":"Review this draft"});
    let reply = json!({"type":"PLANNER_RESPONSE","source":"MODEL","content":"Reviewed"});
    fs::write(&path, format!("{question}\n{reply}\n")).unwrap();
    let id = format!("l:antigravity:app:{SID}");
    let t = resolve_target(&mut e, &id, updated(&path), &path).unwrap();
    assert_eq!(t.last_user.as_deref(), Some("Review this draft"));
    let cli = session("antigravity-cli");
    fs::create_dir_all(cli.parent().unwrap()).unwrap();
    fs::copy(&path, &cli).unwrap();
    assert!(resolve_target(&mut e, &id, updated(&path), &path).is_none());
}
