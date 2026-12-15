use super::{handoff_fixture, Fixture, CID, OTHER_CID, SID};
use crate::artifact_sources::{managed_replies, observed_image, sources};
use rusqlite::params;
use serde_json::{json, Value};
use std::fs;

fn addresses(reply: &str) -> Vec<String> {
    managed_replies(vec![(reply.into(), 1)])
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
    assert!(managed_replies(vec![(text.into(), 17)])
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
    let payload = json!({"type":"agent","rawPayload":{"type":"assistant","message":{"content":"PRIVATE [website](https://test.example) [file](/tmp/item.jpg) [code](/tmp/source.ts)"}}});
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
        json!({"sampled":2,"with_links":2,"local_images":1,"local_pages":0,"local_code":1,"web_links":1,"shared":3,"write_links":0})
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

#[test]
fn code_references_require_explicit_absolute_links_and_safe_components() {
    let text = r#"[view](/tmp/非常好%20test/app/[slug].tsx) [Win](C:\Test Folder\lib.CPP)
[script](file:///C:/src/main.py) [relative](./src/foo.ts) `/tmp/prose.ts` /tmp/mention.js
```
[ignored](/tmp/fenced.rs)
```"#;
    let items = managed_replies(vec![(text.into(), 42)]);
    assert!(items.iter().all(|i| i.kind == "reference" && i.at == 42));
    assert_eq!(
        addresses(text),
        [
            "/tmp/非常好 test/app/[slug].tsx",
            "C:/Test Folder/lib.CPP",
            "C:/src/main.py"
        ]
    );
    for bad in [
        "/tmp/.context/main.ts",
        "/tmp/.git/hidden.rs",
        "/tmp/dist/bundle.js",
        "/tmp/vendor/lib.h",
        "/tmp/src/../main.rs",
        "/tmp/a%2fb.py",
        "/tmp/secrets.py",
        "/tmp/credentials.local.ts",
        "/tmp/.env.py",
        "/tmp/node_modules/dep/main.js",
        "/tmp/react.min.js",
        "/tmp/target/sub/main.rs",
        "/tmp/key%00.py",
        "/tmp/a\u{202e}.js",
        "/tmp/private_key.js",
        "/tmp/main.rs?secret=1",
        "/tmp/afile*.tsx",
        "file://server/share/a.py",
        "C:/App/NUL.ts",
        "C:/App/NUL .py",
        "C:/App/COM².ts",
        "C:/App/CONOUT$.tsx",
        r"/tmp/src\ambiguous.py",
        r"\ambiguous.py",
        "C:/AUX/main.cc",
        "//server/share/a.cc",
        "C:/foo:stream.py",
        "/tmp/foo|pipe.py",
        "C:/dir./main.c",
        "https://example.com/assets/app.js",
    ] {
        assert!(addresses(&format!("[source]({bad})")).is_empty(), "{bad}");
    }
}

#[test]
fn managed_replies_budget_code_separately_from_images_and_keep_recent_unique_links() {
    let many = |ext: &str| {
        (0..16)
            .map(|n| format!("[asset](/tmp/f{n}.{ext}) "))
            .collect::<String>()
    };
    for (first, second) in [("py", "png"), ("png", "py")] {
        let items = managed_replies(vec![
            (many(first), 30),
            (many(first), 29),
            (many(second), 28),
        ]);
        assert_eq!(items.len(), 20);
        assert_eq!(
            items.iter().filter(|i| i.address.ends_with(".py")).count(),
            8
        );
        assert_eq!(
            items.iter().filter(|i| i.address.ends_with(".png")).count(),
            12
        );
        assert!(items.iter().all(|i| i.at != 29));
    }
    let mut oversized = vec![("a".repeat(48 * 1024) + "[link](/tmp/no.js)", 15)];
    oversized.extend((0..11).map(|n| ("no files".into(), n)));
    oversized.push(("[link](/tmp/old.js)".into(), 0));
    assert!(managed_replies(oversized).is_empty());
}

#[test]
fn conductor_changes_prefer_successful_code_writes_and_ignore_reverted_or_failed_edits() {
    let f = handoff_fixture();
    let id = format!("s:{CID}");
    let insert = |n: i64, item: Value| {
        let payload =
            json!({"type":"agent","rawPayload":{"event":{"type":"item.completed","item":item}}});
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,?2,'agent',?3,?4,NULL)",
                params![
                    CID,
                    n,
                    payload.to_string(),
                    format!("2026-01-02T10:02:{n:02}Z")
                ],
            )
            .unwrap();
    };
    insert(
        1,
        json!({"type":"file_change","status":"completed","changes":[
            {"kind":"add","path":"./src/routes/[id].tsx"},
            {"kind":"update","path":"src/main.rs"},
            {"kind":"delete","path":"/tmp/removed.js"},
            {"kind":"add","path":"vendor/dependency.c"},
            {"kind":"update","path":"../outside.ts"},
            {"kind":"update","path":"src/tools.py"}
        ]}),
    );
    insert(
        2,
        json!({"type":"file_change","status":"failed","changes":[{"kind":"add","path":"/tmp/fail.ts"}]}),
    );
    insert(
        3,
        json!({"type":"command_execution","command":"echo /tmp/out.ts","aggregated_output":"[file](/tmp/raw.ts)","exit_code":0}),
    );
    let references = (0..10)
        .map(|n| format!("[link](/tmp/ref{n}.ts) "))
        .collect::<String>();
    insert(
        4,
        json!({"type":"agent_message","text":format!("[source](/tmp/example/src/main.rs) {references} [site](/tmp/site.html) [src](./src/guess.ts)")}),
    );
    let records = sources(&f.e, vec![id.clone()]).unwrap();
    let items = &records[0].items;
    assert_eq!(items.len(), 9);
    let mut outputs = items
        .iter()
        .filter(|r| r.kind == "output")
        .map(|i| i.address.as_str())
        .collect::<Vec<_>>();
    outputs.sort();
    assert_eq!(
        outputs,
        [
            "/tmp/example/src/main.rs",
            "/tmp/example/src/routes/[id].tsx",
            "/tmp/example/src/tools.py"
        ]
    );
    assert!(items
        .iter()
        .filter(|i| i.kind == "reference")
        .all(|i| i.address.starts_with("/tmp/ref") || i.address == "/tmp/site.html"));
    assert!(items.iter().any(|i| i.address == "/tmp/site.html"));
    assert!(!observed_image(&f.e, &id, outputs[0]));
    f.writer
        .execute_batch("UPDATE session_events SET reverted_at='now' WHERE session_index=1")
        .unwrap();
    let revised = sources(&f.e, vec![id]).unwrap();
    assert!(revised[0].items.iter().all(|r| r.kind == "reference"));
}

#[test]
fn claude_parent_and_child_project_successful_shared_code_without_reading_the_source() {
    let mut f = Fixture::new();
    let project = f.base.join(".claude/projects/example");
    let children = project.join(SID).join("subagents");
    fs::create_dir_all(&children).unwrap();
    let write = |path: &str, error: bool| {
        json!({
            "type":"user", "cwd":r"C:\Example Project",
            "toolUseResult":{"type":"update","filePath":path},
            "message":{"content":[{"type":"tool_result","is_error":error,"content":"PRIVATE"}]}
        })
        .to_string()
    };
    let shared = write(r"src\app.ts", false);
    fs::write(
        project.join(format!("{SID}.jsonl")),
        [shared.clone(), write("src/bad.ts", true)].join("\n"),
    )
    .unwrap();
    fs::write(
        children.join("agent-sub.jsonl"),
        [shared, write("src/lib.ts", false)].join("\n"),
    )
    .unwrap();
    let snapshot = f.e.scan(false, false);
    let ids = vec![format!("s:{CID}"), format!("s:{CID}:sub")];
    let groups = sources(&f.e, ids).unwrap();
    assert_eq!(groups.len(), 2);
    assert_eq!(groups[0].items.len(), 1);
    assert_eq!(groups[1].items.len(), 2);
    assert!(groups.iter().all(|g| g
        .items
        .iter()
        .any(|i| i.address == "C:/Example Project/src/app.ts" && i.kind == "output")));
    assert!(!serde_json::to_string(&groups).unwrap().contains("PRIVATE"));
    let summary = crate::artifact_sources::summary(&f.e, &snapshot);
    assert_eq!(summary["local_code"], 2);
    assert_eq!(summary["write_links"], 3);
    assert_eq!(summary["shared"], 1);
}

#[test]
fn codex_retains_only_the_new_source_of_a_successfully_moved_file() {
    let mut f = Fixture::new();
    let root = f.base.join(".codex/sessions/2026/02/03");
    fs::create_dir_all(&root).unwrap();
    let rows = [
        json!({"type":"session_meta","payload":{"id":OTHER_CID}}),
        json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":true,"changes":{
            "/tmp/old.py":{"type":"update","move_path":"/tmp/next.py"},
            "/tmp/deleted.ts":{"type":"delete"},
            "no-root.ts":{"type":"add"}
        }}}),
        json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":false,"changes":{"/tmp/fail.py":{"type":"add"}}}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","output":"[source](/tmp/unverified.py)"}}),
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
    let items = sources(&f.e, vec![id]).unwrap();
    assert_eq!(items[0].items.len(), 1);
    assert_eq!(items[0].items[0].address, "/tmp/next.py");
    assert_eq!(items[0].items[0].kind, "output");
}

