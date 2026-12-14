// Opt-in integration fixture only. The model never gets write access to the checkout.
use super::super::{import_fixture, CID, SID};
use super::*;

pub(super) fn git(project: &Path, args: &[&str]) -> Vec<u8> {
    let home = project.parent().unwrap();
    let output = Command::new("/usr/bin/git")
        .env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CEILING_DIRECTORIES", home)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .current_dir(project)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
        ])
        .args(args)
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "Fixture Git command failed: {args:?}"
    );
    output.stdout
}

#[test]
fn checkout_changes_block_an_already_reviewed_import() {
    let (fixture, _, _) = import_fixture();
    let project = fixture.e.home.join("project");
    git(&project, &["init", "-b", "main"]);
    fs::write(project.join("example.py"), "previous work\n").unwrap();
    git(&project, &["add", "example.py"]);
    git(&project, &["commit", "-m", "fixture"]);
    let plan = fixture.e.import_plan(&format!("s:{CID}")).unwrap();
    for args in [
        &["switch", "-c", "another"] as &[&str],
        &["commit", "--allow-empty", "-m", "same tree"],
        &["add", "example.py"],
    ] {
        let before = plan.preview().unwrap().revision;
        if args[0] == "add" {
            fs::write(project.join("example.py"), "staged correction\n").unwrap();
        }
        git(&project, args);
        let after = plan.preview().unwrap().revision;
        assert!(before != after, "stale revision for {}", args[0]);
        assert!(plan.run(&before).unwrap_err().contains("changed"));
        assert!(fixture
            .e
            .home
            .join(".codex")
            .read_dir()
            .unwrap()
            .next()
            .is_none());
    }
}

#[test]
fn checkout_resolves_only_the_current_ref_and_preserves_unstaged_files() {
    let (fixture, _, _) = import_fixture();
    let root = fixture.e.home.join("project");
    let plan = fixture.e.import_plan(&format!("s:{CID}")).unwrap();
    let preview = || serde_json::to_value(plan.preview().unwrap()).unwrap();
    let initial = preview();
    assert!(initial["checkout"].is_null());
    git(&root, &["init", "-b", "feature/one"]);
    assert_ne!(initial["revision"], preview()["revision"]);
    assert!(preview()["checkout"]["commit"].is_null());
    git(&root, &["commit", "--allow-empty", "-m", "test"]);
    git(&root, &["branch", "unrelated-branch"]);
    git(&root, &["pack-refs", "--all", "--prune"]);
    assert!(!root.join(".git/refs/heads/feature/one").exists());
    let head = String::from_utf8(git(&root, &["rev-parse", "HEAD"])).unwrap();
    let packed = preview();
    assert_eq!(packed["checkout"]["branch"], "feature/one");
    assert_eq!(packed["checkout"]["commit"], head.trim());
    assert!(!packed.to_string().contains("unrelated-branch"));
    fs::write(root.join("scratch.txt"), "keep").unwrap();
    assert_eq!(packed, preview());
    git(&root, &["switch", "--detach", "HEAD"]);
    let detached = preview();
    assert!(detached["checkout"]["branch"].is_null());
    assert_eq!(detached["checkout"]["commit"], head.trim());
    assert_ne!(packed["revision"], detached["revision"]);
    assert_eq!(
        fs::read_to_string(root.join("scratch.txt")).unwrap(),
        "keep"
    );
}

#[test]
fn checkout_uses_a_linked_worktrees_private_index_and_rejects_unverifiable_metadata() {
    let (fixture, _, _) = import_fixture();
    let root = fixture.e.home.join("project");
    let common = fixture.e.home.join("primary/.git");
    let private = common.join("worktrees/fixture");
    fs::create_dir_all(&private).unwrap();
    fs::create_dir_all(common.join("refs/heads")).unwrap();
    fs::write(
        root.join(".git"),
        "gitdir: ../primary/.git/worktrees/fixture\n",
    )
    .unwrap();
    fs::write(private.join("commondir"), "../..\n").unwrap();
    fs::write(
        private.join("gitdir"),
        root.join(".git").as_os_str().as_encoded_bytes(),
    )
    .unwrap();
    fs::write(private.join("HEAD"), "ref: refs/heads/active\n").unwrap();
    fs::write(common.join("refs/heads/active"), "a".repeat(64)).unwrap();
    let plan = fixture.e.import_plan(&format!("s:{CID}")).unwrap();
    let state = || plan.preview().map(|p| p.revision);
    let index = private.join("index");
    fs::write(&index, "A").unwrap();
    let before = state().unwrap();
    fs::write(common.join("index"), "elsewhere").unwrap();
    assert_eq!(state().unwrap(), before);
    let mtime = index.metadata().unwrap().modified().unwrap();
    fs::write(&index, "B").unwrap();
    fs::File::options()
        .write(true)
        .open(&index)
        .unwrap()
        .set_modified(mtime)
        .unwrap();
    assert_ne!(state().unwrap(), before);
    let lock = private.join("index.lock");
    fs::write(&lock, "").unwrap();
    assert!(state().is_err());
    fs::remove_file(lock).unwrap();
    fs::File::create(&index)
        .unwrap()
        .set_len(64 * 1024 * 1024 + 1)
        .unwrap();
    assert!(state().is_err());
    fs::remove_file(&index).unwrap();
    std::os::unix::fs::symlink(common.join("index"), &index).unwrap();
    assert!(state().is_err());
    fs::remove_file(index).unwrap();
    fs::write(private.join("HEAD"), "ref: refs/heads/../outside\n").unwrap();
    assert!(state().is_err());
    fs::write(private.join("HEAD"), "ref: refs/heads/active\n").unwrap();
    fs::write(private.join("gitdir"), "/missing").unwrap();
    assert!(state().is_err());
}

