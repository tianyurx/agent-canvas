use super::*;

const SID: &str = "01a26fef-fe22-7703-878d-72c0a4a1846c";
const TURN: &str = "01a26fef-ff8a-7e71-a573-e16e24443dda";
const OTHER: &str = "01a26ff0-17ec-75d2-a26a-84e348645840";

fn wire() -> (Transport, mpsc::Sender<Value>, mpsc::Receiver<Value>) {
    let (outgoing, requests) = mpsc::sync_channel(4);
    let (events, incoming) = mpsc::channel();
    (Transport { outgoing, incoming }, events, requests)
}

fn ack() -> Value {
    json!({"id":START,"result":{"turn":{"id":TURN,"status":"inProgress"}}})
}

fn event(sid: &str, turn: &str, status: &str) -> Value {
    let method = if status == "inProgress" {
        "turn/started"
    } else {
        "turn/completed"
    };
    json!({"method":method,"params":{"threadId":sid,"turn":{"id":turn,"status":status}}})
}

fn item(sid: &str, turn: &str, phase: Option<&str>, text: &str) -> Value {
    json!({"method":"item/completed","params":{"threadId":sid,"turnId":turn,"item":{
       "type":"agentMessage","text":text,"phase":phase
    }}})
}

fn scripted(rows: Vec<Value>, cancel: bool) -> (Outcome, Vec<String>, Vec<Value>) {
    let (io, events, requests) = wire();
    for row in rows {
        events.send(row).unwrap();
    }
    drop(events);
    let mut started = Vec::new();
    let result = observe(&io, SID, &AtomicBool::new(cancel), |id| {
        started.push(id.to_owned())
    });
    (result, started, requests.try_iter().collect())
}

#[test]
fn binds_response_to_thread_turn_and_terminal_before_showing_text() {
    let rows = vec![
        event(OTHER, TURN, "inProgress"),
        event(SID, OTHER, "inProgress"),
        event(SID, TURN, "inProgress"),
        item(SID, TURN, None, "correct"),
        ack(),
        item(SID, OTHER, None, "wrong"),
        item(OTHER, TURN, None, "wrong"),
        item(SID, TURN, Some("commentary"), "intermediate"),
        event(SID, OTHER, "failed"),
        event(OTHER, TURN, "interrupted"),
        event(SID, TURN, "completed"),
    ];
    let (outcome, started, requests) = scripted(rows, false);
    assert_eq!(outcome.turn.as_deref(), Some(TURN));
    assert_eq!(outcome.status, "replied");
    assert_eq!(outcome.answer.as_deref(), Some("correct"));
    assert_eq!(started, [TURN]);
    assert!(requests.is_empty());
}

#[test]
fn no_answer_for_partial_text_failures_lost_responses_or_server_requests() {
    for (last, status) in [
        (event(SID, TURN, "completed"), "completed"),
        (event(SID, TURN, "failed"), "failed"),
        (event(SID, TURN, "interrupted"), "interrupted"),
        (event(SID, OTHER, "completed"), "unconfirmed"),
        (
            json!({"method":"item/commandExecution/requestApproval","id":321}),
            "unconfirmed",
        ),
        (
            json!({"id":START,"error":{"message":"private response"}}),
            "unconfirmed",
        ),
        (json!({"id":INTERRUPT,"result":{}}), "unconfirmed"),
    ] {
        let (outcome, _, requests) = scripted(
            vec![
                ack(),
                event(SID, TURN, "inProgress"),
                item(SID, TURN, Some("partial_answer"), "secret"),
                last,
            ],
            false,
        );
        assert_eq!(outcome.status, status);
        assert_eq!(outcome.answer, None);
        assert!(requests.is_empty());
    }
    let (outcome, _, _) = scripted(vec![ack(), item(SID, TURN, None, "unconfirmed")], false);
    assert_eq!(outcome.status, "unconfirmed");
    assert_eq!(outcome.answer, None);
}

#[test]
fn cancel_needs_active_correlation_and_a_terminal_even_when_a_turn_is_silent() {
    let (io, events, requests) = wire();
    let cancel = AtomicBool::new(false);
    thread::scope(|scope| {
        let worker = scope.spawn(move || {
            observe(&io, SID, &cancel, |id| {
                assert_eq!(id, TURN);
                cancel.store(true, Ordering::Release);
            })
        });
        events.send(ack()).unwrap();
        events.send(event(SID, OTHER, "inProgress")).unwrap();
        assert!(requests.recv_timeout(Duration::from_millis(100)).is_err());
        events.send(event(SID, TURN, "inProgress")).unwrap();
        let req = requests.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(
            req,
            json!({"id":INTERRUPT,"method":"turn/interrupt","params":{"threadId":SID,"turnId":TURN}})
        );
        events.send(json!({"id":INTERRUPT,"result":{}})).unwrap();
        events.send(event(SID, OTHER, "interrupted")).unwrap();
        events.send(event(SID, TURN, "interrupted")).unwrap();
        let outcome = worker.join().unwrap();
        assert_eq!(outcome.status, "interrupted");
        assert_eq!(outcome.answer, None);
        assert!(requests.try_recv().is_err());
    });
}

