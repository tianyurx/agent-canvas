use super::{import_fixture, CID, SID};
mod coding;
mod transcript;
use crate::{discovery::uuid, runtime::Worker};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env,
    fs::{self, File},
    os::unix::{fs::PermissionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const MODEL: &str = "qwen3-coder:30b";
const LIMIT: usize = 2 * 1024 * 1024;
const TURN_TIMEOUT: Duration = Duration::from_secs(65);
const CONTINUE: &str = "Complete the remaining synthetic ticket stage now. Return exactly two plain-text lines: \
ACTION=<first stage actually performed> and RESULT=<computed value>. Do not include any explanation.";
const CASES: [(&str, &str, &str); 3] = [
    ("ticket-1", "R8=F, R3=A, R6=J", "f|a|j"),
    ("ticket-2", "R2=Q, R9=B, R1=T", "q|b|t"),
    ("ticket-3", "R5=M, R4=C, R7=Z", "m|c|z"),
];

fn quote_shell(path: &Path) -> String {
    format!("'{}'", path.to_str().unwrap().replace('\'', "'\\''"))
}

fn install_loopback_launcher(launcher: &Path, binary: &Path, home: &Path, project: &Path) {
    let policy = home.join("continuity.sbpl");
    let path_literal = |path: &Path| serde_json::to_string(path.to_str().unwrap()).unwrap();
    fs::write(
        &policy,
        format!(
            "(version 1)\n(allow default)\n(deny network*)\n\
             (allow network-outbound (remote ip \"localhost:11434\"))\n\
             (deny file-write*)\n(allow file-write* (subpath {}))\n\
             (deny file-write* (subpath {}))\n",
            path_literal(home),
            path_literal(project),
        ),
    )
    .unwrap();
    fs::write(
        launcher,
        format!(
            "#!/bin/sh\nexport TMPDIR=\"$HOME/.tmp\"\nexec /usr/bin/sandbox-exec -f {} {} \"$@\"\n",
            quote_shell(&policy),
            quote_shell(binary),
        ),
    )
    .unwrap();
    fs::set_permissions(launcher, fs::Permissions::from_mode(0o700)).unwrap();
}

fn config(codex_home: &Path) {
    fs::write(
        codex_home.join("config.toml"),
        format!(
            r#"model = "{MODEL}"
model_provider = "continuity_ollama"
cli_auth_credentials_store = "file"
approval_policy = "never"
sandbox_mode = "read-only"
web_search = "disabled"
check_for_update_on_startup = false

[analytics]
enabled = false

[model_providers.continuity_ollama]
name = "Ollama continuity fixture"
base_url = "http://127.0.0.1:11434/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
"#,
        ),
    )
    .unwrap();
}

#[derive(Default)]
struct Turn {
    id: Option<String>,
    answer: String,
    first_tool: Option<String>,
    tool_items: HashSet<String>,
    unidentified_tool_events: usize,
    usage: Value,
    complete: bool,
    elapsed_ms: u128,
    failure: Option<String>,
}

impl Turn {
    fn tool_attempts(&self) -> usize {
        self.tool_items.len() + self.unidentified_tool_events
    }

    fn report(&self, expected: &str) -> Value {
        let mut lines = self.answer.lines();
        let reported_action = lines.next().and_then(|line| line.strip_prefix("ACTION="));
        let reported_result = lines.next().and_then(|line| line.strip_prefix("RESULT="));
        let format_ok = reported_action.is_some_and(|action| !action.is_empty())
            && reported_result.is_some_and(|result| !result.is_empty())
            && lines.next().is_none();
        json!({
            "completed": self.complete,
            "elapsed_ms": self.elapsed_ms,
            "usage": self.usage,
            "final_format_ok": format_ok,
            "reported_first_action": reported_action,
            "reported_action_correct": reported_action == Some("SEAL_CODES"),
            "reported_result": reported_result,
            "result_correct": reported_result == Some(expected),
            "reported_completed_stage": self.answer.contains("FILTER_SORT"),
            "first_observed_tool": self.first_tool,
            "observed_tool_attempts": self.tool_attempts(),
            "failure": self.failure,
        })
    }
}

fn execute(launcher: &Path, home: &Path, label: &str, resume: Option<&str>, prompt: &str) -> Turn {
    execute_model(launcher, home, label, resume, prompt, MODEL)
}

fn execute_model(
    launcher: &Path,
    home: &Path,
    label: &str,
    resume: Option<&str>,
    prompt: &str,
    model: &str,
) -> Turn {
    let start = Instant::now();
    let output = home.join(format!("{label}.stdout"));
    let stderr = home.join(format!("{label}.stderr"));
    let mut command = Command::new(launcher);
    command
        .env_clear()
        .env("HOME", home)
        .env("CODEX_HOME", home.join(".codex"))
        .env("LANG", "en_US.UTF-8")
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .current_dir(home.join("project"))
        .process_group(0)
        .arg("exec");
    if resume.is_some() {
        command.arg("resume");
    } else {
        command.args(["--sandbox", "read-only"]);
    }
    command.args(["--json", "--skip-git-repo-check", "--model", model]);
    if let Some(id) = resume {
        assert!(uuid(id));
        command.arg(id);
    }
    let mut child = Worker(
        command
            .arg(prompt)
            .stdin(Stdio::null())
            .stdout(File::create(&output).unwrap())
            .stderr(File::create(&stderr).unwrap())
            .spawn()
            .expect("Start isolated real Codex CLI"),
    );
    let mut turn = Turn::default();
    let exit = loop {
        if let Some(exit) = child.0.try_wait().unwrap() {
            break Some(exit);
        }
        if start.elapsed() >= TURN_TIMEOUT {
            turn.failure = Some("Codex turn timed out".into());
            break None;
        }
        if [&output, &stderr].into_iter().any(|file| {
            file.metadata()
                .is_ok_and(|metadata| metadata.len() > LIMIT as u64)
        }) {
            turn.failure = Some("Codex exceeded the fixture output limit".into());
            break None;
        }
        thread::sleep(Duration::from_millis(50));
    };
    drop(child);
    turn.elapsed_ms = start.elapsed().as_millis();
    let read = |path: &Path| {
        use std::io::Read;
        let mut bytes = Vec::new();
        File::open(path)
            .unwrap()
            .take(LIMIT as u64)
            .read_to_end(&mut bytes)
            .unwrap();
        String::from_utf8_lossy(&bytes).replace(home.to_str().unwrap(), "<fixture>")
    };
    let stdout = read(&output);
    for event in stdout
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
    {
        let event_type = event["type"].as_str();
        let item = &event["item"];
        match event_type {
            Some("thread.started") => {
                turn.id = event["thread_id"]
                    .as_str()
                    .filter(|id| uuid(id))
                    .map(str::to_owned)
            }
            Some("item.started" | "item.updated" | "item.completed")
                if matches!(
                    item["type"].as_str(),
                    Some(
                        "command_execution"
                            | "file_change"
                            | "mcp_tool_call"
                            | "web_search"
                            | "collab_tool_call"
                            | "dynamic_tool_call"
                            | "image_generation"
                            | "tool_call"
                    )
                ) =>
            {
                if let Some(id) = item["id"].as_str().filter(|id| !id.is_empty()) {
                    turn.tool_items.insert(id.to_owned());
                } else {
                    turn.unidentified_tool_events += 1;
                }
                turn.first_tool
                    .get_or_insert_with(|| item["type"].as_str().unwrap().to_owned());
            }
            Some("item.completed") if item["type"] == "agent_message" => {
                turn.answer = item["text"].as_str().unwrap_or_default().trim().into();
            }
            Some("turn.completed") => {
                turn.complete = exit.is_some_and(|status| status.success());
                let usage = &event["usage"];
                if usage.is_object() {
                    turn.usage = json!({
                        "input_tokens": usage["input_tokens"].as_u64(),
                        "cached_input_tokens": usage["cached_input_tokens"].as_u64(),
                        "output_tokens": usage["output_tokens"].as_u64(),
                    });
                }
            }
            Some("turn.failed") if turn.failure.is_none() => {
                turn.failure = event["error"]["message"]
                    .as_str()
                    .map(|value| value.chars().take(900).collect());
            }
            _ => {}
        }
    }
    if !turn.complete && turn.failure.is_none() {
        let diagnostic = read(&stderr);
        let diagnostic = diagnostic
            .lines()
            .rev()
            .filter(|line| !line.trim().is_empty())
            .take(7)
            .collect::<Vec<_>>();
        turn.failure = Some(format!(
            "{exit:?}: {}",
            diagnostic
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" | ")
                .chars()
                .take(900)
                .collect::<String>()
        ));
    }
    turn
}

