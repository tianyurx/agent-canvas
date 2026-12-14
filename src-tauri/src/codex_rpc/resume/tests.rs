use super::*;

const SID: &str = "01a26fef-fe22-7703-878d-72c0a4a1846c";
const TURN: &str = "01a26fef-ff8a-7e71-a573-e16e24443dda";
const OTHER: &str = "01a26ff0-17ec-75d2-a26a-84e348645840";

fn wire() -> (Transport, mpsc::Sender<Value>, mpsc::Receiver<Value>) {
    let (outgoing, requests) = mpsc::sync_channel(4);
    let (events, incoming) = mpsc::channel();
    let write: Output = Box::new(move |value, receipt| {
        outgoing.try_send(value).map_err(|_| UNAVAILABLE)?;
        if let Some(ack) = receipt {
            ack.submitted()
        }
        Ok(())
    });
    (
        Transport {
            revoked: std::sync::Arc::new(AtomicBool::new(false)),
            outgoing: write,
            incoming,
        },
        events,
        requests,
    )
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
pub(crate) fn server_script(
    home: &Path,
    cwd: &Path,
    path: &Path,
    sid: &str,
    replaced: bool,
    notice: Option<(&str, Value)>,
) -> String {
    let thread = json!({"id":sid,"path":path,"cwd":cwd,"model":"model-a","modelProvider":"openai",
     "ephemeral":false,"status":{"type":"idle"}});
    let account = json!({"requiresOpenaiAuth":true,"account":{"type":"chatgpt","email":"study@example.invalid",
     "workspaceName":"Testing"},"userId":"a"});
    let mut second = account.clone();
    if replaced {
        second["userId"] = json!("b");
    }
    let mut script = String::from("#!/bin/sh\nset -eu\n");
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
        if let Some((target, row)) = &notice {
            if *target == method && response["id"] != 3 {
                script.push_str(&format!("printf '%s\\n' '{row}'\n"));
            }
        }
        if !response.is_null() {
            let quoted = response.to_string().replace('\'', "'\"'\"'");
            script.push_str(&format!("printf '%s\\n' '{quoted}'\n"));
        }
    }
    if let Some(("pending", row)) = &notice {
        for frame in [event(sid, TURN, "inProgress"), callback(sid), row.clone()] {
            script.push_str(&format!("printf '%s\\n' '{frame}'\n"));
        }
    }
    for row in [
        event(sid, TURN, "inProgress"),
        item(sid, TURN, Some("final_answer"), "answer"),
        event(sid, TURN, "completed"),
    ] {
        script.push_str(&format!("printf '%s\\n' '{row}'\n"));
    }
    if let Some(("terminal", row)) = &notice {
        script.push_str(&format!("printf '%s\\n' '{row}'\n"));
    }
    script
}

#[cfg(unix)]
fn fixture(replaced: bool, notice: Option<(&str, Value)>) -> Result<Prepared, String> {
    let home = "/isolated";
    let path = "/isolated/sessions/example.jsonl";
    let cwd = "/workspace";
    let script = server_script(
        Path::new(home),
        Path::new(cwd),
        Path::new(path),
        SID,
        replaced,
        notice,
    );
    let mut cmd = Command::new("/bin/sh");
    cmd.env_clear()
        .env("CODEX_HOME", home)
        .args(["-c", &script]);
    prepare(&mut cmd, SID, Path::new(cwd), Path::new(path), None)
}

#[test]
#[cfg(unix)]
fn expired_draft_requires_the_same_checked_account_and_unrevoked_review() {
    let mut client = fixture(false, None).unwrap();
    let scope = client.draft_scope("checked-profile", None).unwrap();
    let initial = scope.label.clone();
    assert!(uuid(&initial));
    let same = client.draft_scope("checked-profile", Some(scope)).unwrap();
    assert_eq!(same.label, initial);
    let other = client.draft_scope("other-profile", Some(same)).unwrap();
    assert_ne!(other.label, initial);
    let previous = other.label.clone();
    client.identity["userId"] = json!("different-user");
    let changed = client.draft_scope("other-profile", Some(other)).unwrap();
    assert_ne!(changed.label, previous);
    let mut next = fixture(false, None).unwrap();
    next.identity = client.identity.clone();
    client.io.revoked.store(true, Ordering::Release);
    let previous = changed.label.clone();
    let fresh = next.draft_scope("other-profile", Some(changed)).unwrap();
    assert_ne!(fresh.label, previous);
    next.identity["userId"] = Value::Null;
    assert!(next.draft_scope("other-profile", Some(fresh)).is_none());
    next.provider = "other-provider".into();
    assert!(next.draft_scope("other-profile", None).is_none());
}

