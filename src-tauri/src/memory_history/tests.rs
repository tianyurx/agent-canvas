use super::*;
use serde_json::{json, Value};

fn sample() -> Value {
    json!({
        "memory":"Keep a summary.\n检查",
        "skills":[{"id":"custom-one","name":"Review","instructions":"Check the latest result."}],
        "workStyle":{"priority":"cost","purpose":"Review code"}
    })
}

#[test]
fn accepts_only_a_bounded_notes_document() {
    let input = sample();
    let notes: Notes = serde_json::from_value(input.clone()).unwrap();
    let encoded = notes.encode().unwrap();
    assert_eq!(serde_json::from_str::<Value>(&encoded).unwrap(), input);
    for (field, value) in [
        ("memory", json!("a\0b")),
        ("memory", json!("🧩".repeat(1501))),
        ("skills", json!([input["skills"][0], input["skills"][0]])),
        (
            "skills",
            json!([{"id":"custom-../","name":"X","instructions":"Y"}]),
        ),
        (
            "skills",
            json!([{"id":"custom-a","name":"Compare  Models","instructions":"Y"}]),
        ),
        (
            "skills",
            json!([{"id":"custom-a","name":"X","instructions":"n".repeat(1501)}]),
        ),
        ("workStyle", json!({"priority":"local","purpose":"x"})),
        (
            "workStyle",
            json!({"priority":"cost","purpose":"x".repeat(361)}),
        ),
    ] {
        let mut data = sample();
        data[field] = value;
        let invalid: Notes = serde_json::from_value(data).unwrap();
        assert!(invalid.encode().is_err(), "{field}");
    }
    let mut input = sample();
    input["history"] = json!([]);
    assert!(serde_json::from_value::<Notes>(input).is_err());
}

#[cfg(target_os = "macos")]
mod local {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("canvas-memory-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
        fn archive(&self) -> Archive {
            archive_at(&self.0).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn change(expected: Option<&str>, before: Value, next: Value, source: Option<&str>) -> Change {
        serde_json::from_value(json!({
            "expected":expected, "legacy":[], "before":before, "next":next,
            "restore":source.is_some(), "source":source
        }))
        .unwrap()
    }

    #[test]
    fn commits_legacy_history_then_edits_deletion_and_restore_survive_reopening() {
        let fixture = Fixture::new();
        let archive = fixture.archive();
        assert!(archive.git.list(&key()).unwrap().is_empty());
        assert!(!archive.root.exists());
        let edited = json!({"memory":"Revised","skills":[]});
        let mut update = change(None, sample(), edited.clone(), None);
        for index in 0..10 {
            update.legacy.push(
                serde_json::from_value(json!({"memory":index.to_string(),"skills":[]})).unwrap(),
            );
        }
        let edit = archive.record(update).unwrap();
        assert_eq!(
            fs::metadata(&archive.root).unwrap().permissions().mode() & 0o077,
            0
        );
        let versions = archive.git.list(&key()).unwrap();
        assert_eq!(versions.len(), 12);
        assert_eq!(versions[0].kind, "edit");
        assert_eq!(
            archive.revision(&versions[11].id).unwrap().unwrap().memory,
            "0"
        );
        let original = &versions[1].id;
        let cleared = archive
            .record(change(Some(&edit), edited.clone(), Value::Null, None))
            .unwrap();
        assert!(archive.revision(&cleared).unwrap().is_none());
        let reopened = fixture.archive();
        assert_eq!(
            serde_json::to_value(reopened.revision(original).unwrap()).unwrap(),
            sample()
        );
        assert_eq!(
            serde_json::to_value(reopened.revision(&edit).unwrap()).unwrap(),
            edited
        );
        let restored = reopened
            .record(change(
                Some(&cleared),
                Value::Null,
                sample(),
                Some(original),
            ))
            .unwrap();
        assert_ne!(&restored, original);
        let history = reopened.git.list(&key()).unwrap();
        assert_eq!(history.len(), 14);
        assert_eq!(history[0].kind, "restore");
        assert_eq!(history[1].kind, "missing");
        assert_eq!(history[2].id, edit);
        assert_eq!(
            serde_json::to_value(reopened.revision(&restored).unwrap()).unwrap(),
            sample()
        );
    }

    #[test]
    fn stale_changes_and_forged_restores_fail_before_erasure() {
        let fixture = Fixture::new();
        let archive = fixture.archive();
        let id = archive
            .record(change(None, Value::Null, sample(), None))
            .unwrap();
        let different = json!({"memory":"Different","skills":[]});
        assert!(archive
            .record(change(None, sample(), Value::Null, None))
            .is_err());
        assert!(archive
            .record(change(Some(&id), sample(), different, Some(&id)))
            .is_err());
        assert!(archive.revision("HEAD").is_err());
        assert!(archive.erase(None).is_err());
        assert_eq!(archive.git.list(&key()).unwrap().len(), 1);
        fs::write(fixture.0.join("other"), "Keep").unwrap();
        archive.erase(Some(&id)).unwrap();
        assert!(!archive.root.exists());
        assert_eq!(fs::read_to_string(fixture.0.join("other")).unwrap(), "Keep");
        assert!(archive.revision(&id).is_err());
    }

    #[test]
    fn rejects_invalid_revisions_and_symlinks_without_touching_the_target() {
        let fixture = Fixture::new();
        let archive = fixture.archive();
        let path = fixture.0.join("other");
        fs::create_dir(&path).unwrap();
        symlink(&path, &archive.root).unwrap();
        assert!(archive
            .record(change(None, Value::Null, sample(), None))
            .is_err());
        assert!(archive.erase(None).is_err());
        assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
        fs::remove_file(&archive.root).unwrap();
        let id = archive
            .git
            .record(&key(), r#"{"memory":"invalid","skills":null}"#, "edit")
            .unwrap();
        assert!(archive.revision(&id).is_err());
        fs::write(archive.root.join("config"), "[include]\npath=/dev/null").unwrap();
        assert!(archive.erase(Some(&id)).is_err());
        assert!(archive.root.exists());
    }

    #[test]
    fn private_directory_lock_and_expected_tip_serialize_concurrent_first_saves() {
        let fixture = Fixture::new();
        let directory = fixture.0.join("App Support").join("Canvas");
        let write = || {
            locked(&directory, |repository| {
                repository.record(change(None, Value::Null, sample(), None))
            })
        };
        std::thread::scope(|scope| {
            let a = scope.spawn(write);
            let b = scope.spawn(write);
            let results = [a.join().unwrap(), b.join().unwrap()];
            assert_eq!(
                results.iter().filter(|result| result.is_ok()).count(),
                1,
                "{results:?}"
            );
        });
        assert_eq!(
            locked(&directory, |repo| repo.git.list(&key()))
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            fs::metadata(&directory).unwrap().permissions().mode() & 0o077,
            0
        );
        let redirected = fixture.0.join("redirected");
        symlink(&directory, &redirected).unwrap();
        assert!(locked(&redirected, |_| Ok(())).is_err());
    }
}
