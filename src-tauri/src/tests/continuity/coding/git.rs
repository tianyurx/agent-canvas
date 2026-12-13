// Opt-in integration fixture only. The model never gets write access to the checkout.
use super::super::{import_fixture, CID, SID};
use super::*;

fn git(project: &Path, args: &[&str]) -> Vec<u8> {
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

#[derive(PartialEq)]
struct Checkout {
    branch: Vec<u8>,
    head: Vec<u8>,
    index: Vec<u8>,
    dirty: Vec<u8>,
    untracked: Vec<u8>,
    target: Vec<u8>,
}

impl Checkout {
    fn read(project: &Path) -> Self {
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
        checkout.apply(&project, &candidate).unwrap();
        assert_eq!(checkout.apply(&project, &candidate), Err("duplicate"));
        let result = evaluate(case, &tests, home, &reference, &target);
        assert!(accepted(&result));
        checkout.target = candidate;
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