#[test]
fn conductor_claude_sdk_records_creates_and_edits_without_parsing_text() {
    let f = handoff_fixture();
    for (n, result) in [
        json!({"filePath":"src/new.py","type":"create"}),
        json!({"filePath":"src/update.ts","structuredPatch":[{"lines":["PRIVATE"]}]}),
        json!({"filePath":"src/read.js","type":"text"}),
        json!({"filePath":"src/fail.css","type":"update","success":false}),
        json!({"filePath":"src/error.rs","type":"create","is_error":true}),
        json!({"filePath":"src/failed.ts","type":"create"}),
    ]
    .into_iter()
    .enumerate()
    {
        let payload = json!({"type":"agent","rawPayload":{
            "type":"user","tool_use_result":result,
            "message":{"content":[{"type":"tool_result","is_error":n==5,"content":"File created successfully at: /tmp/ghost.ts"}]}
        }});
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,?2,'agent',?3,?4,NULL)",
                params![CID, n + 1, payload.to_string(), "2026-01-02T10:02:00Z"],
            )
            .unwrap();
    }
    let records = sources(&f.e, vec![format!("s:{CID}")]).unwrap();
    let items = &records[0].items;
    assert_eq!(items.len(), 2);
    assert!(items.iter().all(|i| i.kind == "output"));
    assert!(items.iter().any(|i| i.address == "/tmp/example/src/new.py"));
    assert!(items
        .iter()
        .any(|i| i.address == "/tmp/example/src/update.ts"));
    assert!(!serde_json::to_string(&records).unwrap().contains("PRIVATE"));
}

