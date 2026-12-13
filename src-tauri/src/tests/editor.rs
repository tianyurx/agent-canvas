use super::{Fixture, SID};
use serde_json::json;
use std::{
    fs,
    time::{Duration, SystemTime},
};

const WORKSPACE: &str = "11111111222222223333333344444444";

#[test]
fn editor_and_cli_history_are_opt_in_and_scoped_even_with_a_conductor_id() {
    let mut fixture = Fixture::new();
    fixture.e.home = fixture.base.canonicalize().unwrap();
    let code = if cfg!(target_os = "macos") {
        "Library/Application Support/Code/User"
    } else if cfg!(windows) {
        "AppData/Roaming/Code/User"
    } else {
        ".config/Code/User"
    };
    let vs = fixture.e.home.join(code).join(format!(
        "workspaceStorage/{WORKSPACE}/chatSessions/{SID}.json"
    ));
    let cli = fixture
        .e
        .home
        .join(format!(".copilot/session-state/{SID}/events.jsonl"));
    for file in [&vs, &cli] {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
    }
    let editor = json!({"version":3,"sessionId":SID,"requests":[{"message":{"text":"From editor"},"response":[{"value":"Reviewed"}]}]});
    fs::write(&vs, editor.to_string()).unwrap();
    let start = json!({"id":"12341111-1111-4111-8111-111111111111","timestamp":"2026-12-13T00:00:00Z","type":"session.start","data":{"sessionId":SID,"producer":"copilot-agent","version":1}});
    let question = json!({"id":"23452222-2222-4222-8222-222222222222","timestamp":"2026-12-13T00:00:01Z","type":"user.message","data":{"source":"user","content":"From Copilot CLI"}});
    fs::write(&cli, format!("{start}\n{question}\n")).unwrap();
    let old = SystemTime::now() - Duration::from_secs(72 * 3600);
    for file in [&vs, &cli] {
        fs::OpenOptions::new()
            .write(true)
            .open(file)
            .unwrap()
            .set_modified(old)
            .unwrap();
    }
    let e = &mut fixture.e;
    assert_eq!(e.scan_with_chat_history(false, false, true).agents.len(), 1);
    assert_eq!(e.scan(true, true).agents.len(), 1);
    let found = e.scan_with_chat_history(false, true, true);
    assert_eq!(found.agents.iter().filter(|a| a.sid == SID).count(), 3);
    assert!(found.relations.is_empty());
    let editor_id = format!("l:vscode:{WORKSPACE}:{SID}");
    let cli_id = format!("l:copilot:{SID}");
    for (id, text) in [(&editor_id, "From editor"), (&cli_id, "From Copilot CLI")] {
        assert_eq!(e.detail(id, None).unwrap().events[0].text, text);
        assert!(!e.file_owners.contains_key(&format!("agent:{id}")));
        assert!(e.destination(id).is_err());
    }
    // A different source must never inherit either detail or write access.
    fs::write(&cli, editor.to_string()).unwrap();
    assert!(e.detail(&cli_id, None).is_err());
    assert!(e.detail(&editor_id, None).is_ok());
    e.scan(false, true);
    assert!(e.detail(&editor_id, None).is_err());
    assert!(e.detail(&cli_id, None).is_err());
}

#[test]
#[ignore = "Reads only the chosen VS Code profile's existing local chat logs. Reports aggregate counts."]
fn installed_vs_code_history_counts() {
    let home = std::path::PathBuf::from(
        std::env::var_os("UAC_TEST_VSCODE_HOME").expect("Choose a profile home"),
    );
    assert!(home.is_absolute());
    let now = chrono::Utc::now().timestamp_millis();
    let since = now - 48 * 3600 * 1000;
    let rows = crate::vscode::discover(&home, 0, now);
    let mut visible = 0;
    let mut recent = 0;
    for (a, file) in &rows {
        assert_eq!(a.space, "local:vscode");
        let detail = crate::vscode::detail(&home, &a.id, file, None).unwrap();
        if !detail.events.is_empty() {
            visible += 1;
        }
        if a.updated >= since {
            recent += 1;
        }
    }
    eprintln!(
        "VS Code history count={} recent={recent} details={visible}",
        rows.len()
    );
    assert!(
        !rows.is_empty(),
        "No supported local VS Code chats in this profile"
    );
    assert_eq!(visible, rows.len());
}
