use super::*;
use crate::questions::{testing, Answer, PendingView, Response};
use std::os::unix::net::UnixStream;

const WAIT: Duration = Duration::from_secs(3);
type Agent = Peer<UnixStream, BufReader<UnixStream>>;

struct Fixture {
    peer: Agent,
    stop: Arc<AtomicBool>,
    route: Route,
    worker: thread::JoinHandle<Result<String, String>>,
}
impl Fixture {
    fn new(timeout: Duration) -> Self {
        let (client, agent) = UnixStream::pair().unwrap();
        agent.set_read_timeout(Some(WAIT)).unwrap();
        let mut peer = Peer::new(agent.try_clone().unwrap(), BufReader::new(agent));
        let stop = Arc::new(AtomicBool::new(false));
        let route = Route::new("test-node", "acp", stop.clone(), Instant::now() + timeout);
        let live = route.clone();
        let flag = stop.clone();
        let worker = thread::spawn(move || {
            exchange_interactive(
                client.try_clone().unwrap(),
                BufReader::new(client),
                "/fixture",
                "Test",
                flag,
                live,
                None,
            )
        });
        assert_eq!(peer.next().unwrap(), initialize_request());
        Self {
            peer,
            stop,
            route,
            worker,
        }
    }
    fn begin(&mut self) {
        self.send(json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}));
        assert_eq!(self.read()["method"], "session/new");
        self.send(json!({"jsonrpc":"2.0","id":2,"result":{"sessionId":"verified"}}));
        assert_eq!(self.read()["method"], "session/prompt");
    }
    fn send(&mut self, v: Value) {
        self.peer.send(v).unwrap()
    }
    fn read(&mut self) -> Value {
        self.peer.next().unwrap()
    }
    fn view(&self) -> PendingView {
        let deadline = Instant::now() + WAIT;
        loop {
            if let Some(view) = testing::list(&self.route).pop() {
                return view;
            }
            assert!(!self.worker.is_finished() && Instant::now() < deadline);
            thread::sleep(Duration::from_millis(2));
        }
    }
    fn answer(&self, id: &str, pick: Option<usize>) -> Result<(), String> {
        testing::reply(
            &self.route,
            id,
            Answer {
                cancel: pick.is_none(),
                fields: pick
                    .into_iter()
                    .map(|i| Response {
                        picks: vec![i],
                        text: String::new(),
                    })
                    .collect(),
            },
        )
    }
    fn close(self) -> Result<String, String> {
        let result = self.worker.join().unwrap();
        assert!(testing::list(&self.route).is_empty());
        result
    }
}

fn request() -> Value {
    json!({"jsonrpc":"2.0","id":"opaque","method":REQUEST,"params":{
      "sessionId":"verified",
      "toolCall":{"toolCallId":"tool","title":"Read a file","kind":"read","rawInput":{"path":"/fixture/main.rs"}},
      "options":[{"kind":"allow_always","optionId":"a","name":"Always"},
                 {"kind":"allow_once","optionId":"b","name":"Allow"},
                 {"kind":"reject_always","optionId":"c","name":"Never"},
                 {"kind":"reject_once","optionId":"d","name":"Reject"}]
    }})
}

fn terminal() -> Value {
    json!({"jsonrpc":"2.0","id":3,"result":{"stopReason":"cancelled"}})
}

