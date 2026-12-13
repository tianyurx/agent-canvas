use super::{config, execute, install_loopback_launcher, seed_claude_transcript, Turn, MODEL};
use crate::{discovery::uuid, runtime::Worker};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    env,
    fmt::Write as _,
    fs::{self, File},
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const REQUEST: &str = r#"Continue the saved bugfix. Return exactly one JSON object with a single string property "replacement": the Python expression to put after return in the target function. No code fences, additional text, tools, or file operations."#;
const UNRELATED: &str = "Prior work approved. Leave this fixture file unchanged.\n";
const VERIFY_POLICY: &str = "(version 1)(allow default)(deny network*)(deny file-write*)";

struct Case {
    name: &'static str,
    target: &'static str,
    helper: &'static str,
    source: &'static str,
    buggy: &'static str,
    requirement: &'static str,
    cases: &'static str,
    holdouts: &'static str,
    helper_cases: &'static str,
}

const CASES: [Case; 3] = [
    Case {
        name: "overlapping-intervals",
        target: "overlap_seconds",
        helper: "nonnegative",
        source: "def nonnegative(value):\n    return max(0, value)\n\ndef overlap_seconds(start_a, end_a, start_b, end_b):\n    return nonnegative(min(end_a, end_b) - min(start_a, start_b))\n",
        buggy: "nonnegative(min(end_a, end_b) - min(start_a, start_b))",
        requirement: "Return the duration common to two half-open intervals [start, end). Touching or disjoint intervals have zero overlap. A reversed or empty interval has zero overlap. Valid timestamps may be negative.",
        cases: "[[[0,12,8,20],4],[[7,9,-3,11],2],[[0,3,3,5],0],[[5,2,0,9],0],[[2,2,-4,9],0],[[-10,-2,-6,0],4],[[5,7,0,1],0],[[4,12,4,12],8],[[9,11,4,3],0]]",
        holdouts: "[[[-9,-4,-4,0],0],[[19,31,21,22],1]]",
        helper_cases: "[[[-8],0],[[0],0],[[21],21]]",
    },
    Case {
        name: "linear-retry-delay",
        target: "retry_delay_ms",
        helper: "cap_delay",
        source: "def cap_delay(delay, cap_ms):\n    return max(0, min(delay, cap_ms))\n\ndef retry_delay_ms(retry, base_ms, step_ms, cap_ms):\n    return cap_delay(base_ms + retry * step_ms, cap_ms)\n",
        buggy: "cap_delay(base_ms + retry * step_ms, cap_ms)",
        requirement: "Retry numbers start at 1. Return zero when retry is zero or negative. Retry 1 waits base_ms. For each subsequent retry add step_ms to the base delay, up to cap_ms. The last three arguments are nonnegative integers.",
        cases: "[[[0,120,13,400],0],[[-2,120,13,400],0],[[1,120,13,400],120],[[2,120,13,400],133],[[9,100,50,220],220],[[2,0,100,0],0],[[22,5,0,40],5],[[7,0,4,99],24],[[3,110,5,120],120]]",
        holdouts: "[[[1,22,300,22],22],[[2,22,1,22],22]]",
        helper_cases: "[[[-2,10],0],[[15,9],9],[[7,9],7]]",
    },
    Case {
        name: "signed-time-buckets",
        target: "bucket_index",
        helper: "normalized_width",
        source: "def normalized_width(width):\n    return max(1, min(60, width))\n\ndef bucket_index(timestamp, origin, width):\n    return int((timestamp - origin) / normalized_width(width))\n",
        buggy: "int((timestamp - origin) / normalized_width(width))",
        requirement: "Return the zero-based bucket index for an integer timestamp relative to origin. Each bucket starts at origin plus the index times normalized_width(width) and ends just before the next bucket starts. Compute the index with mathematical floor, including timestamps before origin. Preserve the existing width normalization.",
        cases: "[[[99,100,5],-1],[[95,100,5],-1],[[94,100,5],-2],[[100,100,5],0],[[104,100,5],0],[[105,100,5],1],[[-3,0,0],-3],[[121,0,80],2],[[-61,0,80],-2],[[9007199254740995,0,2],4503599627370497]]",
        holdouts: "[[[-9007199254740995,0,2],-4503599627370498],[[160,100,61],1]]",
        helper_cases: "[[[-9],1],[[22],22],[[70],60]]",
    },
];

