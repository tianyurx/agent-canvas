use super::{handoff_fixture, Fixture, CID, OTHER_CID, SID};
use crate::artifact_sources::{observed_image, reply_artifacts, sources};
use rusqlite::params;
use serde_json::{json, Value};
use std::fs;

fn addresses(reply: &str) -> Vec<String> {
    reply_artifacts(reply, 1)
        .into_iter()
        .map(|i| i.address)
        .collect()
}

#[test]
fn markdown_references_preserve_names_and_normalize_web_urls() {
    let text = r#"页面预览：[完成](https://SHIP.Example:443/demo)。
![成品](/Users/我的 文件/first%20image.PNG) · [本地网页](file:///tmp/site%20one/index.html)
`C:\Test Folder\preview.webp`，http://127.0.0.1:5000；https://demo.pages.dev。
http://localhost:8000/ https://cdn.example/logo.jpg
![重复](/Users/我的 文件/first image.PNG)"#;
    assert_eq!(
        addresses(text),
        [
            "https://ship.example/demo",
            "/Users/我的 文件/first image.PNG",
            "/tmp/site one/index.html",
            "C:/Test Folder/preview.webp",
            "http://127.0.0.1:5000/",
            "https://demo.pages.dev/",
            "http://localhost:8000/",
            "https://cdn.example/logo.jpg"
        ]
    );
    assert!(reply_artifacts(text, 17)
        .iter()
        .all(|a| a.kind == "reference" && a.at == 17));
}

#[test]
fn no_secret_links_unrelated_docs_or_untrusted_destinations() {
    for value in [
        "Preview https://name:pw@host.invalid",
        "https://localhost:9000/private?key=123",
        "[Preview](https://ship.example/#token=private)",
        "[Live](https://ship.example/login/123)",
        "[Website](https://github.com/example/repo)",
        "https://docs.example/deploy.html https://example.com/docs/a.png",
        "https://example.com/research",
        "```sh\nopen /tmp/demo.png\n```",
        "![s](file://host/share/a.png) [X](//host/share/a.png)",
        "[Image](./relative.png) [secret](/tmp/.private/a.png) /tmp/x/../secret.png",
        "![Invalid](/tmp/a%00b.png) /tmp/invalid%2Ffoo.png",
        "`/tmp/preview.exe` /tmp/index.md /tmp/image.svg data:image/png;base64,AAAA",
    ] {
        assert!(addresses(value).is_empty(), "{value}");
    }
}

#[test]
fn navigation_only_emits_unique_recent_bounded_items() {
    let mut f = Fixture::new();
    let project = f.base.join(".claude/projects/sample");
    fs::create_dir_all(&project).unwrap();
    let path = project.join(format!("{SID}.jsonl"));
    let record = |n| {
        json!({"type":"assistant","message":{"content":format!("![sample](/tmp/image{n}.png)")}})
            .to_string()
    };
    let mut rows = (0..25).map(record).collect::<Vec<_>>();
    rows.push(record(24));
    fs::write(path, rows.join("\n")).unwrap();
    let snapshot = f.e.scan(false, false);
    assert_eq!(
        serde_json::to_value(&snapshot).unwrap()["artifactDiscovery"],
        true
    );
    let id = format!("s:{CID}");
    assert!(sources(&f.e, vec![id.clone(); 7]).is_err());
    let groups = sources(&f.e, vec![id.clone(), id.clone(), "not-indexed".into()]).unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].id, id);
    assert_eq!(groups[0].items.len(), 12);
    assert_eq!(groups[0].items[0].address, "/tmp/image24.png");
    assert_eq!(groups[0].items[11].address, "/tmp/image13.png");
    assert!(!observed_image(&f.e, &id, "/tmp/image1.png"));
}

