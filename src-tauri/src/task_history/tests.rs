use super::*;
use serde_json::{json, Value};

const TASK: &str = "abcdef0123456789abcdef0123456789";
const OTHER: &str = "123456789abcdef0123456789abcdef0";

fn sample() -> Value {
    json!({
        "id": TASK, "name": "Publish demo", "goal": "首页\nTest on mobile",
        "refs": [{"repository":"github:abc-1","branch":"feature/demo"}],
        "outputs": [format!("artifact:{OTHER}")], "done": true
    })
}

fn document(value: Value) -> TaskDocument {
    serde_json::from_value(value).unwrap()
}

#[test]
fn typed_metadata_has_strict_bounds_and_only_opaque_links() {
    let (repo_key, _) = crate::forge::origin("https://gitlab.com/group/sub/relay").unwrap();
    let mut linked = sample();
    linked["refs"][0] =
        json!({"repository":repo_key,"branch":"dev","origin":"gitlab.com/group/sub/relay"});
    assert!(document(linked.clone()).validate().is_ok());
    linked["refs"][0]["origin"] = json!("gitlab.com/other/sub/relay");
    assert!(document(linked).validate().is_err());
    let mut item = document(sample());
    assert!(item.validate().is_ok());
    for id in [
        "",
        OTHER.to_uppercase().as_str(),
        "project:demo",
        "../../demo",
    ] {
        assert!(key(id).is_err());
    }
    for (field, value) in [
        ("name", json!(" ")),
        ("name", json!("x".repeat(81))),
        ("goal", json!("🧩".repeat(251))),
        ("goal", json!("a\0b")),
        ("outputs", json!(["https://site.invalid/page"])),
        ("outputs", json!(["artifact:/private/file.txt"])),
        (
            "outputs",
            json!([format!("artifact:{OTHER}"), format!("artifact:{OTHER}")]),
        ),
        (
            "refs",
            json!([{"repository":"project:/tmp/a","branch":"main"}]),
        ),
        (
            "refs",
            json!([{"repository":"github:demo","branch":"../../not-a-branch"}]),
        ),
        (
            "refs",
            json!([{"repository":"github:demo","branch":"https://example.invalid/x"}]),
        ),
        ("refs", json!([sample()["refs"][0], sample()["refs"][0]])),
    ] {
        let mut input = sample();
        input[field] = value;
        assert!(document(input).validate().is_err(), "{field}");
    }
    for field in ["address", "contents", "password"] {
        let mut input = sample();
        input[field] = json!("extra");
        assert!(serde_json::from_value::<TaskDocument>(input).is_err());
        let mut input = sample();
        input["refs"][0][field] = json!("extra");
        assert!(serde_json::from_value::<TaskDocument>(input).is_err());
    }
    item.goal = Some("🧩".repeat(250));
    assert!(item.validate().is_ok());
    item.outputs = (0..101).map(|n| format!("artifact:{n:032x}")).collect();
    assert!(item.validate().is_err());
    item.outputs.clear();
    item.refs = (0..201)
        .map(|n| Branch {
            repository: "project:demo".to_owned(),
            branch: format!("feature/{n}"),
            origin: None,
        })
        .collect();
    assert!(item.validate().is_err());
}