#[test]
fn report_emphasis_is_not_part_of_the_preview_address() {
    assert_eq!(
        addresses("**打开 http://127.0.0.1:7312/**\n**http://localhost:1420/demo**\nhttp://localhost:1420/wild/*"),
        ["http://127.0.0.1:7312/", "http://localhost:1420/demo", "http://localhost:1420/wild/*"]
    );
}

#[test]
fn only_selected_conductor_chat_recovers_older_html_with_matching_context() {
    let f = handoff_fixture();
    let root = f.base.join("project");
    fs::create_dir_all(root.join(".context/site")).unwrap();
    fs::write(root.join(".context/site/board.html"), b"test").unwrap();
    let cwd = root.to_str().unwrap().replace('\\', "/");
    f.writer
        .execute("UPDATE workspaces SET workspace_path=?1", [&cwd])
        .unwrap();
    let rows = [
        json!({"type":"assistant","message":{"content":"View `site/board.html` or /tmp/older.png"}}),
        json!({"event":{"type":"item.completed","item":{"type":"file_change","status":"completed","changes":[{"kind":"update","path":".context/artifacts/charts/index.html"}]}}}),
        json!({"event":{"type":"item.completed","item":{"type":"file_change","status":"failed","changes":[{"kind":"add","path":"bad.html"}]}}}),
        json!({"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"open /tmp/wrong.html"}}]}}),
        json!({"type":"assistant","message":{"content":"[Site](/tmp/reverted.html)"}}),
    ];
    for (n, raw) in rows.iter().enumerate() {
        f.writer
            .execute(
                "INSERT INTO session_events VALUES(?1,?2,'agent',?3,'2026-01-02T10:02:00Z',?4)",
                params![
                    CID,
                    n,
                    json!({"type":"agent","rawPayload":raw}).to_string(),
                    (n == 4).then_some("reverted")
                ],
            )
            .unwrap();
    }
    f.writer
        .execute(
            "WITH RECURSIVE idx(n) AS (SELECT 100 UNION ALL SELECT n+1 FROM idx WHERE n<1600)
        INSERT INTO session_events SELECT ?1,n,'agent','{}','2026-01-03T10:00:00Z',NULL FROM idx",
            [CID],
        )
        .unwrap();
    let id = format!("s:{CID}");
    let other = format!("s:{OTHER_CID}");
    let focused = |which: &str| {
        crate::artifact_sources::focused_sources(&f.e, vec![id.clone(), other.clone()], Some(which))
            .unwrap()
    };
    assert!(focused(&other).iter().all(|s| s.items.is_empty()));
    let groups = focused(&id);
    assert!(groups[1].items.is_empty());
    let items = &groups[0].items;
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].kind, "output");
    assert_eq!(
        items[0].address,
        format!("{cwd}/.context/artifacts/charts/index.html")
    );
    assert_eq!(items[1].kind, "reference");
    assert_eq!(items[1].address, format!("{cwd}/.context/site/board.html"));
    fs::create_dir_all(root.join("site")).unwrap();
    fs::write(root.join("site/board.html"), b"preferred").unwrap();
    assert_eq!(
        focused(&id)[0].items[1].address,
        format!("{cwd}/site/board.html")
    );
}