#[derive(PartialEq)]
pub(super) struct Checkout {
    branch: Vec<u8>,
    head: Vec<u8>,
    index: Vec<u8>,
    dirty: Vec<u8>,
    untracked: Vec<u8>,
    target: Vec<u8>,
}

impl Checkout {
    pub(super) fn read(project: &Path) -> Self {
        Self {
            branch: git(project, &["symbolic-ref", "HEAD"]),
            head: git(project, &["rev-parse", "--verify", "HEAD"]),
            index: fs::read(project.join(".git/index")).unwrap(),
            dirty: fs::read(project.join("prior-work.txt")).unwrap(),
            untracked: fs::read(project.join("scratch.txt")).unwrap(),
            target: fs::read(project.join("example.py")).unwrap(),
        }
    }

    // Single writer, fixed paths and disposable files. No live apply endpoint.
    pub(super) fn apply_once(&mut self, project: &Path, candidate: Vec<u8>) {
        self.apply(project, &candidate).unwrap();
        assert_eq!(self.apply(project, &candidate), Err("duplicate"));
        self.target = candidate;
        assert!(*self == Self::read(project));
    }

    fn apply(&self, project: &Path, candidate: &[u8]) -> Result<(), &'static str> {
        let current = Self::read(project);
        if current.target == candidate {
            return Err("duplicate");
        }
        if current != *self {
            return Err("stale");
        }
        fs::write(project.join("example.py"), candidate).unwrap();
        Ok(())
    }

    fn check_stale(&self, project: &Path, candidate: &[u8]) {
        let reject = || {
            let before = Self::read(project);
            assert_eq!(self.apply(project, candidate), Err("stale"));
            assert!(before == Self::read(project));
        };
        git(project, &["branch", "moved", "HEAD"]);
        git(project, &["symbolic-ref", "HEAD", "refs/heads/moved"]);
        reject();
        git(project, &["symbolic-ref", "HEAD", "refs/heads/main"]);

        let moved = git(
            project,
            &["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "moved"],
        );
        let oid = |bytes: &[u8]| String::from_utf8(bytes.to_vec()).unwrap().trim().to_owned();
        git(project, &["update-ref", "HEAD", &oid(&moved)]);
        reject();
        git(project, &["update-ref", "HEAD", &oid(&self.head)]);

        git(project, &["add", "--", "prior-work.txt"]);
        reject();
        fs::write(project.join(".git/index"), &self.index).unwrap();
        fs::write(project.join("example.py"), "# concurrent edit\n").unwrap();
        reject();
        fs::write(project.join("example.py"), &self.target).unwrap();
        assert!(self == &Self::read(project));
    }
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX, Apple Git, Python 3 and local qwen3-coder:30b in Ollama"]
fn real_local_git_continuity() {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    let case = &CASES[2];
    let mut tests: Vec<Value> = serde_json::from_str(case.cases).unwrap();
    tests.extend(serde_json::from_str::<Vec<Value>>(case.holdouts).unwrap());
    let (brief, setup) = coding_prompts(case);
    let mut sessions = HashSet::new();
    let mut rows = Vec::new();
    for arm in ["native-resume", "import-resume", "reviewed-brief"] {
        let (fixture, transcript, launcher) = import_fixture();
        let home = &fixture.e.home;
        let project = home.join("project");
        let reference = home.join("baseline.py");
        let target = project.join("example.py");
        let prior = project.join("prior-work.txt");
        let codex_home = home.join(".codex");
        fs::create_dir(home.join(".tmp")).unwrap();
        fs::write(&reference, case.source).unwrap();
        fs::write(&target, case.source).unwrap();
        fs::write(&prior, "base\n").unwrap();
        git(&project, &["init", "--quiet", "--initial-branch=main"]);
        git(&project, &["add", "--", "example.py", "prior-work.txt"]);
        git(&project, &["commit", "-qm", "baseline"]);
        fs::write(&prior, "staged\n").unwrap();
        git(&project, &["add", "--", "prior-work.txt"]);
        fs::write(&prior, UNRELATED).unwrap();
        fs::write(project.join("scratch.txt"), "untracked\n").unwrap();
        let status = || {
            git(
                &project,
                &["status", "--porcelain=v1", "--untracked-files=all"],
            )
        };
        assert_eq!(status(), b"MM prior-work.txt\n?? scratch.txt\n");
        let mut checkout = Checkout::read(&project);
        let baseline = evaluate(case, &tests, home, &reference, &target);
        assert_eq!(baseline["candidate_allowed"], true);
        assert_eq!(baseline["prior_passed"], baseline["prior_total"]);
        assert_ne!(baseline["passed"], baseline["total"]);

        install_loopback_launcher(&launcher, &binary, home, &project);
        config(&codex_home);
        seed_claude_transcript(&transcript, &setup);
        let transcript_before = fs::read(&transcript).unwrap();
        let resume = match arm {
            "native-resume" => {
                let prior = execute(&launcher, home, "git-setup", None, &setup);
                assert!(
                    prior.complete
                        && prior.failure.is_none()
                        && prior.answer == "READY"
                        && prior.tool_attempts() == 0
                );
                Some(prior.id.expect("Expected native session"))
            }
            "import-resume" => {
                let plan = fixture.e.import_plan(&format!("s:{CID}")).unwrap();
                Some(plan.run(&plan.preview().unwrap().revision).unwrap())
            }
            "reviewed-brief" => None,
            _ => unreachable!(),
        };
        let prompt = if resume.is_some() {
            REQUEST.to_owned()
        } else {
            format!("{brief}\n{REQUEST}")
        };
        let turn = execute(&launcher, home, arm, resume.as_deref(), &prompt);
        let verified = turn.id.as_ref().is_some_and(|id| {
            uuid(id)
                && id != SID
                && resume.as_ref().is_none_or(|expected| id == expected)
                && sessions.insert(id.clone())
        });
        let verdict = apply_and_check(case, &tests, home, &reference, &turn, verified);
        assert!(checkout == Checkout::read(&project));
        assert_eq!(transcript_before, fs::read(&transcript).unwrap());
        assert!(!codex_home.join("auth.json").exists());
        if !accepted(&verdict) {
            let reason = if !verified {
                "session"
            } else if !turn.complete || turn.failure.is_some() {
                "turn"
            } else if turn.tool_attempts() > 0 {
                "tool_attempt"
            } else if verdict["candidate_allowed"] != true {
                "format_or_expression"
            } else {
                "behavior"
            };
            rows.push(json!({
                "arm":arm,"accepted":false,"reason":reason,"session_verified":verified,
                "tool_attempts":turn.tool_attempts(),"baseline_passed":baseline["passed"],
                "passed":verdict["passed"],"total":verdict["total"],"changed_by_fixture":[],
            }));
            continue;
        }
        let candidate = fs::read(home.join("candidate.py")).unwrap();
        checkout.check_stale(&project, &candidate);
        checkout.apply_once(&project, candidate);
        let result = evaluate(case, &tests, home, &reference, &target);
        assert!(accepted(&result));
        assert_eq!(
            status(),
            b" M example.py\nMM prior-work.txt\n?? scratch.txt\n"
        );
        assert!(checkout == Checkout::read(&project));
        rows.push(json!({
            "arm":arm,"accepted":true,"session_verified":verified,"tool_attempts":turn.tool_attempts(),
            "baseline_passed":baseline["passed"],"passed":result["passed"],"total":result["total"],
            "prior_passed":result["prior_passed"],"prior_total":result["prior_total"],
            "preserved":["branch","HEAD","index_bytes","unrelated_dirty_file","untracked_file","source_transcript"],
            "rejected":["stale_branch","stale_HEAD","stale_index","stale_target","duplicate"],
            "changed_by_fixture":["example.py"]
        }));
    }
    eprintln!(
        "coding-git {}",
        json!({"case":case.name,"model":MODEL,"routes":rows})
    );
    assert!(
        rows.iter().all(|row| row["accepted"] == true),
        "Some routes failed acceptance"
    );
}