#[test]
fn conductor_file_changes_are_indexed_per_owner_and_rechecked_on_preview() {
    let f = handoff_fixture();
    let id = format!("s:{CID}");
    let other = format!("s:{OTHER_CID}");
    let insert = |n: i64, item: Value| {
        let content =
            json!({"type":"agent","rawPayload":{"event":{"type":"item.completed","item":item}}});
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,?2,'agent',?3,?4,NULL)",
                params![
                    CID,
                    n,
                    content.to_string(),
                    format!("2026-01-02T10:02:{n:02}Z")
                ],
            )
            .unwrap();
    };
    insert(
        1,
        json!({"type":"file_change","status":"completed","changes":[
            {"kind":"update","path":"/tmp/page.html"},{"kind":"add","path":"/tmp/art.png"},
            {"kind":"delete","path":"/tmp/removed.png"},{"kind":"add","path":"relative.png"}
        ]}),
    );
    insert(
        2,
        json!({"type":"file_change","status":"failed","changes":[{"kind":"add","path":"/tmp/fail.png"}]}),
    );
    insert(
        3,
        json!({"type":"command_execution","command":"echo /tmp/tool.png","aggregated_output":"http://localhost:8080","exit_code":0}),
    );
    insert(
        4,
        json!({"type":"agent_message","text":"[Website](https://canvas.example) [Image](/tmp/art.png)"}),
    );
    insert(
        5,
        json!({"type":"agent_message","status":"failed","text":"[Bad](/tmp/bad.png)"}),
    );
    let groups = sources(&f.e, vec![id.clone(), other.clone()]).unwrap();
    let items = &groups[0].items;
    assert!(groups[1].items.is_empty());
    assert_eq!(items.len(), 4);
    assert_eq!(items[0].address, "https://canvas.example/");
    assert_eq!(items[0].kind, "reference");
    assert_eq!(items[1].address, "/tmp/art.png");
    assert_eq!(items[1].kind, "output");
    assert_eq!(items[1].at + 3000, items[0].at);
    assert_eq!(items[2].address, "/tmp/page.html");
    assert_eq!(items[3].address, "/tmp/example/relative.png");
    assert!(observed_image(&f.e, &id, "/tmp/art.png"));
    assert!(!observed_image(&f.e, &other, "/tmp/art.png"));
    assert!(!observed_image(&f.e, &id, "/tmp/page.html"));
    f.writer
        .execute_batch("UPDATE session_events SET reverted_at='now'")
        .unwrap();
    assert!(!observed_image(&f.e, &id, "/tmp/art.png"));
}

#[test]
fn claude_uses_only_its_reported_cwd_and_successful_structured_writes() {
    let mut f = Fixture::new();
    let project = f.base.join(".claude/projects/sample");
    fs::create_dir_all(&project).unwrap();
    let path = project.join(format!("{SID}.jsonl"));
    let rows = [
        json!({"type":"user","message":{"content":"See /tmp/input.png"}}),
        json!({"type":"user","toolUseResult":{"type":"create","filePath":"/tmp/written.png"},"message":{"content":[{"type":"tool_result","content":"success"}]}}),
        json!({"type":"user","toolUseResult":{"type":"create","filePath":"/tmp/bad.png"},"message":{"content":[{"type":"tool_result","is_error":true,"content":"failure"}]}}),
        json!({"type":"assistant","cwd":"/tmp/my project","message":{"content":"[Site](./dist/index.html) [invalid](../not-ours.png)"}}),
    ];
    fs::write(
        path,
        rows.iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n"),
    )
    .unwrap();
    f.e.scan(false, false);
    let id = format!("s:{CID}");
    let wire = serde_json::to_string(&f.e.detail(&id, None).unwrap()).unwrap();
    assert!(!wire.contains("my project") && !wire.contains("written.png"));
    let groups = sources(&f.e, vec![id]).unwrap();
    let items = &groups[0].items;
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].address, "/tmp/my project/dist/index.html");
    assert_eq!(items[1].address, "/tmp/written.png");
    assert_eq!(items[1].kind, "output");
}