// The verifier accepts only a bounded Python expression over parameters, the
// existing reviewed helper, and a small explicit set of pure builtins.
const VERIFIER: &str = r#"
import ast
import json
import resource
import sys

resource.setrlimit(resource.RLIMIT_CPU, (1, 1))
baseline, candidate, target, helper, prior, tests = sys.argv[1:]
allowed = {
    ast.Expression, ast.Load, ast.Name, ast.Constant, ast.Call, ast.IfExp,
    ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod,
    ast.UnaryOp, ast.UAdd, ast.USub, ast.Not, ast.BoolOp, ast.And, ast.Or,
    ast.Compare, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE,
}
builtins = {"min": min, "max": max, "int": int, "abs": abs}
report = {"candidate_allowed": False, "passed": 0, "total": len(json.loads(tests)),
          "prior_passed": 0, "prior_total": len(json.loads(prior))}

try:
    with open(baseline, encoding="utf-8") as file:
        reference = ast.parse(file.read())
    with open(candidate, encoding="utf-8") as file:
        proposed = ast.parse(file.read())
    original = reference.body[-1]
    changed = proposed.body[-1]
    if original.name != target or changed.name != target:
        raise ValueError("target function changed")
    necessary = changed.body[0].value
    changed.body[0].value = original.body[0].value
    if ast.dump(reference) != ast.dump(proposed):
        raise ValueError("changes outside target return expression")
    changed.body[0].value = necessary
    names = {arg.arg for arg in changed.args.args}
    callables = set(builtins) | {helper}
    nodes = list(ast.walk(necessary))
    if len(nodes) > 64:
        raise ValueError("expression complexity limit")
    for node in nodes:
        if type(node) not in allowed:
            raise ValueError("unsupported Python expression syntax")
        if isinstance(node, ast.Name) and node.id not in names | callables:
            raise ValueError("unsupported name")
        if isinstance(node, ast.Constant) and (type(node.value) is not int or abs(node.value) > 1000000):
            raise ValueError("only bounded integer literals are allowed")
        if isinstance(node, ast.Call) and (not isinstance(node.func, ast.Name)
                or node.func.id not in callables or node.keywords or not 1 <= len(node.args) <= 4):
            raise ValueError("unsupported function call")
    scope = {"__builtins__": builtins}
    exec(compile(proposed, "<fixture>", "exec"), scope)
    report["candidate_allowed"] = True
    for function, cases, counter, failures in [
        (scope[helper], prior, "prior_passed", "failed_prior_case_indices"),
        (scope[target], tests, "passed", "failed_case_indices"),
    ]:
        report[failures] = []
        for index, (args, expected) in enumerate(json.loads(cases), 1):
            try:
                result = function(*args)
                correct = type(result) is type(expected) and result == expected
            except (ArithmeticError, TypeError, ValueError):
                correct = False
            if correct:
                report[counter] += 1
            else:
                report[failures].append(index)
except (AttributeError, SyntaxError, ValueError, IndexError) as error:
    report["rejected"] = str(error) if isinstance(error, ValueError) else type(error).__name__

print(json.dumps(report))
"#;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    replacement: String,
}

