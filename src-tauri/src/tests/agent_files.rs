use super::{Fixture, CID, SID, SPACE};
use crate::{
    agent_files::{Change, Entry},
    text_io::{self, Document},
};
use std::{fs, os::unix::fs::symlink, path::PathBuf};

fn workspace() -> (Fixture, PathBuf, String) {
    let mut f = Fixture::new();
    let root = f.base.canonicalize().unwrap().join("Work example");
    fs::create_dir_all(root.join(".git")).unwrap();
    f.writer
        .execute(
            "UPDATE workspaces SET workspace_path=?1",
            [root.to_str().unwrap()],
        )
        .unwrap();
    f.e.scan(false, false);
    (f, root, format!("agent:s:{CID}"))
}
fn key(entries: &[Entry], path: &std::path::Path) -> String {
    entries
        .iter()
        .find(|e| serde_json::to_value(e).unwrap()["path"] == path.to_str().unwrap())
        .unwrap()
        .key
        .clone()
}
fn edit(owner: &str, key: &str, revision: &str, text: &str) -> Change {
    Change {
        owner: owner.into(),
        key: key.into(),
        revision: revision.into(),
        text: text.into(),
        commit: None,
    }
}

#[test]
fn private_baseline_external_edit_and_restore_preserve_project_index() {
    let (f, root, owner) = workspace();
    let path = root.join("AGENTS.md");
    let index = root.join(".git/index");
    fs::write(&index, "untouched index").unwrap();
    fs::write(&path, "one\r\n").unwrap();
    let key = key(&f.e.agent_files(&owner).unwrap(), &path);
    let state = f.e.agent_file_read(&owner, &key).unwrap();
    assert_eq!(state.history.len(), 1);
    assert_eq!(state.history[0].kind, "baseline");
    let mut req = edit(&owner, &key, &state.revision, "two\n");
    let diff = f.e.review_file(&req).unwrap().diff().unwrap();
    assert!(diff.contains("-one") && diff.contains("+two"));
    assert_eq!(fs::read_to_string(&path).unwrap(), "one\r\n");
    let second = f.e.agent_file_save(&req).unwrap();
    assert_eq!(second.text, "two\r\n");
    assert_eq!(second.history.len(), 2);
    assert_eq!(second.history[1].kind, "baseline");
    req.revision = second.revision;
    req.commit = Some(second.history[1].id.clone());
    fs::write(&path, "different agent\n").unwrap();
    assert!(f.e.agent_file_save(&req).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "different agent\n");
    req.revision = f.e.agent_file_read(&owner, &key).unwrap().revision;
    assert!(f
        .e
        .review_file(&req)
        .unwrap()
        .diff()
        .unwrap()
        .contains("-different agent"));
    let restored = f.e.agent_file_save(&req).unwrap();
    assert_eq!(restored.history[0].kind, "restore");
    assert_eq!(restored.history[1].kind, "external");
    assert_eq!(restored.history.len(), 4);
    assert_eq!(fs::read_to_string(&path).unwrap(), "one\r\n");
    assert_eq!(fs::read_to_string(index).unwrap(), "untouched index");
    assert!(!root.join(".git/refs").exists());
    let same =
        f.e.agent_file_read(&format!("space:{SPACE}"), &key)
            .unwrap();
    assert_eq!(same.history[0].id, restored.history[0].id);
}

#[test]
fn new_skill_preview_create_remove_reopen_and_recover() {
    let (f, root, owner) = workspace();
    let path = root.join(".agents/skills/release-notes/SKILL.md");
    for bad in [
        "",
        "../escape",
        "a--b",
        "/tmp",
        "Other",
        "-bad",
        "skill:dir",
    ] {
        assert!(f.e.agent_skill(&owner, "Codex", bad).is_err());
    }
    let entry = f.e.agent_skill(&owner, "Codex", "release-notes").unwrap();
    let state = f.e.agent_file_read(&owner, &entry.key).unwrap();
    assert!(!state.exists);
    let mut req = edit(
        &owner,
        &entry.key,
        &state.revision,
        "---\nname: release-notes\n---\nTest\n",
    );
    assert!(f
        .e
        .review_file(&req)
        .unwrap()
        .diff()
        .unwrap()
        .contains("Create file"));
    assert!(!path.exists());
    let saved = f.e.agent_file_save(&req).unwrap();
    assert_eq!(saved.history[1].kind, "missing");
    req.revision = saved.revision;
    req.commit = Some(saved.history[1].id.clone());
    assert!(f
        .e
        .review_file(&req)
        .unwrap()
        .diff()
        .unwrap()
        .contains("Remove file"));
    let gone = f.e.agent_file_save(&req).unwrap();
    assert!(!gone.exists && !path.exists());
    assert_eq!(key(&f.e.agent_files(&owner).unwrap(), &path), entry.key);
    req.revision = gone.revision;
    req.commit = Some(saved.history[0].id.clone());
    assert!(f.e.agent_file_save(&req).unwrap().exists);
    assert_eq!(fs::read_to_string(&path).unwrap(), req.text);
}