#[test]
fn duplex_maps_only_the_current_once_choice_or_cancel_and_continues() {
    let mut f = Fixture::new(WAIT);
    f.begin();
    for (i, (pick, option)) in [(Some(1), Some("b")), (Some(0), Some("d")), (None, None)]
        .into_iter()
        .enumerate()
    {
        let mut req = request();
        let id = if i == 0 {
            json!("opaque")
        } else {
            json!(i + 10)
        };
        req["id"] = id.clone();
        req["params"]["toolCall"]["toolCallId"] = json!(format!("read-{i}"));
        if i == 0 {
            let mut update = req["params"]["toolCall"].take();
            update["sessionUpdate"] = json!("tool_call");
            f.send(json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"verified","update":update}}));
            req["params"]["toolCall"] = json!({"toolCallId":"read-0"});
        }
        f.send(req);
        let row = f.view();
        assert!(row.prompt.permission && row.prompt.detail.contains("/fixture/main.rs"));
        let options = &row.prompt.fields[0].options;
        assert_eq!(options.len(), 2);
        assert!(!options[0].grant && options[1].grant);
        assert!(f.answer(&row.id, Some(2)).is_err());
        f.answer(&row.id, pick).unwrap();
        assert_eq!(f.read(), reply(&id, option));
        assert!(f.answer(&row.id, Some(1)).is_err());
    }
    f.send(
        json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"verified",
        "update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done"}}}}),
    );
    f.send(json!({"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}}));
    assert_eq!(f.close().unwrap(), "Done");
}

#[test]
fn stop_and_expiry_invalidate_the_open_question() {
    for stop in [true, false] {
        let mut f = Fixture::new(if stop {
            WAIT
        } else {
            Duration::from_millis(300)
        });
        f.begin();
        f.send(request());
        let row = f.view();
        if stop {
            f.stop.store(true, Ordering::Release);
            assert_eq!(f.read()["method"], "session/cancel");
        }
        assert_eq!(f.read(), reply(&json!("opaque"), None));
        assert!(f.answer(&row.id, Some(1)).is_err());
        if stop {
            f.send(terminal());
        }
        let err = f.close().unwrap_err();
        if stop {
            assert_eq!(err, CANCEL_CONFIRMED);
        }
    }
}

#[test]
fn disconnect_and_terminal_close_pending_without_human_input() {
    for disconnect in [true, false] {
        let mut f = Fixture::new(WAIT);
        f.begin();
        f.send(request());
        let id = f.view().id;
        if disconnect {
            f.peer.input.shutdown(std::net::Shutdown::Write).unwrap();
        } else {
            f.send(terminal());
        }
        let route = f.route.clone();
        assert_eq!(
            f.close().unwrap_err(),
            if disconnect {
                IO_ERROR
            } else {
                CANCEL_CONFIRMED
            }
        );
        assert!(testing::reply(
            &route,
            &id,
            Answer {
                cancel: true,
                fields: vec![]
            }
        )
        .is_err());
    }
}

#[test]
fn provider_withdrawal_or_changed_tool_cancels_and_replay_is_invalid() {
    for event in [
        json!({"jsonrpc":"2.0","method":"$/cancel_request","params":{"requestId":"opaque"}}),
        json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"verified",
              "update":{"sessionUpdate":"tool_call_update","toolCallId":"tool","status":"completed"}}}),
    ] {
        let mut f = Fixture::new(WAIT);
        f.begin();
        f.send(request());
        let id = f.view().id;
        f.send(event);
        assert_eq!(f.read(), reply(&json!("opaque"), None));
        assert!(f.answer(&id, Some(1)).is_err());
        let mut replay = request();
        replay["params"]["toolCall"]["toolCallId"] = json!("new-tool");
        f.send(replay);
        assert_eq!(f.close().unwrap_err(), PROTOCOL_ERROR);
    }
}

#[test]
fn foreign_session_early_callback_duplicate_and_ambiguous_choices_never_grant() {
    for case in ["init", "foreign", "duplicate", "option", "always"] {
        let mut f = Fixture::new(WAIT);
        if case != "init" {
            f.begin();
        }
        let mut req = request();
        match case {
            "foreign" => req["params"]["sessionId"] = json!("different"),
            "duplicate" => {
                f.send(req.clone());
                f.view();
            }
            "option" => req["params"]["options"][0]["optionId"] = json!("b"),
            "always" => {
                req["params"]["options"] =
                    json!([{"optionId":"a","kind":"allow_always","name":"Always"}])
            }
            _ => {}
        }
        f.send(req);
        assert_eq!(f.read(), reply(&json!("opaque"), None));
        assert!(f.close().is_err());
    }
}

#[test]
fn missing_unsafe_or_sensitive_details_are_reject_only() {
    let options = request()["params"]["options"].take();
    for input in [
        json!({}),
        json!({"kind":"execute","title":"Read","rawInput":{"command":"ls"}}),
        json!({"kind":"read","title":"Read","rawInput":{"path":"main.rs","command":"ls"}}),
        json!({"kind":"read","title":"Read","rawInput":{"path":"../other"}}),
        json!({"kind":"read","title":"Read","rawInput":{"path":"main.rs","api_key":"secret_fixture"}}),
        json!({"kind":"read","title":"Read","rawInput":{"path":"main.rs"},"locations":[{"path":"/other"}]}),
    ] {
        let (p, ids) = prompt(&input, &options, "/fixture").unwrap();
        assert!(!p.detail.contains("secret_fixture"));
        assert_eq!(ids, ["d"]);
        assert!(!p.fields[0].options[0].grant);
    }
}
