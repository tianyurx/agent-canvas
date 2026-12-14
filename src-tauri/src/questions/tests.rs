use super::*;

fn route() -> Route {
    Route::new(
        "same-node",
        "claude",
        Arc::new(AtomicBool::new(false)),
        Instant::now() + Duration::from_secs(30),
    )
}
fn sample() -> Prompt {
    Prompt {
        title: "Select a format".into(),
        detail: String::new(),
        permission: false,
        fields: vec![Field {
            question: "Which?".into(),
            multi: true,
            free: true,
            options: ["First", "Second"]
                .into_iter()
                .map(|label| Choice {
                    label: label.into(),
                    description: String::new(),
                    grant: false,
                })
                .collect(),
        }],
    }
}
fn reply(picks: &[usize], text: &str) -> Answer {
    Answer {
        cancel: false,
        fields: vec![Response {
            picks: picks.to_vec(),
            text: text.into(),
        }],
    }
}

#[test]
fn answers_belong_to_one_live_route_and_require_a_transport_receipt() {
    let a = route();
    let b = route();
    let pending = a.open(sample()).unwrap();
    let other = b.open(sample()).unwrap();
    assert!(claim(Some(b.key), &pending.id, reply(&[0], "")).is_err());
    let ack = claim(None, &pending.id, reply(&[0, 1], "")).unwrap();
    assert!(claim(None, &pending.id, reply(&[1], "")).is_err());
    assert!(testing::list(&a).is_empty());
    assert!(other.try_answer().unwrap().is_none());
    let submission = pending.try_answer().unwrap().unwrap();
    assert_eq!(submission.answer.fields[0].picks, [0, 1]);
    assert!(pending.try_answer().unwrap().is_none());
    assert_eq!(ack.try_recv(), Err(mpsc::TryRecvError::Empty));
    submission.submitted();
    assert!(ack.try_recv().is_ok());
    let unconfirmed = claim(None, &other.id, reply(&[], "中文回答")).unwrap();
    drop(other);
    assert_eq!(
        unconfirmed.try_recv(),
        Err(mpsc::TryRecvError::Disconnected)
    );
}

#[test]
fn malformed_submissions_do_not_consume_the_prompt() {
    let route = route();
    let pending = route.open(sample()).unwrap();
    for invalid in [
        reply(&[1, 0], ""),
        reply(&[0, 0], ""),
        reply(&[2], ""),
        reply(&[0], "also"),
        reply(&[], "  "),
        reply(&[], "\u{202e}"),
        reply(&[], &"🌱".repeat(501)),
        Answer {
            cancel: true,
            ..reply(&[0], "")
        },
        Answer {
            cancel: false,
            fields: vec![],
        },
    ] {
        assert!(claim(None, &pending.id, invalid).is_err());
    }
    assert!(claim(None, &pending.id, reply(&[1], "")).is_ok());
    let mut prompt = sample();
    prompt.permission = true;
    assert!(route.open(prompt.clone()).is_err());
    prompt.fields[0].multi = false;
    prompt.fields[0].free = false;
    let permission = route.open(prompt).unwrap();
    assert!(claim(None, &permission.id, reply(&[], "allow")).is_err());
    assert!(claim(None, &permission.id, reply(&[0, 1], "")).is_err());
}

#[test]
fn a_stopped_expired_or_retired_route_never_reopens() {
    for stopped in [false, true] {
        let a = route();
        let reader = a.clone();
        let pending = reader.open(sample()).unwrap();
        if stopped {
            a.stop.store(true, Ordering::Release)
        } else {
            a.invalidate()
        }
        assert!(reader.open(sample()).is_err());
        assert!(pending.try_answer().is_err());
        assert!(claim(None, &pending.id, reply(&[1], "")).is_err());
        assert!(testing::list(&a).is_empty());
    }
    let mut expired = route();
    expired.deadline = Instant::now();
    assert!(expired.open(sample()).is_err());
}

#[test]
fn simultaneous_replies_can_only_claim_once() {
    let route = route();
    let pending = route.open(sample()).unwrap();
    let count = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..8)
            .map(|_| scope.spawn(|| claim(None, &pending.id, reply(&[1], "")).is_ok()))
            .collect();
        threads
            .into_iter()
            .map(|worker| worker.join().unwrap() as usize)
            .sum::<usize>()
    });
    assert_eq!(count, 1);
}