#[test]
fn child_and_workspace_share_verified_primary_checkout_memory() {
    let (mut f, root, owner) = workspace();
    let base = f.base.canonicalize().unwrap();
    let primary = base.join("primary");
    let link = primary.join(".git/worktrees/checkout");
    fs::create_dir_all(&link).unwrap();
    fs::remove_dir(root.join(".git")).unwrap();
    fs::write(root.join(".git"), format!("gitdir: {}\n", link.display())).unwrap();
    fs::write(link.join("gitdir"), root.join(".git").to_str().unwrap()).unwrap();
    fs::write(link.join("commondir"), "../..").unwrap();
    let slug: String = primary
        .to_str()
        .unwrap()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let dir = base.join(".claude/projects").join(slug);
    fs::create_dir_all(dir.join("memory")).unwrap();
    let memory = dir.join("memory/MEMORY.md");
    fs::write(&memory, "test note\n").unwrap();
    fs::write(dir.join(format!("{SID}.jsonl")), "{}\n").unwrap();
    let subs = dir.join(SID).join("subagents");
    fs::create_dir_all(&subs).unwrap();
    fs::write(subs.join("agent-example.jsonl"), "{}\n").unwrap();
    f.e.scan(false, false);
    let child = format!("{owner}:example");
    let id = key(&f.e.agent_files(&child).unwrap(), &memory);
    let state = f.e.agent_file_read(&child, &id).unwrap();
    assert_eq!(state.text, "test note\n");
    fs::remove_file(&memory).unwrap();
    let lost = f.e.agent_file_read(&child, &id).unwrap();
    let mut rescue = edit(&child, &id, &lost.revision, "ignored");
    rescue.commit = Some(state.history[0].id.clone());
    f.e.agent_file_save(&rescue).unwrap();
    assert_eq!(fs::read_to_string(&memory).unwrap(), "test note\n");
    assert_eq!(key(&f.e.agent_files(&owner).unwrap(), &memory), id);
    fs::write(link.join("gitdir"), "bad").unwrap();
    assert!(f.e.agent_file_read(&child, &id).is_err());
    f.writer
        .execute("UPDATE sessions SET closed_at='now'", [])
        .unwrap();
    assert!(f.e.agent_files(&child).is_err());
}

#[test]
fn reject_unlisted_links_unsafe_bytes_and_replaced_workspaces() {
    let (f, root, owner) = workspace();
    let file = root.join("AGENTS.md");
    let other = root.join("secret.txt");
    fs::write(&other, "not for editing").unwrap();
    let id = key(&f.e.agent_files(&owner).unwrap(), &file);
    let first = f.e.agent_file_read(&owner, &id).unwrap();
    let req = edit(&owner, &id, &first.revision, "should not be written");
    assert!(f
        .e
        .agent_file_read(&owner, other.to_str().unwrap())
        .is_err());
    assert!(f.e.agent_files("space:unknown").is_err());
    symlink(&other, &file).unwrap();
    assert!(f.e.agent_file_save(&req).is_err());
    fs::remove_file(&file).unwrap();
    fs::hard_link(&other, &file).unwrap();
    assert!(f.e.agent_file_read(&owner, &id).is_err());
    fs::remove_file(&file).unwrap();
    symlink(&root, root.join(".agents")).unwrap();
    assert!(f.e.agent_skill(&owner, "Codex", "demo").is_err());
    assert_eq!(fs::read_to_string(other).unwrap(), "not for editing");
    for text in ["\0".into(), "a".repeat(256 * 1024 + 1)] {
        assert!(f
            .e
            .review_file(&edit(&owner, &id, &first.revision, &text))
            .is_err());
    }
    f.writer
        .execute("UPDATE workspaces SET state='archived'", [])
        .unwrap();
    assert!(f.e.agent_file_save(&req).is_err());
    assert!(!file.exists());
}