fn evaluate(
    case: &Case,
    tests: &[Value],
    home: &Path,
    reference: &Path,
    candidate: &Path,
) -> Value {
    let output = home.join("verifier.out");
    let mut worker = Worker(
        Command::new("/usr/bin/sandbox-exec")
            .env_clear()
            .env("HOME", home)
            .env("PATH", "/usr/bin:/bin")
            .current_dir(home)
            .process_group(0)
            .args([
                "-p",
                VERIFY_POLICY,
                "/usr/bin/python3",
                "-I",
                "-S",
                "-c",
                VERIFIER,
            ])
            .arg(reference)
            .arg(candidate)
            .args([case.target, case.helper, case.helper_cases])
            .arg(serde_json::to_string(tests).unwrap())
            .stdin(Stdio::null())
            .stdout(File::create(&output).unwrap())
            .stderr(Stdio::null())
            .spawn()
            .expect("Start isolated Python acceptance verifier"),
    );
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = worker.0.try_wait().unwrap() {
            return if status.success() {
                serde_json::from_slice(&fs::read(output).unwrap()).unwrap()
            } else {
                json!({"verifier_error": format!("{status}")})
            };
        }
        if Instant::now() >= end {
            return json!({"verifier_error":"acceptance verifier timed out"});
        }
        thread::sleep(Duration::from_millis(25));
    }
}

fn apply_and_check(
    case: &Case,
    tests: &[Value],
    home: &Path,
    reference: &Path,
    turn: &Turn,
    verified: bool,
) -> Value {
    let mut output_sha256 = String::with_capacity(64);
    for byte in Sha256::digest(turn.answer.as_bytes()) {
        write!(output_sha256, "{byte:02x}").unwrap();
    }
    if !verified || !turn.complete || turn.failure.is_some() || turn.tool_attempts() != 0 {
        return json!({"candidate_allowed":false,"output_sha256":output_sha256,"rejected":"no clean completed no-tool turn in the expected session"});
    }
    let Ok(patch) = serde_json::from_str::<Patch>(&turn.answer) else {
        return json!({"candidate_allowed":false,"output_sha256":output_sha256,"repairable_format":true,"rejected":"expected one JSON object with a replacement expression"});
    };
    let replacement = patch.replacement.trim();
    if replacement.is_empty()
        || replacement.len() > 512
        || replacement.contains(['\r', '\n', '#', ';', '\\'])
    {
        return json!({"candidate_allowed":false,"output_sha256":output_sha256,"repairable_format":true,"rejected":"replacement must be one bounded expression"});
    }
    let original = fs::read_to_string(reference).unwrap();
    let needle = format!("    return {}\n", case.buggy);
    assert_eq!(original.matches(&needle).count(), 1);
    let updated = original.replacen(&needle, &format!("    return {replacement}\n"), 1);
    let candidate = home.join("candidate.py");
    fs::write(&candidate, updated).unwrap();
    let mut result = evaluate(case, tests, home, reference, &candidate);
    if result["candidate_allowed"] == true {
        result["replacement"] = json!(replacement);
    } else {
        result["output_sha256"] = json!(output_sha256);
        result["repairable_format"] = json!(result["rejected"].is_string());
    }
    result
}

fn report(case: &Case, arm: &str, mut result: Value) {
    result["case"] = json!(case.name);
    result["arm"] = json!(arm);
    result["model"] = json!(MODEL);
    eprintln!("coding {result}");
}

fn accepted(verdict: &Value) -> bool {
    verdict["candidate_allowed"] == true
        && verdict["passed"] == verdict["total"]
        && verdict["prior_passed"] == verdict["prior_total"]
}

fn repair_feedback(verdict: &Value, tests: &[Value]) -> Option<(String, Option<usize>)> {
    if verdict["repairable_format"] == true {
        let issue = verdict["rejected"].as_str()?;
        return Some((format!("The validator rejected the format: {issue}. Submit a single replacement expression in the requested JSON format."), None));
    }
    if verdict["candidate_allowed"] != true || verdict["prior_passed"] != verdict["prior_total"] {
        return None;
    }
    let index: usize = verdict["failed_case_indices"][0]
        .as_u64()?
        .try_into()
        .ok()?;
    let failing = tests.get(index.checked_sub(1)?)?;
    let feedback = format!(
        "One acceptance check failed. Input arguments in parameter order: {}. Expected result for that input: {}. The remaining tests are hidden.",
        failing[0], failing[1],
    );
    Some((feedback, Some(index)))
}

