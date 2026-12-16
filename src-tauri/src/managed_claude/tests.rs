use super::*;
use crate::questions::{testing, Response};
use std::io::{BufReader, Cursor};

fn setup() -> (Arc<AtomicBool>, Route) {
    let stop = Arc::new(AtomicBool::new(false));
    let route = Route::new(
        "fixture",
        "claude",
        stop.clone(),
        Instant::now() + Duration::from_secs(20),
    );
    (stop, route)
}

fn question(text: &str, multi: bool) -> Value {
    json!({"header":"Layout","question":text,"multiSelect":multi,
        "options":[{"label":"Compact","description":"Short"},{"label":"Wide","description":"Long"}]})
}

fn ask(id: &str, questions: Value) -> Value {
    json!({"type":"control_request","request_id":id,"request":{
        "subtype":"can_use_tool","tool_name":ASK,"input":{"questions":questions},
        "tool_use_id":"toolu_fixture","requires_user_interaction":true
    }})
}

fn terminal() -> Value {
    json!({"type":"result","subtype":"success","is_error":false,"result":"Done","usage":{"input_tokens":14}})
}

#[test]
fn malformed_duplicate_and_ambiguous_questions_are_rejected() {
    assert!(prompt(&json!([question("One", false), question("One", true)])).is_none());
    let mut invalid = question("One", false);
    invalid["multiSelect"] = json!("true");
    assert!(prompt(&json!([invalid])).is_none());
    assert!(prompt(&json!([])).is_none());
}

#[test]
fn refuses_missing_failed_oversized_or_unsolicited_tool_sessions() {
    for data in [
        "".into(),
        "{".into(),
        "x".repeat(MAX_LINE + 1),
        json!({"type":"result","subtype":"success","is_error":true,"result":"sensitive"})
            .to_string(),
        format!(
            "{}\n{}",
            json!({"type":"system","subtype":"init","tools":["Read"]}),
            terminal()
        ),
        format!(
            "{}\n{}",
            terminal(),
            json!({"type":"result","is_error":true})
        ),
    ] {
        let (stop, route) = setup();
        let error = exchange(Vec::new(), Cursor::new(data), "test", stop, route).unwrap_err();
        assert!(!error.contains("sensitive"));
    }
}

#[cfg(unix)]
mod duplex {
    use super::*;
    use std::os::unix::net::UnixStream;