#[test]
fn failed_history_finalization_reverts_atomic_creation_update_and_removal() {
    let (_f, root, _owner) = workspace();
    let file = root.join("CLAUDE.md");
    let missing = Document {
        text: String::new(),
        exists: false,
    };
    let first = Document {
        text: "first".into(),
        exists: true,
    };
    let second = Document {
        text: "second".into(),
        exists: true,
    };
    assert!(text_io::publish(&file, &missing, &first, || Err("failed".into())).is_err());
    assert!(!file.exists());
    fs::write(&file, &first.text).unwrap();
    for after in [&second, &missing] {
        assert!(text_io::publish(&file, &first, after, || Err("failed".into())).is_err());
        assert_eq!(text_io::read(&file).unwrap(), first);
    }
}

#[test]
fn provider_profiles_are_scoped_and_restore_their_own_history() {
    let (f, root, owner) = workspace();
    let mut previous = None;
    for (provider, relative, contents) in [
        (
            "Claude",
            ".claude/agents/quick-builder.md",
            "---\nname: quick-builder\neffort: low\n---\n",
        ),
        (
            "Codex",
            ".codex/agents/quick-builder.toml",
            "name = \"quick_builder\"\nmodel_reasoning_effort = \"medium\"\n",
        ),
    ] {
        let profile =
            f.e.agent_profile(&owner, provider, "quick-builder")
                .unwrap();
        let file = root.join(relative);
        let empty = f.e.agent_file_read(&owner, &profile.key).unwrap();
        let mut req = edit(&owner, &profile.key, &empty.revision, contents);
        assert!(!file.exists());
        let state = f.e.agent_file_save(&req).unwrap();
        assert_eq!(key(&f.e.agent_files(&owner).unwrap(), &file), profile.key);
        assert_eq!(fs::read_to_string(&file).unwrap(), contents);
        assert!(f
            .e
            .agent_profile(&owner, provider, "quick-builder")
            .is_err());
        if let Some(other) = previous {
            req.revision = state.revision;
            req.commit = Some(other);
            assert!(f.e.agent_file_save(&req).is_err());
        }
        previous = Some(state.history[0].id.clone());
    }
    assert!(f
        .e
        .agent_file_read(&owner, "profile:Codex:../config")
        .is_err());
    assert!(!root.join(".codex/config.toml").exists());
}

#[test]
fn deleted_profiles_skills_rules_and_personal_files_reappear_with_verified_history() {
    let (mut f, root, owner) = workspace();
    let home = f.base.canonicalize().unwrap();
    let paths = [
        root.join(".agents/skills/ship/SKILL.md"),
        root.join(".claude/rules/check.md"),
        root.join(".codex/agents/verifier.toml"),
        root.join("AGENTS.override.md"),
        home.join(".claude/skills/only-me/SKILL.md"),
    ];
    for path in &paths {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "original\n").unwrap();
    }
    let files = f.e.agent_files(&owner).unwrap();
    let keys: Vec<_> = paths.iter().map(|p| key(&files, p)).collect();
    for key in &keys {
        let first = f.e.agent_file_read(&owner, key).unwrap();
        assert_eq!(first.history.len(), 1);
    }
    for path in &paths {
        fs::remove_file(path).unwrap()
    }
    fs::remove_dir(root.join(".agents/skills/ship")).unwrap();
    fs::remove_dir(home.join(".claude/skills/only-me")).unwrap();
    f.e.scan(false, false);
    let files = f.e.agent_files(&owner).unwrap();
    for (path, id) in paths.iter().zip(&keys) {
        let item = files.iter().find(|f| f.key == *id).unwrap();
        assert_eq!(serde_json::to_value(item).unwrap()["recoverable"], true);
        let missing = f.e.agent_file_read(&owner, id).unwrap();
        assert!(!missing.exists);
        assert_eq!(missing.history[0].kind, "missing");
        let mut req = edit(&owner, id, &missing.revision, "ignored");
        req.commit = Some(missing.history[1].id.clone());
        assert!(f
            .e
            .review_file(&req)
            .unwrap()
            .diff()
            .unwrap()
            .contains("Create file"));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "another writer").unwrap();
        assert!(f.e.agent_file_save(&req).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "another writer");
        fs::remove_file(path).unwrap();
        let restored = f.e.agent_file_save(&req).unwrap();
        assert_eq!(restored.history[0].kind, "restore");
        assert_eq!(fs::read_to_string(path).unwrap(), "original\n");
    }
}