fn image_report(f: &mut Fixture, cwd: &std::path::Path, text: &str) -> Vec<String> {
    let row = json!({"type":"assistant","cwd":cwd,"message":{"content":text}});
    let log = f.base.join("worker.jsonl");
    fs::write(&log, row.to_string()).unwrap();
    let id = "worker";
    f.e.files.insert(id.into(), log);
    let get = |focus| {
        crate::artifact_sources::focused_sources(&f.e, vec![id.into()], focus).unwrap()[0]
            .items
            .iter()
            .map(|item| item.address.clone())
            .collect::<Vec<_>>()
    };
    let result = get(None);
    assert_eq!(result, get(Some(id)));
    result
}

#[test]
fn worker_images_resolve_from_output_root_and_recheck_on_preview() {
    let mut f = Fixture::new();
    let context = f.base.join(".context");
    let cwd = context.join("design");
    fs::create_dir_all(cwd.join("v2")).unwrap();
    fs::create_dir_all(context.join("shots")).unwrap();
    for name in [
        "design/v2/cards.jpg",
        "shots/list-99.png",
        "design/page-01.jpg",
        "design/page-02.jpg",
        "design/page-08.jpg",
    ] {
        fs::write(context.join(name), b"sample").unwrap();
    }
    let report = "`design/v2/cards.jpg` ![same](.context/design/v2/cards.jpg)\n\
                  `shots/list-*.png` (final list in `list-99.png`)\n\
                  `page-01.jpg` to `-08.jpg`";
    let paths = image_report(&mut f, &cwd, report);
    let prefix = context.to_str().unwrap().replace('\\', "/");
    assert_eq!(
        paths,
        [
            format!("{prefix}/design/v2/cards.jpg"),
            format!("{prefix}/shots/list-99.png"),
            format!("{prefix}/design/page-01.jpg"),
            format!("{prefix}/design/page-08.jpg")
        ]
    );
    assert!(observed_image(&f.e, "worker", &paths[0]));
    fs::remove_file(cwd.join("v2/cards.jpg")).unwrap();
    assert!(!observed_image(&f.e, "worker", &paths[0]));
    assert_eq!(image_report(&mut f, &cwd, report), &paths[1..]);
}