#[test]
fn user_cancel_is_not_a_receipt_and_cannot_overwrite_a_racing_completion() {
    let mut rows = vec![
        event(SID, TURN, "inProgress"),
        ack(),
        json!({"id":INTERRUPT,"result":{}}),
    ];
    let (unknown, _, requests) = scripted(rows.clone(), true);
    assert_eq!(requests.len(), 1);
    assert_eq!(unknown.status, "unconfirmed");
    let mut terminal = event(SID, TURN, "completed");
    terminal["params"]["turn"]["items"] =
        json!([{"type":"agentMessage","phase":"final_answer","text":"finished"}]);
    rows.push(terminal);
    let (finished, _, requests) = scripted(rows, true);
    assert_eq!(requests.len(), 1);
    assert_eq!(finished.status, "replied");
    assert_eq!(finished.answer.as_deref(), Some("finished"));
}

#[test]
fn only_explicit_identity_evidence_is_displayed() {
    for account in [
        Value::Null,
        json!({"type":"apiKey"}),
        json!({"type":"chatgpt","email":null}),
        json!({"type":"chatgpt","email":"bad@invalid\nsecond-line"}),
    ] {
        assert_eq!(
            identity_label(
                &json!({"requiresOpenaiAuth":true,"account":account}),
                "openai"
            )
            .unwrap_err(),
            ACCOUNT
        );
    }
    let local = json!({"requiresOpenaiAuth":false,"account":null});
    assert!(identity_label(&local, "openai").is_err());
    assert!(identity_label(&local, "fixture")
        .unwrap()
        .starts_with("fixture"));
    assert!(identity_label(&json!({"requiresOpenaiAuth":false}), "fixture").is_err());
}

#[cfg(unix)]
fn fixture(replaced: bool) -> Prepared {
    let home = "/isolated";
    let path = "/isolated/sessions/example.jsonl";
    let cwd = "/workspace";
    let thread = json!({"id":SID,"path":path,"cwd":cwd,"model":"model-a","modelProvider":"openai",
     "ephemeral":false,"status":{"type":"idle"}});
    let account = json!({"requiresOpenaiAuth":true,"account":{"type":"chatgpt","email":"study@example.invalid",
     "workspaceName":"Testing"},"userId":"a"});
    let mut second = account.clone();
    if replaced {
        second["userId"] = json!("b");
    }
    let mut script = String::from("set -eu\n");
    for (method, response) in [
        ("initialize", json!({"id":1,"result":{"codexHome":home}})),
        ("initialized", Value::Null),
        ("thread/read", json!({"id":2,"result":{"thread":thread}})),
        ("account/read", json!({"id":3,"result":account})),
        (
            "thread/resume",
            json!({"id":4,"result":{"thread":thread,"cwd":cwd,"approvalPolicy":"never",
    "sandbox":{"type":"readOnly","networkAccess":false},"model":"model-a","modelProvider":"openai"}}),
        ),
        ("thread/read", json!({"id":5,"result":{"thread":thread}})),
        ("account/read", json!({"id":6,"result":second})),
        ("turn/start", ack()),
    ] {
        script.push_str(&format!(
            "IFS= read -r line\ncase $line in *'\"method\":\"{method}\"'*) ;; *) exit 1;; esac\n"
        ));
        if !response.is_null() {
            script.push_str(&format!("printf '%s\\n' '{response}'\n"));
        }
    }
    for row in [
        event(SID, TURN, "inProgress"),
        item(SID, TURN, Some("final_answer"), "answer"),
        event(SID, TURN, "completed"),
    ] {
        script.push_str(&format!("printf '%s\\n' '{row}'\n"));
    }
    let mut cmd = Command::new("/bin/sh");
    cmd.env_clear()
        .env("CODEX_HOME", home)
        .args(["-c", &script]);
    prepare(&mut cmd, SID, Path::new(cwd), Path::new(path), None).unwrap()
}

#[test]
#[cfg(unix)]
fn transport_rechecks_identity_and_last_file_guard_before_dispatch() {
    for (replace, valid, stop) in [
        (true, true, false),
        (false, false, false),
        (false, true, true),
        (false, true, false),
    ] {
        let route = fixture(replace);
        assert_eq!(route.account, "study@example.invalid · Testing");
        let mut started = false;
        let out = route.send(
            "reviewed",
            &AtomicBool::new(stop),
            |_| started = true,
            || valid,
        );
        if replace || !valid || stop {
            assert!(!started);
            assert!(out.is_err());
        } else {
            assert!(started);
            assert_eq!(out.unwrap().status, "replied");
        }
    }
}

#[test]
fn rejects_redirected_busy_or_unsupported_threads() {
    let base = json!({"thread":{"id":SID,"path":"/a","cwd":"/b","ephemeral":false,"status":{"type":"idle"}}});
    assert!(verify(&base, SID, "/b", "/a", true).is_ok());
    for (field, bad) in [
        ("id", json!(OTHER)),
        ("path", json!("/c")),
        ("cwd", json!("/d")),
        ("ephemeral", json!(true)),
        ("parentThreadId", json!(OTHER)),
        ("canAcceptDirectInput", json!(false)),
        ("status", json!({"type":"active"})),
    ] {
        let mut input = base.clone();
        input["thread"][field] = bad;
        assert!(verify(&input, SID, "/b", "/a", true).is_err());
    }
}