#[test]
fn recovery_does_not_follow_replaced_skill_folder_or_old_workspace() {
    let (f, root, owner) = workspace();
    let folder = root.join(".agents/skills/ship");
    let path = folder.join("SKILL.md");
    fs::create_dir_all(&folder).unwrap();
    fs::write(&path, "saved").unwrap();
    let id = key(&f.e.agent_files(&owner).unwrap(), &path);
    let saved = f.e.agent_file_read(&owner, &id).unwrap();
    fs::remove_file(&path).unwrap();
    fs::remove_dir(&folder).unwrap();
    let missing = f.e.agent_file_read(&owner, &id).unwrap();
    let mut req = edit(&owner, &id, &missing.revision, "ignored");
    req.commit = Some(saved.history[0].id.clone());
    let other = root.join("other");
    fs::create_dir_all(&other).unwrap();
    symlink(&other, &folder).unwrap();
    assert!(f.e.agent_file_save(&req).is_err());
    assert!(!other.join("SKILL.md").exists());
    f.writer
        .execute(
            "UPDATE workspaces SET workspace_path=?1",
            [other.to_str().unwrap()],
        )
        .unwrap();
    assert!(!f
        .e
        .agent_files(&owner)
        .unwrap()
        .iter()
        .any(|item| item.key == id));
    assert!(f.e.agent_file_save(&req).is_err());
}

fn legacy_store(f: &Fixture) -> crate::file_history::History {
    crate::file_history::History::new(
        f.base
            .canonicalize()
            .unwrap()
            .join("Library/Application Support/dev.tianyurx.agentcanvas/FileHistory.git"),
    )
}
fn old_id(path: &std::path::Path) -> String {
    crate::agent_files::digest(path.as_os_str().as_encoded_bytes())
}
fn another_space(f: &mut Fixture) -> String {
    let id = "dddddddd-dddd-4ddd-addd-dddddddddddd";
    f.writer.execute(
        "INSERT INTO workspaces SELECT ?1,'new',project_id,'feature',state,NULL,workspace_path FROM workspaces WHERE id=?2",
        [id,SPACE],
    ).unwrap();
    f.e.scan(false, false);
    format!("space:{id}")
}

#[test]
fn reused_path_cannot_inherit_deleted_names_history_or_review_tickets() {
    let (mut f, root, owner) = workspace();
    let path = root.join("AGENTS.md");
    let rule = root.join(".claude/rules/internal.md");
    let skill = root.join(".agents/skills/team/SKILL.md");
    fs::write(&path, "same public contents").unwrap();
    for file in [&rule, &skill] {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, "private checkout data").unwrap();
    }
    let original = f.e.agent_files(&owner).unwrap();
    let instruction_key = key(&original, &path);
    let old = f.e.agent_file_read(&owner, &instruction_key).unwrap();
    let old_skill = key(&original, &skill);
    let old_rule = key(&original, &rule);
    for (file, id) in [(&rule, &old_rule), (&skill, &old_skill)] {
        f.e.agent_file_read(&owner, id).unwrap();
        fs::remove_file(file).unwrap();
    }
    let stale = edit(
        &owner,
        &instruction_key,
        &old.revision,
        "must not be written",
    );
    let check = |f: &Fixture, current: &str| {
        let entries = f.e.agent_files(current).unwrap();
        assert!(!entries.iter().any(|e| {
            let row = serde_json::to_value(e).unwrap();
            row["recoverable"] == true
                || row["name"] == "team/SKILL.md"
                || row["name"] == "internal.md"
        }));
        for invalid in [&old_skill, &old_rule, &instruction_key] {
            assert!(f.e.agent_file_read(current, invalid).is_err());
        }
        let new_key = key(&entries, &path);
        assert_ne!(new_key, instruction_key);
        let state = f.e.agent_file_read(current, &new_key).unwrap();
        assert_eq!(state.history.len(), 1);
        assert_ne!(state.history[0].id, old.history[0].id);
        assert_ne!(state.revision, old.revision);
        let mut req = edit(current, &new_key, &state.revision, "ignored");
        req.commit = Some(old.history[0].id.clone());
        assert!(f.e.review_file(&req).is_err());
        assert!(f.e.agent_file_save(&req).is_err());
    };
    let other = another_space(&mut f);
    check(&f, &other); // Same folder, different Conductor ID.
    fs::rename(&root, root.with_file_name("prior-checkout")).unwrap();
    fs::create_dir_all(root.join(".git")).unwrap();
    fs::write(&path, "same public contents").unwrap();
    check(&f, &owner); // Same ID and path, different real folder.
    assert!(f.e.agent_file_save(&stale).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "same public contents");
    assert!(!rule.exists() && !skill.exists());
}

