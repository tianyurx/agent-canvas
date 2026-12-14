use super::*;
use crate::tests::{checkpoint_fixture, Fixture};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    os::unix::fs::{symlink, PermissionsExt},
};

const SESSION: &str = "aaaa0000-0000-4000-8000-000000000002";
const TURN: &str = "bbbb0000-0000-4000-8000-000000000003";
const SECRET: &str = "private draft never persisted";
struct Trial {
    _fixture: Fixture,
    engine: Shared,
    plan: Plan,
    rollout: PathBuf,
    path: PathBuf,
    request: Reopen,
}

fn append(path: &Path, payload: Value) {
    let mut file = fs::OpenOptions::new().append(true).open(path).unwrap();
    let record = json!({"timestamp":"2026-01-01T00:00:00Z","type":"event_msg","payload":payload});
    writeln!(file, "{record}").unwrap();
}

impl Trial {
    fn start() -> Self {
        Self::with_notice(None)
    }

    fn with_notice(at: Option<&str>) -> Self {
        let (fixture, engine, plan) = checkpoint_fixture();
        let rollout = plan
            .home
            .join("sessions/2026/01/01")
            .join(format!("rollout-x-{SESSION}.jsonl"));
        if let Some(target) = at {
            let server = crate::codex_rpc::resume::tests::server_script(
                &plan.home,
                &plan.workspace,
                &rollout,
                SESSION,
                false,
                Some((
                    target,
                    json!({"method":"account/updated","params":{"reason":null}}),
                )),
            );
            fs::write(&plan.binary, server).unwrap();
            fs::set_permissions(&plan.binary, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let initial = plan.preview().unwrap();
        let ledger = plan.home.join("external_agent_session_imports.json");
        fs::write(&ledger,json!({"records":[{"source_path":plan.source,"content_sha256":initial.source_sha,"imported_thread_id":SESSION,"imported_at":1700000000}]}).to_string()).unwrap();
        fs::create_dir_all(rollout.parent().unwrap()).unwrap();
        let meta = json!({"timestamp":"2026-01-01T00:00:00Z","type":"session_meta","payload":{"id":SESSION,"session_id":SESSION,"cwd":plan.workspace}});
        fs::write(&rollout, format!("{meta}\n")).unwrap();
        append(
            &rollout,
            json!({"type":"task_started","turn_id":"external-import-turn-1"}),
        );
        append(
            &rollout,
            json!({"type":"agent_message","message":"<EXTERNAL SESSION IMPORTED>"}),
        );
        append(
            &rollout,
            json!({"type":"task_complete","turn_id":"external-import-turn-1"}),
        );
        let grant = Grant::capture(plan.clone(), &initial.revision, SESSION).unwrap();
        assert!(grant.persist().is_err());
        append(&rollout, json!({"type":"task_started","turn_id":TURN}));
        append(&rollout, json!({"type":"user_message","message":SECRET}));
        append(
            &rollout,
            json!({"type":"turn_aborted","turn_id":TURN,"reason":"interrupted"}),
        );
        let grant = grant.interrupted(&engine, TURN, SECRET).unwrap();
        let path = location(&plan.base, &plan.key, SESSION).unwrap();
        assert!(!path.exists());
        assert!(plan
            .import_preview()
            .unwrap()
            .previous
            .unwrap()
            .checkpoint
            .is_none());
        let controller = Controller::default();
        controller.0.lock().unwrap().grant = Some(Arc::new(grant));
        let saved = controller.save(&engine, SESSION, TURN).unwrap();
        let request = Reopen {
            id: plan.key.clone(),
            revision: initial.revision,
            proof: saved.proof,
        };
        Self {
            _fixture: fixture,
            engine,
            plan,
            rollout,
            path,
            request,
        }
    }

    fn restore(&self) -> Option<Arc<Grant>> {
        self.request.restore(&self.engine, SESSION, Some(TURN)).ok()
    }
}

#[test]
fn account_change_allows_only_a_fresh_review_before_claiming_the_same_checkpoint() {
    for mode in ["before", "config", "history", "after"] {
        let trial = Trial::with_notice(Some(if mode == "after" {
            "turn/start"
        } else {
            "account/read"
        }));
        let controller = Arc::new(Controller::default());
        let review = || {
            controller.review_with_checkpoint(
                &trial.engine,
                SESSION,
                None,
                Some(TURN),
                Some(&trial.request),
            )
        };
        let first = review().unwrap();
        let original = fs::read(&trial.path).unwrap();
        match mode {
            "config" => fs::write(trial.plan.home.join("config.toml"), "changed").unwrap(),
            "history" => append(
                &trial.rollout,
                json!({"type":"user_message","message":"other work"}),
            ),
            _ => {}
        }
        let out = controller.send(&trial.engine, &first.ticket, SECRET);
        assert!(out.account_changed && out.answer.is_none() && !out.recoverable);
        assert_eq!(out.review_available, mode == "before");
        assert_eq!(
            out.status,
            if mode == "after" {
                "unconfirmed"
            } else {
                "notSent"
            }
        );
        let replay = controller.send(&trial.engine, &first.ticket, SECRET);
        assert_eq!(replay.status, "notSent");
        assert!(!replay.review_available);
        if mode == "after" {
            assert!(!trial.path.exists() && review().is_err());
            continue;
        }
        assert_eq!(fs::read(&trial.path).unwrap(), original);
        if mode == "before" {
            assert!(controller
                .review(&trial.engine, SESSION, None, Some(TURN))
                .is_err());
            let fresh = review().unwrap();
            assert_ne!(fresh.ticket, first.ticket);
            assert!(controller.cancel(&fresh.ticket));
        }
    }
}

#[test]
fn private_receipt_has_no_text_and_one_winner_across_controllers() {
    let t = Trial::start();
    let text = fs::read_to_string(&t.path).unwrap();
    let data: toml::Table = toml::from_str(&text).unwrap();
    assert_eq!(data.len(), 3);
    for needle in [
        SECRET,
        SESSION,
        TURN,
        &t.plan.key,
        t.plan.base.to_str().unwrap(),
    ] {
        assert!(!text.contains(needle))
    }
    assert_eq!(
        fs::metadata(&t.path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(t.request.restore(&t.engine, TURN, Some(TURN)).is_err());
    assert!(t
        .request
        .restore(&t.engine, SESSION, Some(SESSION))
        .is_err());
    let a = t.restore().unwrap();
    let b = t.restore().unwrap();
    assert!(a.validate(&t.engine) && b.validate(&t.engine));
    let barrier = std::sync::Barrier::new(2);
    let results = std::thread::scope(|s| {
        let win = s.spawn(|| {
            barrier.wait();
            a.consume()
        });
        barrier.wait();
        [b.consume(), win.join().unwrap()]
    });
    assert_ne!(results[0], results[1]);
    assert!(!t.path.exists());
    assert!(!a.validate(&t.engine) && !b.validate(&t.engine));
    assert!(t.restore().is_none());
}

#[test]
fn discard_or_foreign_proof_cannot_enable_delivery() {
    let mut t = Trial::start();
    let g = t.restore().unwrap();
    assert!(!forget(&t.path, "invalid"));
    let correct = std::mem::replace(&mut t.request.proof, "0".repeat(64));
    assert!(t.restore().is_none());
    assert!(forget(&t.path, &correct));
    assert!(!g.validate(&t.engine) && !g.consume());
    assert!(!forget(&t.path, &correct));
}

#[test]
fn reopened_review_rechecks_origin_checkout_history_and_intervening_turns() {
    for mode in [
        "transcript",
        "ledger",
        "branch",
        "history",
        "replaced",
        "new_turn",
        "torn",
        "duplicate",
        "binary",
    ] {
        let t = Trial::start();
        let ready = t.restore().unwrap();
        match mode {
            "transcript" => fs::OpenOptions::new()
                .append(true)
                .open(&t.plan.source)
                .unwrap()
                .write_all(b"\n")
                .unwrap(),
            "ledger" => {
                let p = t.plan.home.join("external_agent_session_imports.json");
                let text = fs::read_to_string(&p).unwrap();
                fs::write(p, text.replace("1700000000", "1700000001")).unwrap();
            }
            "branch" => {
                let git = t.plan.workspace.join(".git");
                fs::create_dir(&git).unwrap();
                fs::write(git.join("HEAD"), "ref: refs/heads/topic\n").unwrap();
            }
            "history" => fs::write(
                &t.rollout,
                fs::read_to_string(&t.rollout)
                    .unwrap()
                    .replace(SECRET, &"x".repeat(SECRET.len())),
            )
            .unwrap(),
            "replaced" => {
                let backup = t.rollout.with_extension("backup");
                fs::rename(&t.rollout, &backup).unwrap();
                fs::copy(backup, &t.rollout).unwrap();
            }
            "new_turn" => {
                append(
                    &t.rollout,
                    json!({"type":"task_started","turn_id":t.plan.sid}),
                );
                append(
                    &t.rollout,
                    json!({"type":"user_message","message":"other request"}),
                );
                append(
                    &t.rollout,
                    json!({"type":"turn_aborted","turn_id":t.plan.sid,"reason":"interrupted"}),
                );
            }
            "duplicate" => {
                fs::copy(
                    &t.rollout,
                    t.rollout
                        .with_file_name(format!("rollout-y-{SESSION}.jsonl")),
                )
                .unwrap();
            }
            "binary" => fs::write(&t.plan.binary, "different").unwrap(),
            _ => fs::OpenOptions::new()
                .append(true)
                .open(&t.rollout)
                .unwrap()
                .write_all(b"{")
                .unwrap(),
        }
        assert!(t.restore().is_none(), "{mode}");
        assert!(!ready.validate(&t.engine), "{mode}");
    }
}

#[test]
fn settings_append_is_safe_and_new_profile_needs_a_new_review() {
    let t = Trial::start();
    let previous = super::super::profile(&t.plan).unwrap();
    fs::write(t.plan.home.join("auth.json"), "{}").unwrap();
    assert!(super::super::profile(&t.plan).unwrap() != previous);
    append(
        &t.rollout,
        json!({"type":"thread_settings_applied","thread_id":SESSION,"thread_settings":{"cwd":t.plan.workspace}}),
    );
    assert!(t.restore().unwrap().validate(&t.engine));
}

#[test]
fn expired_modified_permissive_and_linked_receipts_fail_closed() {
    for mode in [
        "expired",
        "extended",
        "bad",
        "permissive",
        "linked",
        "alias",
    ] {
        let t = Trial::start();
        let grant = t.restore().unwrap();
        let text = fs::read_to_string(&t.path).unwrap();
        let expiry = grant.saved.as_ref().unwrap().expires_at;
        match mode {
            "expired" | "extended" => {
                let changed = if mode == "expired" {
                    now() - 1
                } else {
                    expiry + 100_000
                };
                fs::write(
                    &t.path,
                    text.replace(&expiry.to_string(), &changed.to_string()),
                )
                .unwrap();
            }
            "bad" => fs::write(&t.path, text + "data = 'unexpected'").unwrap(),
            "permissive" => {
                fs::set_permissions(&t.path, fs::Permissions::from_mode(0o644)).unwrap()
            }
            "linked" => fs::hard_link(&t.path, t.path.with_extension("link")).unwrap(),
            _ => {
                let file = t.path.with_extension("copy");
                fs::rename(&t.path, &file).unwrap();
                symlink(file, &t.path).unwrap();
            }
        }
        assert!(!grant.validate(&t.engine), "{mode}");
        assert!(t.restore().is_none(), "{mode}");
    }
}

#[test]
fn saving_sweeps_only_owned_expired_receipts_and_preview_is_read_only() {
    let t = Trial::start();
    let dir = t.path.parent().unwrap();
    let contents = fs::read_to_string(&t.path).unwrap();
    let current = t.restore().unwrap();
    let deadline = current.saved.as_ref().unwrap().expires_at;
    let stale = contents.replace(&deadline.to_string(), &(now() - 1).to_string());
    let old = location(&t.plan.base, &t.plan.key, TURN).unwrap();
    let other = dir.join("notes.toml");
    let corrupt = location(&t.plan.base, &t.plan.key, &t.plan.sid).unwrap();
    for (path, text) in [
        (&old, &stale),
        (&other, &stale),
        (&corrupt, &"{}".to_string()),
    ] {
        fs::write(path, text).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
    }
    assert!(t.plan.import_preview().is_ok() && old.exists());
    prune(dir);
    assert!(!old.exists() && other.exists() && corrupt.exists());
    assert_eq!(contents, fs::read_to_string(&t.path).unwrap());
}