    struct Peer {
        stream: BufReader<UnixStream>,
        route: Route,
        stop: Arc<AtomicBool>,
        task: thread::JoinHandle<Result<String, String>>,
    }
    impl Peer {
        fn new() -> Self {
            Self::with_mode(ToolMode::Legacy)
        }
        fn with_mode(mode: ToolMode) -> Self {
            let (stop, route) = setup();
            let (server, client) = UnixStream::pair().unwrap();
            server
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let send = client.try_clone().unwrap();
            let r = route.clone();
            let interrupted = stop.clone();
            let task = thread::spawn(move || {
                exchange_mode(
                    send,
                    BufReader::new(client),
                    "test",
                    interrupted,
                    r,
                    mode,
                    None,
                    "/fixture",
                )
            });
            let mut peer = Self {
                stream: BufReader::new(server),
                route,
                stop,
                task,
            };
            assert_eq!(
                peer.recv(),
                json!({"type":"user","session_id":"","parent_tool_use_id":null,
                "message":{"role":"user","content":"test"}})
            );
            peer
        }
        fn recv(&mut self) -> Value {
            let mut line = String::new();
            self.stream.read_line(&mut line).unwrap();
            serde_json::from_str(&line).unwrap()
        }
        fn send(&mut self, data: Value) {
            write(self.stream.get_mut(), data).unwrap();
        }
        fn pending(&self) -> crate::questions::PendingView {
            let start = Instant::now();
            loop {
                if let Some(item) = testing::list(&self.route).pop() {
                    return item;
                }
                assert!(start.elapsed() < Duration::from_secs(2));
                thread::sleep(Duration::from_millis(5));
            }
        }
        fn finish(mut self) {
            self.send(terminal());
            self.stream
                .get_mut()
                .shutdown(std::net::Shutdown::Write)
                .unwrap();
            let raw = self.task.join().unwrap().unwrap();
            assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(), terminal());
            let mut extra = String::new();
            self.stream.read_to_string(&mut extra).unwrap();
            assert!(extra.is_empty());
            assert!(testing::list(&self.route).is_empty());
        }
    }
    fn cancel() -> Answer {
        Answer {
            cancel: true,
            fields: vec![],
        }
    }
    #[test]
    fn agent_tool_decisions_are_single_use_and_bound_to_original_input() {
        let input = json!({"command":"printf fixture"});
        let request = |id: &str| {
            json!({"type":"control_request","request_id":id,
            "request":{"subtype":"can_use_tool","tool_name":"Bash","input":input}})
        };
        let mut client = Peer::with_mode(ToolMode::Agent);
        client.send(json!({"type":"system","subtype":"init","tools":["Read","Bash"]}));
        client.send(request("cmd1"));
        let view = client.pending();
        assert!(view.prompt.permission && view.prompt.detail.contains("printf fixture"));
        assert!(view.prompt.detail.contains("/fixture"));
        testing::reply(
            &client.route,
            &view.id,
            Answer {
                cancel: false,
                fields: vec![Response {
                    picks: vec![1],
                    text: String::new(),
                }],
            },
        )
        .unwrap();
        assert_eq!(
            client.recv(),
            response("cmd1", json!({"behavior":"allow","updatedInput":input}))
        );
        client.send(request("cmd2"));
        let second = client.pending();
        assert_ne!(view.id, second.id);
        testing::reply(&client.route, &second.id, cancel()).unwrap();
        assert_eq!(client.recv()["response"]["response"]["behavior"], "deny");
        client.finish();
        for mode in [ToolMode::Read, ToolMode::Chat] {
            let mut client = Peer::with_mode(mode);
            client.send(json!({"type":"system","subtype":"init","tools":[]}));
            client.send(request("cmd3"));
            assert_eq!(client.recv()["response"]["response"]["behavior"], "deny");
            client.finish();
        }
    }
    #[test]
    fn real_wire_answers_use_original_question_text_and_no_permission_grants() {
        let mut client = Peer::new();
        let questions = json!([
            question("One?", false),
            question("Two?", true),
            question("Three?", false)
        ]);
        client.send(ask("req", questions.clone()));
        let view = client.pending();
        assert!(!view.prompt.permission && view.prompt.fields[1].multi);
        assert!(view
            .prompt
            .fields
            .iter()
            .all(|f| f.free && f.options.iter().all(|o| !o.grant)));
        testing::reply(
            &client.route,
            &view.id,
            Answer {
                cancel: false,
                fields: vec![
                    Response {
                        picks: vec![1],
                        text: String::new(),
                    },
                    Response {
                        picks: vec![0, 1],
                        text: String::new(),
                    },
                    Response {
                        picks: vec![],
                        text: "自定义".into(),
                    },
                ],
            },
        )
        .unwrap();
        assert_eq!(
            client.recv(),
            json!({"type":"control_response","response":{
                "subtype":"success","request_id":"req","response":{"behavior":"allow",
                    "updatedInput":{"questions":questions,"answers":{
                        "One?":"Wide","Two?":"Compact, Wide","Three?":"自定义"
                    }}
                }
            }})
        );
        assert!(testing::reply(&client.route, &view.id, cancel()).is_err());
        client.finish();
    }

    #[test]
    fn denies_other_tools_and_user_declines_without_allowing_execution() {
        let mut client = Peer::new();
        let mut other = ask("other", json!([]));
        other["request"]["tool_name"] = json!("Read");
        client.send(other);
        assert_eq!(client.recv()["response"]["response"]["behavior"], "deny");
        client.send(ask("decline", json!([question("One?", false)])));
        let view = client.pending();
        testing::reply(&client.route, &view.id, cancel()).unwrap();
        assert_eq!(
            client.recv(),
            response(
                "decline",
                json!({"behavior":"deny","message":"The user declined to answer."})
            )
        );
        client.finish();
    }

    #[test]
    fn canceled_and_terminal_requests_are_inert() {
        let mut client = Peer::new();
        let route = client.route.clone();
        client.send(ask("first", json!([question("One?", false)])));
        let first = client.pending();
        client.send(json!({"type":"control_cancel_request","request_id":"first"}));
        // An unrelated denial is a barrier after cancellation on this stream.
        client.send(ask("bad", json!([])));
        assert_eq!(client.recv()["response"]["request_id"], "bad");
        assert!(testing::reply(&route, &first.id, cancel()).is_err());
        client.send(ask("second", json!([question("Two?", false)])));
        let second = client.pending();
        client.finish();
        assert!(testing::reply(&route, &second.id, cancel()).is_err());
    }
    #[test]
    fn local_stop_with_pending_question_sends_no_response() {
        let mut client = Peer::new();
        client.send(ask("first", json!([question("One?", false)])));
        let pending = client.pending();
        client.stop.store(true, Ordering::Release);
        assert!(client.task.join().unwrap().is_err());
        assert!(testing::reply(&client.route, &pending.id, cancel()).is_err());
        client
            .stream
            .get_mut()
            .shutdown(std::net::Shutdown::Write)
            .unwrap();
        let mut extra = String::new();
        client.stream.read_to_string(&mut extra).unwrap();
        assert!(extra.is_empty());
    }
}

#[test]
#[cfg(target_os = "macos")]
#[ignore = "requires an installed Claude Code CLI and the isolated macOS loopback fixture"]
fn loopback() {
    use std::process::{Command, Stdio};
    let (stop, route) = setup();
    let mut child = Command::new("/usr/bin/python3")
        .args(["../scripts/claude-question-check.py", "--stdio"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let input = child.stdin.take().unwrap();
    let output = child.stdout.take().unwrap();
    let client = route.clone();
    let turn = thread::spawn(move || {
        exchange(
            input,
            BufReader::new(output),
            "Ask a fixture question.",
            stop,
            client,
        )
    });
    let start = Instant::now();
    while !turn.is_finished() && start.elapsed() < Duration::from_secs(15) {
        if let Some(item) = testing::list(&route).pop() {
            assert_eq!(item.prompt.fields[0].question, "Which layout?");
            testing::reply(
                &route,
                &item.id,
                Answer {
                    cancel: false,
                    fields: vec![Response {
                        picks: vec![0],
                        text: String::new(),
                    }],
                },
            )
            .unwrap();
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let result = turn.join().unwrap();
    assert!(child.wait().unwrap().success());
    let data: Value = serde_json::from_str(&result.unwrap()).unwrap();
    assert_eq!(data["result"], "Fixture ok");
    assert!(data["usage"]["input_tokens"].is_u64());
    assert!(testing::list(&route).is_empty());
}