#[test]
fn matching_legacy_branch_is_claimed_once_and_survives_later_deletion() {
    let (mut f, root, owner) = workspace();
    let path = root.join("AGENTS.override.md");
    fs::write(&path, "exact current bytes\n").unwrap();
    let history = legacy_store(&f);
    let previous = history
        .record(&old_id(&path), "first version", "baseline")
        .unwrap();
    let latest = history
        .record(&old_id(&path), "exact current bytes\n", "edit")
        .unwrap();
    let id = key(&f.e.agent_files(&owner).unwrap(), &path);
    let state = f.e.agent_file_read(&owner, &id).unwrap();
    assert_eq!(state.history.len(), 2);
    assert_eq!(state.history[0].id, latest);
    assert_eq!(state.history[1].id, previous);
    let other = another_space(&mut f);
    let other_id = key(&f.e.agent_files(&other).unwrap(), &path);
    let isolated = f.e.agent_file_read(&other, &other_id).unwrap();
    assert_eq!(isolated.history.len(), 1);
    assert_ne!(isolated.history[0].id, latest);
    fs::remove_file(&path).unwrap();
    let lost = f.e.agent_file_read(&owner, &id).unwrap();
    assert_eq!(lost.history[0].kind, "missing");
    let mut req = edit(&owner, &id, &lost.revision, "ignored");
    req.commit = Some(previous);
    f.e.agent_file_save(&req).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "first version");
}

#[test]
fn legacy_absence_mismatch_and_conflicting_owners_leave_original_commits_unclaimed() {
    let (mut f, root, owner) = workspace();
    let history = legacy_store(&f);
    for (name, current) in [
        ("AGENTS.md", None),
        ("CLAUDE.md", Some("different")),
        ("CLAUDE.local.md", Some("exact")),
    ] {
        let path = root.join(name);
        if let Some(text) = current {
            fs::write(&path, text).unwrap();
        }
        let legacy = old_id(&path);
        let saved = history.record(&legacy, "exact", "baseline").unwrap();
        if current == Some("exact") {
            another_space(&mut f);
        }
        let id = key(&f.e.agent_files(&owner).unwrap(), &path);
        let state = f.e.agent_file_read(&owner, &id).unwrap();
        assert_eq!(state.history.len(), usize::from(current.is_some()));
        assert!(!state.history.iter().any(|r| r.id == saved));
        let mut req = edit(&owner, &id, &state.revision, "ignored");
        req.commit = Some(saved.clone());
        assert!(f.e.review_file(&req).is_err());
        assert_eq!(history.read(&legacy, &saved).unwrap(), "exact");
    }
}

#[test]
fn workspace_plan_reads_the_current_uncommitted_text_without_following_links() {
    let (f, root, _) = workspace();
    let path = root.join("plan.md");
    assert!(f.e.workspace_plan(SPACE).is_err());
    fs::write(&path, "Review weekly plan").unwrap();
    assert_eq!(f.e.workspace_plan(SPACE).unwrap(), "Review weekly plan");
    assert!(f.e.workspace_plan("missing").is_err());
    fs::write(&path, "Changed").unwrap();
    assert_eq!(f.e.workspace_plan(SPACE).unwrap(), "Changed");
    fs::rename(&path, root.join("other.md")).unwrap();
    symlink(root.join("other.md"), &path).unwrap();
    assert!(f.e.workspace_plan(SPACE).is_err());
}
