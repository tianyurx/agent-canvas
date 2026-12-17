use super::*;

struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("canvas-workflow-{}", uuid::Uuid::new_v4())))
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn cases() -> serde_json::Value {
    serde_json::from_str(include_str!("../../tests/fixtures/workflows.json")).unwrap()
}
fn sample() -> Workflow {
    serde_json::from_value(cases()["base"].clone()).unwrap()
}
// The editor checks the same file, so both sides accept and block the same drafts.
#[test]
fn shared_format_cases() {
    let all = cases();
    for case in all["cases"].as_array().unwrap() {
        let mut doc = all["base"].clone();
        for (path, value) in case["set"].as_object().unwrap() {
            // Optional fields are absent from the base document.
            if path == "/rules" {
                doc["rules"] = value.clone();
                continue;
            }
            if path == "/roles/0/setup" {
                doc["roles"][0]["setup"] = value.clone();
                continue;
            }
            *doc.pointer_mut(path).unwrap_or_else(|| panic!("{path}")) = value.clone();
        }
        let parsed = serde_json::from_value::<Workflow>(doc).map_err(|e| e.to_string());
        let result = parsed.and_then(|w| w.validate().map(|_| w));
        assert_eq!(
            result.is_ok(),
            case["valid"].as_bool().unwrap(),
            "{} {:?}",
            case["name"],
            result.err()
        );
        if let Ok(w) = result {
            let codes: Vec<_> = w.issues().iter().map(|i| i.code).collect();
            assert_eq!(serde_json::json!(codes), case["issues"], "{}", case["name"]);
        }
    }
}
#[test]
fn revisions_never_overwrite() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    let mut w = sample();
    assert!(store.read("research", None).is_err());
    assert_eq!(
        store
            .save("research", 0, "chat", "", &w)
            .unwrap()
            .0
            .revision,
        1
    );
    // A retry after a lost reply is harmless.
    let (again, created) = store.save("research", 0, "chat", "", &w).unwrap();
    assert_eq!((again.revision, created), (1, false));
    w.title = "Edited in Canvas".into();
    store.save("research", 1, "canvas", "", &w).unwrap();
    w.title = "Edited in chat".into();
    assert!(store
        .save("research", 1, "chat", "", &w)
        .unwrap_err()
        .contains("changed after"));
    assert!(store
        .save("research", 0, "chat", "", &w)
        .unwrap_err()
        .contains("already exists"));
    assert_eq!(
        store.read("research", None).unwrap().workflow.title,
        "Edited in Canvas"
    );
    assert_eq!(store.history("research").unwrap().len(), 2);
    let results: Vec<_> = std::thread::scope(|s| {
        (0..8)
            .map(|i| {
                let (store, mut w) = (&store, w.clone());
                s.spawn(move || {
                    w.title = format!("Writer {i}");
                    store.save("research", 2, "chat", "", &w).is_ok()
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|h| h.join().unwrap())
            .collect()
    });
    assert_eq!(results.iter().filter(|ok| **ok).count(), 1);
    store.remove("research").unwrap();
    assert!(store.list().0.is_empty());
}
#[test]
fn paths_links_and_damage_are_contained() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    for id in ["", "../x", "a/b", ".removed", "A", "-a"] {
        assert!(store.save(id, 0, "chat", "", &sample()).is_err(), "{id}");
        assert!(store.read(id, None).is_err(), "{id}");
    }
    store.save("good", 0, "chat", "", &sample()).unwrap();
    store.save("bad", 0, "chat", "", &sample()).unwrap();
    fs::write(dir.0.join("Workflows/bad/r1.json"), "{").unwrap();
    let (rows, damaged) = store.list();
    assert_eq!((rows.len(), damaged), (1, vec!["bad".to_string()]));
    #[cfg(unix)]
    {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let outside = dir.0.join("outside");
        fs::create_dir(&outside).unwrap();
        symlink(&outside, dir.0.join("Workflows/linked")).unwrap();
        assert!(store.save("linked", 0, "chat", "", &sample()).is_err());
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
        let mode = fs::metadata(dir.0.join("Workflows/good/r1.json"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}
fn request(id: &str, text: &str) -> Run {
    Run {
        id: id.into(),
        workflow: "research".into(),
        revision: 1,
        requested_at: 5,
        updated_at: 5,
        by: "chat".into(),
        state: "requested".into(),
        inputs: [("evidence".to_string(), text.to_string())].into(),
        derived: Default::default(),
        share: false,
        receipt: String::new(),
        executor: String::new(),
        host: String::new(),
        task: String::new(),
        note: String::new(),
        roles: vec![],
    }
}
#[test]
fn runs_are_requested_once_and_keep_their_inputs() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    store.save("research", 0, "chat", "", &sample()).unwrap();
    assert!(store
        .request(request("one", ""))
        .unwrap_err()
        .contains("required input"));
    assert!(store
        .request(request("one", &"x".repeat(INPUT_TEXT + 1)))
        .is_err());
    let mut unknown = request("one", "A");
    unknown.inputs.insert("other".into(), "x".into());
    assert!(store.request(unknown).is_err());
    let (run, created) = store.request(request("one", "Abstract A")).unwrap();
    assert!(created);
    assert!(!store.request(request("one", "Abstract A")).unwrap().1);
    assert!(store.request(request("one", "Abstract B")).is_err());
    let mut next = run.clone();
    next.state = "running".into();
    next.roles = vec![RunRole {
        id: "reader".into(),
        title: "Reader".into(),
        state: "running".into(),
        ..Default::default()
    }];
    store.progress(next.clone()).unwrap();
    next.inputs.clear();
    assert!(store.progress(next.clone()).is_err());
    next.inputs = run.inputs.clone();
    next.state = "stopped".into();
    store.progress(next.clone()).unwrap();
    next.state = "running".into();
    assert!(store.progress(next).is_err());
    assert_eq!(store.runs("research").unwrap().len(), 1);
}
#[test]
fn sharing_is_limited_to_the_round_a_chat_asked_for() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    store.save("research", 0, "chat", "", &sample()).unwrap();
    let mut asked = request("one", "A");
    asked.share = true;
    asked.receipt = "hash".into();
    let (mut run, _) = store.request(asked).unwrap();
    assert!(!run.share);
    run.share = true;
    run.receipt = "other".into();
    let saved = store.progress(run).unwrap();
    assert!(saved.share);
    assert_eq!(saved.receipt, "hash");
    for by in ["canvas", "schedule"] {
        let mut round = request(by, "A");
        round.by = by.into();
        round.receipt = "hash".into();
        let (mut round, _) = store.request(round).unwrap();
        round.share = true;
        assert!(!store.progress(round).unwrap().share);
    }
    // A request from before receipts existed has nobody to return results to.
    let (mut old, _) = store.request(request("old", "A")).unwrap();
    old.share = true;
    assert!(!store.progress(old).unwrap().share);
}
#[test]
fn calculated_values_are_kept_apart_from_the_request() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    store.save("research", 0, "chat", "", &sample()).unwrap();
    let (mut run, _) = store.request(request("one", "A")).unwrap();
    run.derived.insert("other".into(), "x".into());
    assert!(store.progress(run.clone()).is_err());
    run.derived = [("evidence".to_string(), "B".to_string())].into();
    run.state = "waiting".into();
    let saved = store.progress(run.clone()).unwrap();
    assert_eq!(saved.inputs["evidence"], "A");
    assert_eq!(saved.derived["evidence"], "B");
    run.derived.clear();
    assert!(store.progress(run).is_err());
}
#[test]
fn history_keeps_the_latest_and_all_unfinished_runs() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    store.save("research", 0, "chat", "", &sample()).unwrap();
    store.request(request("pending", "A")).unwrap();
    for i in 0..1001 {
        let mut row = request(&format!("run-{i}"), "A");
        row.requested_at = i + 10;
        let (mut row, _) = store.request(row).unwrap();
        row.state = "stopped".into();
        store.progress(row).unwrap();
    }
    let rows = store.runs("research").unwrap();
    assert_eq!(rows.len(), 1001);
    assert_eq!(rows[0].id, "run-1000");
    assert_eq!(rows[1000].id, "pending");
}
#[test]
fn focus_is_delivered_once() {
    let dir = Dir::new();
    let store = Store::new(&dir.0);
    assert!(store.focus("research").is_err());
    store.save("research", 0, "chat", "", &sample()).unwrap();
    let before = store.stamp();
    store.focus("research").unwrap();
    assert_ne!(before, store.stamp());
    assert_eq!(store.take_focus().as_deref(), Some("research"));
    assert_eq!(store.take_focus(), None);
}