#[test]
fn literal_image_wins_and_unrelated_or_truncated_names_are_not_guessed() {
    let mut f = Fixture::new();
    let context = f.base.join(".context");
    let cwd = context.join("team");
    fs::create_dir_all(cwd.join("team")).unwrap();
    fs::create_dir_all(context.join("other")).unwrap();
    for name in [
        "team/team/photo.jpg",
        "team/photo.jpg",
        "team/only.jpg",
        "team/card-08.jpg",
        "other/draft-9.png",
    ] {
        fs::write(context.join(name), b"sample").unwrap();
    }
    let report =
        "`team/photo.jpg` `./team/only.jpg` `…photo.jpg` `missing.png` `other/draft-9.png`\n\
                  `other/draft-*.png`\n`draft-9.png` `other/wrong-*.png` `draft-9.png`\n\
                  `card-01.jpg` and `-08.jpg` `../other/draft-9.png`";
    let paths = image_report(&mut f, &cwd, report);
    assert_eq!(
        paths,
        [cwd.join("team/photo.jpg")
            .to_str()
            .unwrap()
            .replace('\\', "/")]
    );
}

#[cfg(unix)]
#[test]
fn reported_paths_cannot_redirect_into_a_linked_directory() {
    let mut f = Fixture::new();
    let cwd = f.base.join(".context/design");
    fs::create_dir_all(&cwd).unwrap();
    fs::create_dir_all(f.base.join("outside")).unwrap();
    fs::write(f.base.join("outside/file.png"), b"sample").unwrap();
    std::os::unix::fs::symlink(f.base.join("outside"), cwd.join("linked")).unwrap();
    std::os::unix::fs::symlink(f.base.join("outside/file.png"), cwd.join("alias.png")).unwrap();
    let text = "`design/linked/file.png` `design/alias.png` `linked/file.png`";
    assert!(image_report(&mut f, &cwd, text).is_empty());
}

#[test]
fn workspace_only_image_hints_need_an_exact_file_and_stay_bounded() {
    let f = handoff_fixture();
    let root = f.base.join("project");
    fs::create_dir_all(root.join(".context/shots")).unwrap();
    fs::write(root.join(".context/shots/list-01.png"), b"sample").unwrap();
    fs::write(root.join("late.png"), b"sample").unwrap();
    let cwd = root.to_str().unwrap().replace('\\', "/");
    f.writer
        .execute("UPDATE workspaces SET workspace_path=?1", [&cwd])
        .unwrap();
    let report = format!(
        "`shots/list-*.png` then `list-01.png` {} `late.png` /tmp/record.png",
        "`absent.png` ".repeat(24)
    );
    let payload =
        json!({"type":"agent","rawPayload":{"type":"assistant","message":{"content":report}}});
    f.writer
        .execute(
            "INSERT INTO session_events VALUES(?1,1,'agent',?2,'2026-01-02T10:02:00Z',NULL)",
            params![CID, payload.to_string()],
        )
        .unwrap();
    let groups = sources(&f.e, vec![format!("s:{CID}")]).unwrap();
    let items = &groups[0].items;
    assert_eq!(items.len(), 2);
    assert_eq!(
        items[0].address,
        format!("{cwd}/.context/shots/list-01.png")
    );
    assert_eq!(items[1].address, "/tmp/record.png");
}
