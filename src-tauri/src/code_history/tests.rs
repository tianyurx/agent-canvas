use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
    path::PathBuf,
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("canvas-source-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir(&root).unwrap();
        fs::create_dir(root.join("project")).unwrap();
        Self(root)
    }

    fn store(&self) -> History {
        history_at(&self.0.join("app")).unwrap()
    }

    fn path(&self, name: &str) -> String {
        self.0.join("project").join(name).to_str().unwrap().into()
    }

    fn file(&self, name: &str, text: &str) -> String {
        let path = self.path(name);
        fs::create_dir_all(Path::new(&path).parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    fn snapshot(&self, path: &str) -> Snapshot {
        snapshot(&self.store(), path, None).unwrap().unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn before_editor_and_external_edits_survive_reopen_without_touching_the_index() {
    let f = Fixture::new();
    let index = f.file(".git/index", "unchanged staged data");
    let path = f.file("src/组件 [1].tsx", "// first\r\n");
    before_launch(&f.store(), &path).unwrap();
    let baseline = f.snapshot(&path);
    assert!(baseline.exists);
    assert_eq!(baseline.history.len(), 1);
    assert_eq!(baseline.history[0].kind, "baseline");
    let payload = serde_json::to_string(&baseline).unwrap();
    assert!(!payload.contains("first") && !payload.contains(&path));
    let first = &baseline.history[0].id;
    fs::write(&path, "// editor\r\n").unwrap();
    let edited = snapshot(&f.store(), &path, Some(&baseline.revision))
        .unwrap()
        .unwrap();
    assert_eq!(edited.history.len(), 2);
    assert_eq!(edited.history[0].kind, "external");
    assert!(snapshot(&f.store(), &path, Some(&edited.revision))
        .unwrap()
        .is_none());
    assert_eq!(f.snapshot(&path).history.len(), 2);
    let mut preview = Preview::default();
    assert!(preview
        .restore(&f.store(), &path, &edited.revision, first)
        .is_err());
    let diff = preview
        .compare(&f.store(), &path, &edited.revision, first)
        .unwrap();
    assert!(diff.contains("\n-// editor\r\n+// first\r\n"));
    assert!(!diff.contains(&path));
    let restored = preview
        .restore(&f.store(), &path, &edited.revision, first)
        .unwrap();
    assert_eq!(restored.history.len(), 3);
    assert_eq!(restored.history[0].kind, "restore");
    assert_eq!(fs::read_to_string(&path).unwrap(), "// first\r\n");
    assert_eq!(fs::read_to_string(&index).unwrap(), "unchanged staged data");
    assert!(snapshot(&f.store(), &path, Some(&restored.revision))
        .unwrap()
        .is_none());
    assert_eq!(f.snapshot(&path).history[1].id, edited.history[0].id);
}

#[test]
fn deleted_empty_html_is_recoverable_but_missing_is_never_a_restore_target() {
    let f = Fixture::new();
    let path = f.path("index.HTML");
    let store = f.store();
    assert!(snapshot(&store, &path, None).is_err());
    assert!(!f.0.join("app").exists());
    fs::write(&path, "").unwrap();
    let before = f.snapshot(&path);
    let first = &before.history[0].id;
    fs::remove_file(&path).unwrap();
    let missing = snapshot(&store, &path, Some(&before.revision))
        .unwrap()
        .unwrap();
    assert!(!missing.exists);
    assert_eq!(missing.history[0].kind, "missing");
    assert_eq!(missing.history.len(), 2);
    assert_eq!(f.snapshot(&path).history.len(), 2);
    assert!(before_launch(&store, &path).is_err());
    let mut preview = Preview::default();
    assert_eq!(
        preview
            .compare(&store, &path, &missing.revision, first)
            .unwrap(),
        "Create file\n"
    );
    let restored = preview
        .restore(&store, &path, &missing.revision, first)
        .unwrap();
    assert!(restored.exists);
    assert_eq!(restored.history[0].kind, "restore");
    assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o600);
    let absent = &missing.history[0].id;
    assert!(preview
        .compare(&store, &path, &restored.revision, absent)
        .is_err());
    assert!(preview
        .restore(&store, &path, &restored.revision, absent)
        .is_err());
    assert_eq!(fs::read(&path).unwrap(), b"");
}

#[test]
fn metadata_only_changes_preserve_read_comparisons_but_invalidate_write_consent() {
    let f = Fixture::new();
    let store = f.store();
    let path = f.file("labels.ts", "before\n");
    let baseline = f.snapshot(&path).history[0].id.clone();
    fs::write(&path, "after\n").unwrap();
    let current = f.snapshot(&path);
    let mut preview = Preview::default();
    preview
        .compare(&store, &path, &current.revision, &baseline)
        .unwrap();
    let old = fs::metadata(&path).unwrap();
    // Change the metadata timestamp without touching the bytes or mtime.
    // Even if permissions return to their original state, demand a fresh
    // restore preview. The read-only handoff view can keep the same diff.
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(review_diff(&store, &path, &current.revision, &baseline).is_err());
    fs::set_permissions(&path, old.permissions()).unwrap();
    assert!(snapshot(&store, &path, Some(&current.revision))
        .unwrap()
        .is_none());
    assert!(review_diff(&store, &path, &current.revision, &baseline)
        .unwrap()
        .contains("+after"));
    assert!(preview
        .restore(&store, &path, &current.revision, &baseline)
        .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "after\n");
}

#[test]
fn equal_mtime_cannot_hide_a_content_change_or_file_replacement() {
    let f = Fixture::new();
    let store = f.store();
    let path = f.file("labels.ts", "one\n");
    let initial = f.snapshot(&path);
    let modified = fs::metadata(&path).unwrap().modified().unwrap();
    let reset_time = |p: &str| {
        File::options()
            .write(true)
            .open(p)
            .unwrap()
            .set_modified(modified)
            .unwrap()
    };
    fs::write(&path, "two\n").unwrap();
    reset_time(&path);
    let edited = snapshot(&store, &path, Some(&initial.revision))
        .unwrap()
        .unwrap();
    let replacement = f.file("replacement.ts", "two\n");
    reset_time(&replacement);
    fs::rename(&replacement, &path).unwrap();
    assert!(review_diff(&store, &path, &edited.revision, &initial.history[0].id).is_err());
    assert!(snapshot(&store, &path, Some(&edited.revision))
        .unwrap()
        .is_some());
}

#[test]
fn stale_and_cross_file_reviews_cannot_overwrite_or_recreate() {
    let f = Fixture::new();
    let store = f.store();
    let path = f.file("script.sh", "first\n");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    let first = &f.snapshot(&path).history[0].id;
    let sibling = f.file("other.sh", "first\n");
    let other = &f.snapshot(&sibling).history[0].id;
    fs::write(&path, "second\n").unwrap();
    let second = f.snapshot(&path);
    let mut preview = Preview::default();
    for bad in [other.as_str(), "HEAD", "../escape"] {
        assert!(preview
            .compare(&store, &path, &second.revision, bad)
            .is_err());
    }
    preview
        .compare(&store, &path, &second.revision, first)
        .unwrap();
    fs::write(&path, "concurrent\n").unwrap();
    assert!(preview
        .restore(&store, &path, &second.revision, first)
        .is_err());
    assert!(preview
        .compare(&store, &path, &second.revision, first)
        .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "concurrent\n");
    let live = f.snapshot(&path);
    preview
        .compare(&store, &path, &live.revision, first)
        .unwrap();
    assert!(preview
        .restore(&store, &path, &live.revision, &second.history[0].id)
        .is_err());
    assert!(preview
        .restore(&store, &path, &live.revision, first)
        .is_err());
    preview
        .compare(&store, &path, &live.revision, first)
        .unwrap();
    preview
        .restore(&store, &path, &live.revision, first)
        .unwrap();
    assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o755);
    fs::remove_file(&path).unwrap();
    let absent = f.snapshot(&path);
    preview
        .compare(&store, &path, &absent.revision, first)
        .unwrap();
    fs::write(&path, "another editor\n").unwrap();
    assert!(preview
        .restore(&store, &path, &absent.revision, first)
        .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "another editor\n");
}

#[test]
fn missing_target_must_still_belong_to_the_original_real_folder() {
    let f = Fixture::new();
    let path = f.file("src/main.rs", "fn main() {}");
    let first = &f.snapshot(&path).history[0].id;
    fs::remove_file(&path).unwrap();
    let missing = f.snapshot(&path);
    let mut preview = Preview::default();
    let store = f.store();
    preview
        .compare(&store, &path, &missing.revision, first)
        .unwrap();
    fs::rename(f.path("src"), f.path("prior")).unwrap();
    assert!(snapshot(&store, &path, None).is_err());
    assert!(preview
        .restore(&store, &path, &missing.revision, first)
        .is_err());
    assert!(!Path::new(&f.path("src")).exists());
    symlink(f.path("prior"), f.path("src")).unwrap();
    assert!(snapshot(&store, &path, None).is_err());
    fs::remove_file(f.path("src")).unwrap();
    fs::create_dir(f.path("src")).unwrap();
    assert!(snapshot(&store, &path, None).is_err());
    assert!(preview
        .compare(&store, &path, &missing.revision, first)
        .is_err());
    assert!(!Path::new(&path).exists());
    fs::write(&path, "different checkout").unwrap();
    let fresh = f.snapshot(&path);
    assert_eq!(fresh.history.len(), 1);
    assert!(preview
        .compare(&store, &path, &fresh.revision, first)
        .is_err());
}

#[test]
fn excludes_private_dependency_linked_and_non_source_files_before_history_creation() {
    let f = Fixture::new();
    let store = f.store();
    for name in [
        ".context/a.html",
        ".env.ts",
        "config/credentials.ts",
        "secrets/main.py",
        "api_key.js",
        "TOKEN.js",
        "private-key.swift",
        "vendor/lib.py",
        "NODE_MODULES/dependency.js",
        "target/example.c",
        "bundle.min.js",
        "AGENTS.md",
        "profile.toml",
        "not code.png",
        "a#b.ts",
    ] {
        let address = f.file(name, "sample");
        assert!(snapshot(&store, &address, None).is_err(), "{name}");
        assert!(before_launch(&store, &address).is_err(), "{name}");
    }
    let path = f.file("src/script.py", "sample");
    symlink(f.path("src"), f.path("alias")).unwrap();
    symlink(&path, f.path("symlink.py")).unwrap();
    symlink(f.path("missing"), f.path("dangling.py")).unwrap();
    for bad in [
        f.path("alias/script.py"),
        f.path("symlink.py"),
        f.path("dangling.py"),
        f.path("src/../src/script.py"),
        f.path("src//script.py"),
        "https://example.test/app.js".into(),
        "relative.ts".into(),
    ] {
        assert!(snapshot(&store, &bad, None).is_err(), "{bad}");
    }
    fs::hard_link(&path, f.path("hard.py")).unwrap();
    assert!(snapshot(&store, &path, None).is_err());
    fs::remove_file(f.path("hard.py")).unwrap();
    for bytes in [vec![0xff], vec![0], vec![b'x'; 256 * 1024 + 1]] {
        fs::write(&path, bytes).unwrap();
        assert!(snapshot(&store, &path, None).is_err());
    }
    assert!(!f.0.join("app").exists());
}

#[test]
fn idle_poll_skips_git_and_invalid_storage_blocks_the_next_launch() {
    let f = Fixture::new();
    let path = f.file("main.js", "first");
    let saved = f.snapshot(&path);
    fs::write(f.0.join("app/CodeHistory.git/config"), "invalid").unwrap();
    let store = f.store();
    assert!(snapshot(&store, &path, Some(&saved.revision))
        .unwrap()
        .is_none());
    assert!(before_launch(&store, &path).is_err());
    fs::write(&path, "changed").unwrap();
    assert!(snapshot(&store, &path, Some(&saved.revision)).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "changed");
    symlink(f.0.join("app"), f.0.join("redirect")).unwrap();
    assert!(history_at(&f.0.join("redirect")).is_err());
}

#[test]
fn failed_git_publication_rolls_back_replacements_and_recreations() {
    let f = Fixture::new();
    let path = f.file("work.ts", "keep");
    let next = Document {
        text: "restore".into(),
        exists: true,
    };
    for existing in [true, false] {
        if !existing {
            fs::remove_file(&path).unwrap();
        }
        let source = Source::open(&path).unwrap();
        let result =
            text_io::publish_code(Path::new(&path), &source.parent, &source.doc, &next, || {
                assert_eq!(fs::read_to_string(&path).unwrap(), "restore");
                Err("Git unavailable".into())
            });
        assert_eq!(result.unwrap_err(), "Git unavailable");
        assert_eq!(text_io::read_code(Path::new(&path)).unwrap(), source.doc);
        assert_eq!(
            fs::read_dir(f.path("")).unwrap().count(),
            usize::from(existing)
        );
    }
}

#[test]
fn editor_writing_to_displaced_inode_during_restore_keeps_its_bytes() {
    use std::io::Write;
    let f = Fixture::new();
    let path = f.file("work.ts", "old");
    let source = Source::open(&path).unwrap();
    let mut editor = fs::OpenOptions::new().write(true).open(&path).unwrap();
    let next = Document {
        text: "restored".into(),
        exists: true,
    };
    let error = text_io::publish_code(Path::new(&path), &source.parent, &source.doc, &next, || {
        editor.write_all(b"other editor").unwrap();
        Ok(())
    })
    .unwrap_err();
    assert!(error.contains("backup"));
    assert_eq!(fs::read_to_string(&path).unwrap(), "restored");
    let backup = fs::read_dir(f.path(""))
        .unwrap()
        .flatten()
        .find(|e| e.file_name().to_string_lossy().starts_with(".canvas-"))
        .unwrap();
    assert_eq!(fs::read_to_string(backup.path()).unwrap(), "other editor");
}

#[test]
fn handoff_diff_uses_the_saved_file_first_and_cannot_authorize_restore() {
    let f = Fixture::new();
    let path = f.file("src/main.rs", "before\n");
    let other = f.file("other.rs", "private\n");
    let store = f.store();
    let old = f.snapshot(&path).history[0].id.clone();
    let unrelated = f.snapshot(&other).history[0].id.clone();
    let index = f.file(".git/index", "prior staged work");
    fs::write(&path, "after\n").unwrap();
    let edited = f.snapshot(&path);
    let diff = review_diff(&store, &path, &edited.revision, &old).unwrap();
    assert!(diff.contains("\n-before\n+after\n"));
    assert!(!diff.contains(&path));
    assert!(review_diff(&store, &path, &edited.revision, &unrelated).is_err());
    assert!(Preview::default()
        .restore(&store, &path, &edited.revision, &old)
        .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "after\n");
    assert_eq!(f.snapshot(&path).history.len(), 2);
    fs::remove_file(&path).unwrap();
    assert!(review_diff(&store, &path, &edited.revision, &old).is_err());
    let removed = f.snapshot(&path);
    assert!(review_diff(&store, &path, &removed.revision, &old)
        .unwrap()
        .contains("\n-before\n"));
    assert!(!Path::new(&path).exists());
    assert_eq!(fs::read_to_string(index).unwrap(), "prior staged work");
}