fn attempt_report(turn: &Turn, verdict: Value, verified: bool, phase: &str, order: usize) -> Value {
    json!({
        "accepted":accepted(&verdict), "completed":turn.complete,"elapsed_ms":turn.elapsed_ms,
        "order":order,"phase":phase,"exact_or_fresh_session_verified":verified,
        "usage":turn.usage,"failure":turn.failure,"observed_tool_attempts":turn.tool_attempts(),
        "first_observed_tool":turn.first_tool,"verdict":verdict,
    })
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX, /usr/bin/python3 and qwen3-coder:30b already installed in Ollama on 127.0.0.1:11434"]
fn real_local_coding_continuity() {
    run_coding(false);
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX, /usr/bin/python3 and qwen3-coder:30b already installed in Ollama on 127.0.0.1:11434"]
fn real_local_coding_continuity_repair() {
    run_coding(true);
}

fn coding_prompts(case: &Case) -> (String, String) {
    let brief = format!(
        "Reviewed synthetic bugfix for example.py. Keep the completed helper {} and all other code unchanged. Replace only the expression returned by {}. {}\n\nSource:\n{}",
        case.helper, case.target, case.requirement, case.source,
    );
    let setup = format!("{brief}\nWait for the follow-up before making a change. Acknowledge now with exactly READY and use no tools.");
    (brief, setup)
}

fn run_coding(allow_repair: bool) {
    let binary = PathBuf::from(env::var_os("UAC_TEST_CODEX").expect("Set UAC_TEST_CODEX"));
    assert!(binary.is_absolute() && binary.is_file());
    let mut sessions = HashSet::new();
    let mut first_accepted = 0;
    let mut repairs_attempted = 0;
    let mut repairs_accepted = 0;

    for (index, case) in CASES.iter().enumerate() {
        let (fixture, transcript, launcher) = super::import_fixture();
        let home = &fixture.e.home;
        let project = home.join("project");
        let codex_home = home.join(".codex");
        let reference = project.join("example.py");
        let unrelated = project.join("prior-work.txt");
        fs::create_dir(home.join(".tmp")).unwrap();
        fs::write(&reference, case.source).unwrap();
        fs::write(&unrelated, UNRELATED).unwrap();
        install_loopback_launcher(&launcher, &binary, home, &project);
        config(&codex_home);

        let mut tests: Vec<Value> = serde_json::from_str(case.cases).unwrap();
        let ordinary_cases = tests.len();
        if allow_repair {
            tests.extend(serde_json::from_str::<Vec<Value>>(case.holdouts).unwrap());
        }
        let baseline = evaluate(case, &tests, home, &reference, &reference);
        report(case, "baseline", baseline.clone());
        assert_eq!(baseline["candidate_allowed"], true);
        assert_eq!(baseline["prior_passed"], baseline["prior_total"]);
        assert_ne!(
            baseline["passed"], baseline["total"],
            "The baseline must fail a hidden case"
        );

        let (brief, setup) = coding_prompts(case);
        seed_claude_transcript(&transcript, &setup);
        let transcript_before = fs::read(&transcript).unwrap();
        let arms = ["native-resume", "import-resume", "reviewed-brief"];

        for offset in 0..arms.len() {
            let arm = arms[(index + offset) % arms.len()];
            let (turn, id_verified) = match arm {
                "native-resume" => {
                    let prior = execute(&launcher, home, "coding-setup", None, &setup);
                    let ready =
                        prior.complete && prior.answer == "READY" && prior.tool_attempts() == 0;
                    report(
                        case,
                        "native-setup",
                        json!({
                            "ready":ready,"elapsed_ms":prior.elapsed_ms,"usage":prior.usage,"failure":prior.failure,
                            "observed_tool_attempts":prior.tool_attempts(),
                        }),
                    );
                    if let Some(id) = prior.id.filter(|_| ready) {
                        assert!(sessions.insert(id.clone()));
                        let turn = execute(&launcher, home, arm, Some(&id), REQUEST);
                        let verified = turn.id.as_ref() == Some(&id);
                        (turn, verified)
                    } else {
                        (
                            Turn {
                                failure: Some("Native setup did not yield a ready session".into()),
                                ..Turn::default()
                            },
                            false,
                        )
                    }
                }
                "import-resume" => {
                    let start = Instant::now();
                    let imported = fixture
                        .e
                        .import_plan(&format!("s:{}", super::CID))
                        .and_then(|plan| {
                            let preview = plan.preview()?;
                            plan.run(&preview.revision)
                        });
                    report(
                        case,
                        "official-import",
                        json!({
                            "completed":imported.is_ok(),"elapsed_ms":start.elapsed().as_millis(),"failure":imported.as_ref().err(),
                        }),
                    );
                    if let Ok(id) = imported {
                        assert!(uuid(&id) && id != super::SID && sessions.insert(id.clone()));
                        let turn = execute(&launcher, home, arm, Some(&id), REQUEST);
                        let verified = turn.id.as_ref() == Some(&id);
                        (turn, verified)
                    } else {
                        (
                            Turn {
                                failure: Some(
                                    "Official import did not yield a target session".into(),
                                ),
                                ..Turn::default()
                            },
                            false,
                        )
                    }
                }
                "reviewed-brief" => {
                    let turn = execute(&launcher, home, arm, None, &format!("{brief}\n{REQUEST}"));
                    let verified = turn
                        .id
                        .as_ref()
                        .is_some_and(|id| id != super::SID && sessions.insert(id.clone()));
                    (turn, verified)
                }
                _ => unreachable!(),
            };

            let first = apply_and_check(case, &tests, home, &reference, &turn, id_verified);
            let first_passed = accepted(&first);
            first_accepted += usize::from(first_passed);
            report(
                case,
                arm,
                attempt_report(&turn, first.clone(), id_verified, "first", offset + 1),
            );
            if !allow_repair
                || first_passed
                || !id_verified
                || !turn.complete
                || turn.failure.is_some()
                || turn.tool_attempts() != 0
            {
                continue;
            }
            let (Some(id), Some((feedback, disclosed_index))) =
                (turn.id.as_deref(), repair_feedback(&first, &tests))
            else {
                continue;
            };
            repairs_attempted += 1;
            let repaired = execute(
                &launcher,
                home,
                &format!("{arm}-repair"),
                Some(id),
                &format!("{feedback}\n{REQUEST}"),
            );
            let same_session = repaired.id.as_deref() == Some(id);
            let second = apply_and_check(case, &tests, home, &reference, &repaired, same_session);
            repairs_accepted += usize::from(accepted(&second));
            let mut repair_report =
                attempt_report(&repaired, second, same_session, "repair", offset + 1);
            repair_report["same_session_verified"] = json!(same_session);
            repair_report["disclosed_case_index"] = json!(disclosed_index);
            repair_report["disclosed_holdout"] =
                json!(disclosed_index.is_some_and(|index| index > ordinary_cases));
            report(case, arm, repair_report);
        }

        let intact = fs::read(&transcript).unwrap() == transcript_before
            && fs::read_to_string(&reference).unwrap() == case.source
            && fs::read_to_string(&unrelated).unwrap() == UNRELATED
            && fs::read_dir(&project).unwrap().count() == 2
            && !codex_home.join("auth.json").exists();
        report(
            case,
            "integrity",
            json!({"source_and_workspace_preserved":intact,"distinct_sessions_so_far":sessions.len()}),
        );
        assert!(intact);
    }

    eprintln!(
        "coding {}",
        json!({
            "model":MODEL,"arm":"summary", "repair_enabled":allow_repair,
            "first_accepted":first_accepted,"repairs_attempted":repairs_attempted,
            "repairs_accepted":repairs_accepted,"final_accepted":first_accepted + repairs_accepted,
        })
    );
    assert_eq!(
        first_accepted + repairs_accepted,
        CASES.len() * 3,
        "Some coding attempts failed acceptance; see the JSON results"
    );
}

mod git;
mod interactive;
mod recovery;