#[test]
#[cfg(unix)]
fn account_notice_before_dispatch_invalidates_an_unchanged_identity() {
    let changed = json!({"method":"account/updated","params":{"authMode":"chatgpt","reason":null}});
    assert!(fixture(false, Some(("thread/resume", changed.clone()))).is_err());
    for (notice, valid) in [
        (changed, false),
        (
            json!({"method":"account/login/completed","params":{"success":true}}),
            false,
        ),
        (
            json!({"method":"account/updated","params":{"reason":"workspaceRoutingReady"}}),
            true,
        ),
        (
            json!({"method":"account/rateLimits/updated","params":{}}),
            true,
        ),
    ] {
        let route = fixture(false, Some(("account/read", notice))).unwrap();
        let mut consumed = false;
        let result = route.send(
            "reviewed",
            &std::sync::Arc::new(AtomicBool::new(false)),
            |_| {},
            || {
                consumed = true;
                true
            },
        );
        assert_eq!(consumed, valid);
        assert_eq!(
            result.map(|r| r.status),
            if valid {
                Ok("replied")
            } else {
                Err(NotSent::AccountChanged)
            }
        );
    }
}

#[test]
#[cfg(unix)]
fn account_notice_after_dispatch_never_certifies_a_reply() {
    for position in ["turn/start", "pending", "terminal"] {
        let notice = json!({"method":"account/updated","params":{}});
        let route = fixture(false, Some((position, notice))).unwrap();
        let mut started = false;
        let outcome = route
            .send(
                "reviewed",
                &std::sync::Arc::new(AtomicBool::new(false)),
                |_| started = true,
                || true,
            )
            .unwrap();
        assert_eq!(started, position != "turn/start");
        assert_eq!(outcome.turn.as_deref(), started.then_some(TURN));
        assert!(crate::questions::testing::by_node(&format!("l:codex:{SID}")).is_none());
        if position == "terminal" {
            assert!(!outcome.account_changed);
            assert_eq!(outcome.status, "replied");
            assert_eq!(outcome.answer.as_deref(), Some("answer"));
        } else {
            assert_eq!(outcome.status, "unconfirmed");
            assert!(outcome.account_changed);
            assert!(outcome.answer.is_none() && !outcome.recoverable);
        }
    }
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
        let route = fixture(replace, None).unwrap();
        assert_eq!(route.account, "study@example.invalid · Testing");
        let mut started = false;
        let out = route.send(
            "reviewed",
            &std::sync::Arc::new(AtomicBool::new(stop)),
            |_| started = true,
            || valid,
        );
        if replace || !valid || stop {
            assert!(!started);
            assert_eq!(
                out.err(),
                Some(if replace {
                    NotSent::AccountChanged
                } else {
                    NotSent::Other
                })
            );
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

fn callback(sid: &str) -> Value {
    json!({"id":0,"method":"item/tool/requestUserInput","params":{
        "threadId":sid,"turnId":TURN,"itemId":"call-1","autoResolutionMs":null,"isBlocking":false,
        "questions":[
            {"header":"Layout","id":"format","question":"Layout?","isOther":false,"isSecret":false,
             "options":[{"label":"Compact","description":"Short"}]},
            {"header":"Name","id":"name","question":"Name?","isOther":true,"isSecret":false,"options":null}
        ]
    }})
}

#[test]
fn live_callback_returns_exact_fields_on_one_started_turn() {
    use crate::questions::{testing, Answer, Response};
    let sid = "01a26fef-fe22-7703-878d-72c0a4a18477";
    let node = format!("l:codex:{sid}");
    let (io, events, output) = wire();
    let reader = std::thread::spawn(move || observe(&io, sid, &AtomicBool::new(false), |_| {}));
    for frame in [ack(), event(sid, TURN, "inProgress"), callback(sid)] {
        events.send(frame).unwrap();
    }
    let end = Instant::now() + Duration::from_secs(4);
    let row = loop {
        if let Some(row) = testing::by_node(&node) {
            break row;
        }
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(5));
    };
    assert!(testing::by_node(&format!("l:claude:{sid}")).is_none());
    assert!(testing::by_node(&format!("l:{sid}")).is_none());
    assert_eq!(row.harness, "codex");
    assert!(!row.prompt.permission);
    let ack = testing::submit(
        &row.id,
        Answer {
            cancel: false,
            fields: vec![
                Response {
                    picks: vec![0],
                    text: String::new(),
                },
                Response {
                    picks: vec![],
                    text: "周报".into(),
                },
            ],
        },
    );
    ack.recv_timeout(Duration::from_secs(2)).unwrap();
    assert_eq!(
        output.recv_timeout(Duration::from_secs(2)).unwrap(),
        json!({"id":0,"result":{"answers":{"format":{"answers":["Compact"]},"name":{"answers":["周报"]}}}})
    );
    events.send(item(sid, TURN, None, "done")).unwrap();
    events.send(event(sid, TURN, "completed")).unwrap();
    let result = reader.join().unwrap();
    assert_eq!(result.status, "replied");
    assert_eq!(result.answer.as_deref(), Some("done"));
    assert!(testing::by_node(&node).is_none());
    assert!(output.try_recv().is_err());
}

#[test]
fn secret_wrong_or_unconfirmed_turns_and_unsupported_methods_cannot_ask() {
    let wrong = callback(OTHER);
    let mut stale = callback(SID);
    stale["params"]["turnId"] = json!(OTHER);
    let mut secret = callback(SID);
    secret["params"]["questions"][1]["isSecret"] = json!(true);
    let mut duplicate = callback(SID);
    duplicate["params"]["questions"][1]["id"] = json!("format");
    let mut command = callback(SID);
    command["method"] = json!("item/permissions/requestApproval");
    for row in [wrong, stale, secret, duplicate, command] {
        let (outcome, _, requests) = scripted(
            vec![
                ack(),
                event(SID, TURN, "inProgress"),
                row,
                event(SID, TURN, "completed"),
            ],
            false,
        );
        assert_eq!(outcome.status, "unconfirmed");
        assert!(requests.is_empty());
    }
    let (outcome, _, requests) = scripted(
        vec![ack(), callback(SID), event(SID, TURN, "completed")],
        false,
    );
    assert_eq!(outcome.status, "unconfirmed");
    assert!(requests.is_empty());
}

#[test]
fn withdrawn_or_duplicate_requests_cannot_answer_and_cancel_returns_no_fields() {
    use crate::questions::{testing, Answer};
    let route = Route::new(
        "l:fixture",
        "codex",
        std::sync::Arc::new(AtomicBool::new(false)),
        Instant::now() + Duration::from_secs(10),
    );
    let (io, _, out) = wire();
    let mut requests = questions::Requests::default();
    let mut row = callback(SID);
    requests.begin(&row, &route, SID, TURN).unwrap();
    let cancel = || Answer {
        cancel: true,
        fields: vec![],
    };
    let id = testing::list(&route)[0].id.clone();
    let receipt = testing::submit(&id, cancel());
    requests.withdraw(&json!(0));
    requests.flush(&io).unwrap();
    assert!(receipt.try_recv().is_err());
    assert!(out.try_recv().is_err());
    assert!(testing::reply(&route, &id, cancel()).is_err());
    assert!(requests.begin(&row, &route, SID, TURN).is_err());
    row["id"] = json!("next");
    assert!(requests.begin(&row, &route, SID, TURN).is_err());
    row["id"] = json!("final");
    row["params"]["itemId"] = json!("call-2");
    requests.begin(&row, &route, SID, TURN).unwrap();
    let id = testing::list(&route)[0].id.clone();
    testing::reply(&route, &id, cancel()).unwrap();
    requests.flush(&io).unwrap();
    assert_eq!(
        out.try_recv().unwrap(),
        json!({"id":"final","result":{"answers":{}}})
    );
}