#[cfg(target_os = "macos")]
mod git {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::{fs, path::PathBuf};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("canvas-task-{}", uuid::Uuid::new_v4().simple()));
            fs::create_dir(&root).unwrap();
            Self(root.canonicalize().unwrap())
        }
        fn repo(&self) -> History {
            history_at(&self.0).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn edits_and_restores_survive_reopen_in_a_private_branch_per_task() {
        let dir = Fixture::new();
        let store = dir.repo();
        let file = key(TASK).unwrap();
        let empty = json!({"id": TASK, "name": "New project", "refs": []});
        let task = document(empty.clone());
        assert!(store.list(&file).unwrap().is_empty());
        assert!(!dir.0.join("TaskHistory.git").exists());
        let first = record(&store, &task).unwrap();
        assert_eq!(first.len(), 40);
        assert_eq!(record(&store, &task).unwrap(), first);
        let edit = record(&store, &document(sample())).unwrap();
        let mut other = document(sample());
        other.id = OTHER.into();
        let other_tip = record(&store, &other).unwrap();

        let reopened = dir.repo();
        assert!(revision(&reopened, TASK, &other_tip).is_err());
        assert!(revision(&reopened, TASK, "HEAD").is_err());
        assert_eq!(
            serde_json::to_value(revision(&reopened, TASK, &edit).unwrap()).unwrap(),
            sample()
        );
        let snapshot = revision(&reopened, TASK, &first).unwrap();
        assert_eq!(serde_json::to_value(&snapshot).unwrap(), empty);
        let restore = record(&reopened, &snapshot).unwrap();
        assert_ne!(restore, first);
        let revisions = reopened.list(&file).unwrap();
        assert_eq!(revisions.len(), 3);
        assert_eq!(revisions[0].id, restore);
        assert_eq!(revisions[1].id, edit);
        assert_eq!(revisions[2].id, first);
        assert_eq!(revisions[2].kind, "baseline");
        assert_eq!(revisions[1].kind, "edit");
        assert_eq!(reopened.list(&key(OTHER).unwrap()).unwrap().len(), 1);
        assert_eq!(
            fs::metadata(dir.0.join("TaskHistory.git"))
                .unwrap()
                .permissions()
                .mode()
                & 0o077,
            0
        );
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn first_save_creates_private_missing_parents_and_rejects_symlinked_app_data() {
        let dir = Fixture::new();
        let app = dir.0.join("Application Support").join("test.canvas");
        let store = history_at(&app).unwrap();
        let task = document(sample());
        assert!(store.list(&key(TASK).unwrap()).unwrap().is_empty());
        assert!(!app.exists());
        record(&store, &task).unwrap();
        assert_eq!(fs::metadata(&app).unwrap().permissions().mode() & 0o077, 0);
        let redirected = dir.0.join("alias");
        symlink(&app, &redirected).unwrap();
        assert!(history_at(&redirected).is_err());
        assert!(history_at(&redirected.join("missing")).is_err());
    }

    #[test]
    fn rejects_invalid_links_and_a_redirected_history_before_writing() {
        let dir = Fixture::new();
        let store = dir.repo();
        let mut task = document(sample());
        task.outputs.push("/private/output.txt".into());
        assert!(record(&store, &task).is_err());
        assert!(!dir.0.join("TaskHistory.git").exists());
        task.outputs.clear();
        let outside = dir.0.join("checkout");
        fs::create_dir(&outside).unwrap();
        symlink(&outside, dir.0.join("TaskHistory.git")).unwrap();
        assert!(record(&store, &task).is_err());
        assert_eq!(fs::read_dir(outside).unwrap().count(), 0);
    }

    #[test]
    fn history_read_checks_snapshot_identity_and_schema_again() {
        let dir = Fixture::new();
        let store = dir.repo();
        let file = key(TASK).unwrap();
        let mut input = sample();
        input["id"] = json!(OTHER);
        let foreign = store.record(&file, &input.to_string(), "baseline").unwrap();
        assert!(revision(&store, TASK, &foreign).is_err());
        input["id"] = json!(TASK);
        input["outputs"] = json!(["/private/file.txt"]);
        let corrupt = store.record(&file, &input.to_string(), "edit").unwrap();
        assert!(revision(&store, TASK, &corrupt).is_err());
    }

    #[test]
    fn archive_survives_reopen_and_pins_each_last_removed_version_newest_first() {
        let dir = Fixture::new();
        let store = dir.repo();
        assert!(archived(&store).unwrap().is_empty());
        assert!(!dir.0.join("TaskHistory.git").exists());
        let mut task = document(sample());
        let first = archive(&store, &task).unwrap();
        assert_eq!(archive(&store, &task).unwrap(), first);
        assert_eq!(store.list(&Directory::key()).unwrap().len(), 1);
        let mut other = document(sample());
        other.id = OTHER.into();
        let second = archive(&store, &other).unwrap();
        task.name = "Newer live task".into();
        record(&store, &task).unwrap();
        let reopened = dir.repo();
        let deleted = archived(&reopened).unwrap();
        assert_eq!(deleted.len(), 2);
        assert_eq!(deleted[0].id, OTHER);
        assert_eq!(serde_json::to_value(&deleted[1]).unwrap(), sample());
        let directory = Directory::read(&reopened).unwrap();
        let data = reopened
            .read(&Directory::key(), directory.tip.as_ref().unwrap())
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&data).unwrap(),
            json!([
                {"id": OTHER, "commit": second},
                {"id": TASK, "commit": first}
            ])
        );
        assert_ne!(archive(&reopened, &task).unwrap(), first);
        let latest = archived(&dir.repo()).unwrap();
        assert_eq!(latest.len(), 2);
        assert_eq!(latest[0].name, "Newer live task");
        assert_eq!(latest[1].id, OTHER);
        assert_eq!(
            serde_json::to_value(revision(&reopened, TASK, &first).unwrap()).unwrap(),
            sample()
        );
    }

    #[test]
    fn stale_full_or_failed_archive_never_replaces_the_previous_directory() {
        let dir = Fixture::new();
        let store = dir.repo();
        let stale = Directory::read(&store).unwrap();
        let commit = archive(&store, &document(sample())).unwrap();
        assert!(stale.save(&store).is_err());
        let mut bad = document(sample());
        bad.id = OTHER.into();
        bad.outputs = vec!["untrusted".into()];
        assert!(archive(&store, &bad).is_err());
        assert!(store.list(&key(OTHER).unwrap()).unwrap().is_empty());
        let mut full = Directory::read(&store).unwrap();
        full.items.extend((0..3000).map(|n| Archived {
            id: format!("{n:032x}"),
            commit: commit.clone(),
        }));
        assert!(full.save(&store).unwrap_err().contains("256 KiB"));
        assert_eq!(store.list(&Directory::key()).unwrap().len(), 1);
        let saved = archived(&dir.repo()).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].id, TASK);
    }

    #[test]
    fn cannot_disclose_a_foreign_revision_or_accept_a_corrupt_directory() {
        let dir = Fixture::new();
        let store = dir.repo();
        let commit = archive(&store, &document(sample())).unwrap();
        let other = document(json!({"id": OTHER, "name": "Other", "refs": []}));
        record(&store, &other).unwrap();
        let file = Directory::key();
        for invalid in [
            json!([{"id": OTHER, "commit": commit}]),
            json!([{"id": TASK, "commit": commit}, {"id": TASK, "commit": commit}]),
            json!([{"id": TASK, "commit": commit, "path": "unrelated"}]),
            json!([{"id": TASK, "commit": "HEAD"}]),
            json!([{"id": "../unrelated", "commit": commit}]),
        ] {
            store.record(&file, &invalid.to_string(), "edit").unwrap();
            assert!(archived(&store).is_err());
        }
        assert!(archive(&store, &other).is_err());
    }
}