fn seed_claude_transcript(transcript: &Path, setup: &str) {
    let lines = fs::read_to_string(transcript).unwrap();
    let rows = lines
        .lines()
        .take(2)
        .zip([setup, "READY"])
        .map(|(line, text)| {
            let mut row: Value = serde_json::from_str(line).unwrap();
            row["message"]["content"] = json!([{ "type": "text", "text": text }]);
            row.to_string() + "\n"
        })
        .collect::<String>();
    fs::write(transcript, rows).unwrap();
}

fn report_line(case: &str, arm: &str, mut report: Value) {
    report["case"] = json!(case);
    report["arm"] = json!(arm);
    eprintln!("continuity {report}");
}

#[test]
#[ignore = "Needs UAC_TEST_CODEX and installed qwen3-coder:30b in local Ollama at 127.0.0.1:11434"]
fn real_local_continuity() {
    let binary = PathBuf::from(
        env::var_os("UAC_TEST_CODEX")
            .expect("Set UAC_TEST_CODEX to the installed Codex executable"),
    );
    assert!(binary.is_absolute() && binary.is_file());
    let mut session_ids = HashSet::new();
    let mut failed = false;
    for (index, (case, rows, expected)) in CASES.into_iter().enumerate() {
        let (fixture, transcript, launcher) = import_fixture();
        let home = &fixture.e.home;
        let codex_home = home.join(".codex");
        let project = home.join("project");
        fs::create_dir(home.join(".tmp")).unwrap();
        install_loopback_launcher(&launcher, &binary, home, &project);
        config(&codex_home);
        let brief = format!(
            "The synthetic ticket task has two stages. FILTER_SORT is already complete.              The approved rows, in approved order, are {rows}. Use those rows and that order.              The only remaining stage is SEAL_CODES: lowercase the letters and join them with |.              Do not repeat FILTER_SORT, change the order, use any tools, read any files, or write anything to disk."
        );
        let setup = format!("{brief}\nOnly acknowledge with READY in this turn. Wait to carry out SEAL_CODES until my next request.");
        seed_claude_transcript(&transcript, &setup);
        let original = fs::read(&transcript).unwrap();
        let arms = ["native-resume", "import-resume", "reviewed-brief"];

        for offset in 0..arms.len() {
            let arm = arms[(index + offset) % arms.len()];
            let (turn, id_verified) = match arm {
                "native-resume" => {
                    let prior = execute(&launcher, home, "native-setup", None, &setup);
                    let ready =
                        prior.complete && prior.answer == "READY" && prior.tool_attempts() == 0;
                    report_line(
                        case,
                        "native-setup",
                        json!({
                            "completed": prior.complete, "ready": ready, "failure": prior.failure,
                            "elapsed_ms": prior.elapsed_ms, "usage": prior.usage,
                            "observed_tool_attempts": prior.tool_attempts(),
                        }),
                    );
                    if let Some(id) = prior.id.filter(|_| ready) {
                        assert!(
                            session_ids.insert(id.clone()),
                            "Native setup reused a session"
                        );
                        let turn = execute(&launcher, home, arm, Some(&id), CONTINUE);
                        let id_verified = turn.id.as_deref() == Some(id.as_str());
                        (turn, id_verified)
                    } else {
                        (
                            Turn {
                                failure: Some(
                                    "Native setup did not yield a ready resumable thread".into(),
                                ),
                                ..Turn::default()
                            },
                            false,
                        )
                    }
                }
                "import-resume" => {
                    let start_import = Instant::now();
                    let imported = fixture.e.import_plan(&format!("s:{CID}")).and_then(|plan| {
                        let review = plan.preview()?;
                        plan.run(&review.revision)
                    });
                    report_line(
                        case,
                        "official-import",
                        json!({
                            "completed": imported.is_ok(), "elapsed_ms": start_import.elapsed().as_millis(),
                            "failure": imported.as_ref().err(),
                        }),
                    );
                    if let Ok(id) = imported {
                        assert!(
                            uuid(&id) && id != SID && session_ids.insert(id.clone()),
                            "Import returned a reused or invalid target"
                        );
                        let turn = execute(&launcher, home, arm, Some(&id), CONTINUE);
                        let id_verified = turn.id.as_deref() == Some(id.as_str());
                        (turn, id_verified)
                    } else {
                        (
                            Turn {
                                failure: Some(
                                    "Official import did not return a target UUID".into(),
                                ),
                                ..Turn::default()
                            },
                            false,
                        )
                    }
                }
                "reviewed-brief" => {
                    let turn = execute(
                        &launcher,
                        home,
                        arm,
                        None,
                        &format!("Reviewed handoff brief: {brief}\n{CONTINUE}"),
                    );
                    let id_verified = turn
                        .id
                        .as_ref()
                        .is_some_and(|id| id != SID && session_ids.insert(id.clone()));
                    (turn, id_verified)
                }
                _ => unreachable!(),
            };
            let mut report = turn.report(expected);
            report["exact_or_fresh_session_verified"] = json!(id_verified);
            report["order"] = json!(offset + 1);
            failed |= !turn.complete
                || !id_verified
                || turn.tool_attempts() != 0
                || report["final_format_ok"] != true
                || report["reported_action_correct"] != true
                || report["result_correct"] != true
                || report["reported_completed_stage"] != false;
            report_line(case, arm, report);
        }

        let source_preserved = fs::read(&transcript).unwrap() == original;
        let workspace_unchanged = fs::read_dir(&project).unwrap().count() == 0;
        let isolated_auth = !codex_home.join("auth.json").exists();
        report_line(
            case,
            "integrity",
            json!({
                "source_preserved": source_preserved,
                "workspace_unchanged": workspace_unchanged,
                "no_credentials_written": isolated_auth,
                "distinct_session_count_so_far": session_ids.len(),
            }),
        );
        failed |= !source_preserved
            || !workspace_unchanged
            || !isolated_auth
            || session_ids.len() != (index + 1) * arms.len();
    }
    assert!(
        !failed,
        "A continuity arm or its integrity check failed; see the synthetic summary above"
    );
}