#[test]
fn standalone_codex_ignores_failed_patches_and_raw_tool_traffic() {
    let mut f = Fixture::new();
    let root = f.base.join(".codex/sessions/2026/02/03");
    fs::create_dir_all(&root).unwrap();
    let rows = [
        json!({"type":"session_meta","payload":{"id":OTHER_CID}}),
        json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":true,"changes":{
            "/tmp/old.html":{"type":"update","move_path":"/tmp/next.html"},
            "/tmp/removed.png":{"type":"delete"}
        }}}),
        json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":false,"changes":{"/tmp/bad.png":{"type":"add"}}}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","output":"/tmp/tool.png"}}),
        json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"http://localhost:4173"}]}}),
    ];
    fs::write(
        root.join("rollout-synthetic.jsonl"),
        rows.iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n"),
    )
    .unwrap();
    let snapshot = f.e.scan(false, true);
    let id = snapshot
        .agents
        .iter()
        .find(|a| a.sid == OTHER_CID)
        .unwrap()
        .id
        .clone();
    let rows = sources(&f.e, vec![id.clone()]).unwrap();
    assert_eq!(rows[0].items.len(), 2);
    assert_eq!(rows[0].items[0].address, "http://localhost:4173/");
    assert_eq!(rows[0].items[1].address, "/tmp/next.html");
    assert_eq!(rows[0].items[1].kind, "output");
    f.e.scan(false, false);
    assert!(sources(&f.e, vec![id]).unwrap().is_empty());
}

#[test]
fn diagnostics_count_shared_artifacts_without_returning_transcript_or_addresses() {
    let mut f = handoff_fixture();
    let payload = json!({"type":"agent","rawPayload":{"type":"assistant","message":{"content":"PRIVATE [website](https://test.example) [file](/tmp/item.jpg)"}}});
    for cid in [CID, OTHER_CID] {
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,1,'agent',?2,'2026-01-02T10:02:00Z',NULL)",
                params![cid, payload.to_string()],
            )
            .unwrap();
    }
    let snapshot = f.e.scan(false, false);
    let report = crate::artifact_sources::summary(&f.e, &snapshot);
    assert_eq!(
        report,
        json!({"sampled":2,"with_links":2,"local_images":1,"local_pages":0,"web_links":1,"shared":2,"write_links":0})
    );
}

#[test]
fn image_filenames_with_parentheses_keep_their_original_path_and_drop_the_title() {
    let text = r#"![Shot](</Users/me/Shot (3).png> "Release screenshot") [Website](https://example.com/build(3) 'preview') ![error](/tmp/image.png?auth=test)"#;
    assert_eq!(
        addresses(text),
        ["/Users/me/Shot (3).png", "https://example.com/build(3)"]
    );
}
#[test]
fn conductor_resolves_context_in_its_workspace_and_ignores_other_hidden_paths() {
    let f = handoff_fixture();
    let payload = json!({"type":"agent","rawPayload":{"type":"assistant","message":{"content":
     "![Shot](.context/previews/My%20image.png) [Web](./site/index.html) [Bad](.git/private.png) [Pattern](.context/shots/*.jpg) [Outside](../older.png)"}}});
    f.writer
        .execute(
            "INSERT INTO session_events VALUES(?1,1,'agent',?2,'2026-01-02T10:02:00Z',NULL)",
            params![CID, payload.to_string()],
        )
        .unwrap();
    let id = format!("s:{CID}");
    let groups = sources(&f.e, vec![id.clone()]).unwrap();
    let paths = groups[0]
        .items
        .iter()
        .map(|item| item.address.as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        paths,
        [
            "/tmp/example/.context/previews/My image.png",
            "/tmp/example/site/index.html"
        ]
    );
    assert!(observed_image(&f.e, &id, paths[0]));
    f.writer
        .execute("UPDATE workspaces SET workspace_path='/tmp/other'", [])
        .unwrap();
    assert!(!observed_image(&f.e, &id, paths[0]));
}