#[test]
fn clients_have_separate_folders() {
    let dir = Dir::new();
    let (a, b) = (
        add_client(&dir.0, "Shop A").unwrap(),
        add_client(&dir.0, "客户乙").unwrap(),
    );
    assert!(add_client(&dir.0, " shop a ").is_err());
    assert!(add_client(&dir.0, "  ").is_err());
    assert_eq!(clients(&dir.0).len(), 2);
    let (own, first, second) = (
        Store::open(&dir.0, "").unwrap(),
        Store::open(&dir.0, &a.id).unwrap(),
        Store::open(&dir.0, &b.id).unwrap(),
    );
    first.save("research", 0, "chat", "", &sample()).unwrap();
    assert!(first.read("research", None).is_ok());
    assert!(second.read("research", None).is_err() && own.read("research", None).is_err());
    assert!(second.ids().is_empty() && own.ids().is_empty());
    let key = |s: &Store| {
        s.private(".web-key", || uuid::Uuid::new_v4().to_string())
            .unwrap()
    };
    assert!(key(&first) != key(&second) && key(&first) != key(&own));
    for id in ["..", "../Workflows", "c-missing", "C", "/"] {
        assert!(Store::open(&dir.0, id).is_err(), "{id}");
    }
    // A link to another client's folder is not a client.
    #[cfg(unix)]
    {
        let link = dir.0.join(CLIENTS).join("c-link");
        std::os::unix::fs::symlink(dir.0.join(CLIENTS).join(&a.id), link).unwrap();
        assert!(Store::open(&dir.0, "c-link").is_err());
        assert_eq!(clients(&dir.0).len(), 2);
    }
    // Neither is a copied folder that still names the first client.
    let copy = dir.0.join(CLIENTS).join("c-copy");
    fs::create_dir(&copy).unwrap();
    fs::copy(
        dir.0.join(CLIENTS).join(&a.id).join("client.json"),
        copy.join("client.json"),
    )
    .unwrap();
    assert!(Store::open(&dir.0, "c-copy").is_err());
}
