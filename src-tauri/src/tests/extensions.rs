use super::*;
use std::sync::atomic::{AtomicU64, Ordering};

struct Home(Engine);
impl Home {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let mut engine = Engine::default();
        loop {
            let index = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("canvas-extensions-{}-{index}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => {
                    engine.home = path;
                    return Self(engine);
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("{e}"),
            }
        }
    }
    fn write(&self, relative: &str, text: &str) -> PathBuf {
        let file = self.0.home.join(relative);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        file
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0.home).unwrap();
    }
}

fn status<'a>(out: &'a Inventory, label: &str) -> &'a str {
    out.sources
        .iter()
        .find(|s| s.label == label)
        .unwrap()
        .status
}

#[test]
fn workspace_keeps_project_and_local_evidence_separate_from_user_sources() {
    let home = Home::new();
    home.write(".mcp.json", r#"{"mcpServers":{"private-parent":{}}}"#);
    home.write(".agents/skills/private-parent/SKILL.md", "private-parent");
    let file = home.write(
        "project/.mcp.json",
        r#"{"mcpServers":{"docs":{"command":"private-bin","env":{"KEY":"private-key"}}}}"#,
    );
    let original = fs::read(&file).unwrap();
    home.write(
        "project/.codex/config.toml",
        r#"
        [mcp_servers.docs]
        enabled = false
        url = "https://private-site.invalid"
        [plugins."notes@studio"]
        enabled = true
        "#,
    );
    home.write(
        "project/.claude/settings.json",
        r#"{"enabledPlugins":{"notes@studio":true},
        "enabledMcpjsonServers":["private-approval"],"enableAllProjectMcpServers":true,
        "extraKnownMarketplaces":{"private-plugin":{"source":{"path":"../private-path"}}}}"#,
    );
    home.write(
        "project/.claude/settings.local.json",
        r#"{"enabledPlugins":{"notes@studio":false},
        "disabledMcpjsonServers":["docs","docs"],
        "deniedMcpServers":[{"serverName":"tracker"}]}"#,
    );
    for provider in [".codex", ".agents", ".claude"] {
        home.write(
            &format!("project/{provider}/skills/notes/SKILL.md"),
            "private-body",
        );
    }
    let out = workspace_inventory(&home.0.home.join("project"));
    assert_eq!(out.sources.len(), 7);
    assert!(out.sources.iter().all(|s| s.status == "ok"));
    assert_eq!(out.items.len(), 10);
    let ids: std::collections::HashSet<_> = out.items.iter().map(|item| &item.id).collect();
    assert_eq!(ids.len(), out.items.len());
    let has = |host, source, name, state| {
        out.items
            .iter()
            .any(|i| i.host == host && i.source == source && i.name == name && i.state == state)
    };
    assert!(has("claude", "./.mcp.json", "docs", "configured"));
    assert!(has("codex", "./.codex/config.toml", "docs", "disabled"));
    assert!(has(
        "codex",
        "./.codex/config.toml",
        "notes@studio",
        "enabled"
    ));
    assert!(has(
        "claude",
        "./.claude/settings.json",
        "notes@studio",
        "enabled"
    ));
    let local = "./.claude/settings.local.json";
    assert!(has("claude", local, "notes@studio", "disabled"));
    assert!(has("claude", local, "docs", "disabled"));
    assert!(has("claude", local, "tracker", "disabled"));
    assert!(has("shared", "./.agents/skills", "notes", "present"));
    assert!(has("codex", "./.codex/skills", "notes", "present"));
    assert!(has("claude", "./.claude/skills", "notes", "present"));
    let encoded = serde_json::to_string(&out).unwrap();
    assert!(!encoded.contains("private-"));
    assert!(!encoded.contains("project/"));
    assert_eq!(fs::read(file).unwrap(), original);
    assert!(!inventory(&home.0).items.iter().any(|i| i.name == "notes"));
}

#[test]
fn workspace_reports_incomplete_or_uninspectable_project_scopes() {
    let home = Home::new();
    home.write(".mcp.json", "not json");
    home.write(".codex/config.toml", "[unclosed");
    home.write(
        ".claude/settings.json",
        r#"{"disabledMcpjsonServers":["ok","sk-private","../private",42],
        "deniedMcpServers":[{"serverCommand":["private-command"]},
        {"serverUrl":"https://private.invalid"},{"serverName":"private-dual","serverUrl":"private"}]}"#,
    );
    let names = vec!["one"; ENTRIES + 1];
    home.write(
        ".claude/settings.local.json",
        &serde_json::json!({"disabledMcpjsonServers":names,"deniedMcpServers":[{"serverName":"late"}]}).to_string(),
    );
    let out = workspace_inventory(&home.0.home);
    assert_eq!(out.items.len(), 2);
    assert_eq!(out.items[0].name, "ok");
    assert_eq!(out.items[1].name, "one");
    assert!(!serde_json::to_string(&out).unwrap().contains("private"));
    assert_eq!(status(&out, "./.mcp.json"), "unavailable");
    assert_eq!(status(&out, "./.codex/config.toml"), "unavailable");
    assert_eq!(status(&out, "./.claude/settings.json"), "partial");
    assert_eq!(status(&out, "./.claude/settings.local.json"), "partial");
    assert_eq!(status(&out, "./.agents/skills"), "missing");
    assert!(workspace_inventory(&home.0.home.join(".."))
        .items
        .is_empty());
}

#[cfg(unix)]
#[test]
fn workspace_does_not_follow_project_links_or_read_hard_links() {
    use std::os::unix::fs::symlink;
    let home = Home::new();
    let target = home.write("outside/.mcp.json", r#"{"mcpServers":{"private":{}}}"#);
    home.write("outside/.claude/skills/private/SKILL.md", "private");
    let root = home.0.home.join("project");
    fs::create_dir_all(root.join(".codex")).unwrap();
    symlink(target, root.join(".mcp.json")).unwrap();
    symlink(home.0.home.join("outside/.claude"), root.join(".claude")).unwrap();
    fs::hard_link(
        home.write("outside/config.toml", "[mcp_servers.private]"),
        root.join(".codex/config.toml"),
    )
    .unwrap();
    let out = workspace_inventory(&root);
    assert!(out.items.is_empty());
    assert_eq!(status(&out, "./.mcp.json"), "unavailable");
    assert_eq!(status(&out, "./.codex/config.toml"), "unavailable");
    assert_eq!(status(&out, "./.claude/skills"), "unavailable");
    symlink(home.0.home.join("outside"), root.join("link")).unwrap();
    let linked = workspace_inventory(&root.join("link"));
    assert!(linked.items.is_empty());
    assert!(linked.sources.iter().all(|s| s.status == "unavailable"));
}

#[test]
fn antigravity_keeps_current_and_legacy_global_mcp_sources_distinct() {
    let home = Home::new();
    home.write(
        ".gemini/config/mcp_config.json",
        r#"{"mcpServers":{"docs":{"serverUrl":"https://private.invalid","headers":{"X":"private-key"}}}}"#,
    );
    home.write(
        ".gemini/antigravity/mcp_config.json",
        r#"{"mcpServers":{"docs":{"command":"private-command","disabled":true}}}"#,
    );
    home.write(
        ".agents/mcp_config.json",
        r#"{"mcpServers":{"project-only":{}}}"#,
    );
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 2);
    let current = &out.items[0];
    let legacy = &out.items[1];
    assert_eq!(current.source, "~/.gemini/config/mcp_config.json");
    assert_eq!(legacy.source, "~/.gemini/antigravity/mcp_config.json");
    assert_ne!(current.id, legacy.id);
    assert_eq!(current.transport, Some("remote"));
    assert_eq!(legacy.state, "disabled");
    assert!(!serde_json::to_string(&out).unwrap().contains("private"));
}

#[test]
fn reads_only_global_declarations_and_never_returns_private_configuration() {
    let mut home = Home::new();
    home.0.codex_home = Some(home.0.home.join("private-alternate"));
    home.write(
        ".codex/config.toml",
        "[plugins.private-wrong]\nenabled=true",
    );
    let config = r#"
        [mcp_servers.docs]
        url = "https://private-url.invalid/token"
        enabled = false
        [mcp_servers.docs.http_headers]
        Authorization = "private-header"
        [plugins."git@community"]
        enabled = true
    "#;
    let file = home.write("private-alternate/config.toml", config);
    home.write(".claude.json",r#"{
        "projects":{"private-project":{"mcpServers":{"private-ignored":{}}}},
        "mcpServers":{"docs":{"command":"/private-bin","args":["private-arg"],"env":{"PASSWORD":"private-env"}}}
    }"#);
    home.write(
        ".claude/settings.json",
        r#"{"enabledPlugins":{"git@community":false},"env":{"TOKEN":"private-env"}}"#,
    );
    home.write(
        ".claude/plugins/installed_plugins.json",
        r#"{"plugins":{
        "git@community":[{"scope":"user","installPath":"private-path","version":"1.2.3"}],
        "private-other":[{"scope":"project","version":"3.0"}]
    }}"#,
    );
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 5);
    let disabled = out
        .items
        .iter()
        .find(|x| x.kind == "mcp" && x.host == "codex")
        .unwrap();
    assert_eq!(
        (disabled.name.as_str(), disabled.transport, disabled.state),
        ("docs", Some("remote"), "disabled")
    );
    assert!(out
        .items
        .iter()
        .any(|x| x.host == "claude" && x.transport == Some("stdio") && x.state == "configured"));
    assert!(out
        .items
        .iter()
        .any(|x| x.host == "codex" && x.name == "git@community" && x.state == "enabled"));
    assert!(out
        .items
        .iter()
        .any(|x| x.host == "claude" && x.name == "git@community" && x.state == "disabled"));
    assert!(out.items.iter().any(|x| x.host == "claude"
        && x.name == "git@community"
        && x.state == "present"
        && x.version.as_deref() == Some("1.2.3")));
    assert!(out.items.iter().all(|v| v.fingerprint.is_none()));
    assert!(!serde_json::to_string(&out).unwrap().contains("private-"));
    assert_eq!(fs::read_to_string(file).unwrap(), config);
}

#[test]
fn cached_versions_do_not_set_enabled_state_or_follow_manifest_paths() {
    let home = Home::new();
    for v in ["0.1.0", "0.2.0"] {
        home.write(
            &format!(".codex/plugins/cache/catalog/foo/{v}/.codex-plugin/plugin.json"),
            r#"{"name":"foo","skills":"private-path","description":"private-body"}"#,
        );
    }
    home.write(
        ".codex/plugins/cache/catalog/bar/0.1.0/.codex-plugin/plugin.json",
        r#"{"name":"other"}"#,
    );
    home.write(".codex/plugins/cache/catalog/baz/0.1.0/other.json", "{}");
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 2);
    assert!(out
        .items
        .iter()
        .all(|x| x.name == "foo@catalog" && x.state == "present" && x.source.contains("cache")));
    assert_ne!(out.items[0].id, out.items[1].id);
    assert_ne!(out.items[0].version, out.items[1].version);
    assert_eq!(status(&out, "$CODEX_HOME/plugins/cache"), "partial");
    assert!(!serde_json::to_string(out.items.as_slice())
        .unwrap()
        .contains("private-"));
}

#[test]
fn compare_raw_skill_bytes_without_reading_scripts_or_hidden_folders() {
    let home = Home::new();
    home.write(".agents/skills/check/SKILL.md", "private-body\n");
    home.write(".codex/skills/.system/ignored/SKILL.md", "ignored");
    home.write(".codex/skills/check/SKILL.md", "private-body\n");
    home.write(".claude/skills/check/SKILL.md", "private-body\r\n");
    home.write(".claude/skills/check/scripts/ignored/SKILL.md", "ignored");
    home.write(".hermes/skills/code/check/SKILL.md", "private-body\n");
    home.write(".hermes/skills/code/check/scripts/helper", "private-helper");
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 4);
    let expected = digest(b"private-body\n");
    assert_eq!(
        out.items
            .iter()
            .filter(|i| i.fingerprint.as_ref() == Some(&expected))
            .count(),
        3
    );
    assert!(out
        .items
        .iter()
        .all(|i| i.kind == "skill" && i.name == "check" && i.state == "present"));
    let encoded = serde_json::to_string(&out).unwrap();
    assert!(!encoded.contains("private-"));
    assert_eq!(encoded, serde_json::to_string(&inventory(&home.0)).unwrap());
}

#[test]
fn malformed_oversized_and_untrusted_rows_are_incomplete() {
    let home = Home::new();
    home.write(".claude.json", "broken");
    home.write(
        ".agents/skills/massive/SKILL.md",
        &"a".repeat(DOCUMENT as usize + 1),
    );
    home.write(
        ".cursor/mcp.json",
        r#"{"mcpServers":{
        "https://private.invalid":{},"sk-private":{},"ghp_private":{},"a@private":{},"foo-ghp_private":{},"--help":{},
        "tool":{"type":"sse","disabled":true,"enabled":true}
    }}"#,
    );
    home.write(
        ".claude/settings.json",
        r#"{"enabledPlugins":{"foo@private.invalid":true,"../private":true}}"#,
    );
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].state, "unknown");
    assert_eq!(out.items[0].transport, Some("sse"));
    assert_eq!(status(&out, "~/.claude.json"), "unavailable");
    assert_eq!(status(&out, "$CODEX_HOME/config.toml"), "missing");
    assert_eq!(status(&out, "~/.agents/skills"), "partial");
    assert_eq!(status(&out, "~/.cursor/mcp.json"), "partial");
    assert!(!serde_json::to_string(&out).unwrap().contains("private"));
}

#[test]
fn jsonc_and_provider_specific_maps_are_scoped_and_bounded() {
    let home = Home::new();
    home.write(
        ".config/opencode/opencode.jsonc",
        "{ // ignored\n \"mcp\":{\"review\":{\"type\":\"local\",\"enabled\":true}}}",
    );
    let records: serde_json::Map<String, Value> = (0..ITEMS + 2)
        .map(|i| (format!("tool{i}"), serde_json::json!({"command":"ignored"})))
        .collect();
    home.write(
        ".copilot/mcp-config.json",
        &serde_json::json!({"mcpServers":records}).to_string(),
    );
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), ITEMS + 1);
    assert_eq!(status(&out, "~/.copilot/mcp-config.json"), "partial");
    assert!(out.items.iter().any(|i| i.host == "opencode"
        && i.name == "review"
        && i.transport == Some("stdio")
        && i.state == "enabled"));
    assert_eq!(
        out.sources.iter().map(|s| s.count).sum::<usize>(),
        out.items.len()
    );
}

#[cfg(unix)]
#[test]
fn refuses_linked_config_and_skills_at_each_level() {
    use std::os::unix::fs::symlink;
    let home = Home::new();
    let target = home.write("external/tool/SKILL.md", "private");
    let root = home.0.home.join(".agents/skills");
    fs::create_dir_all(root.join("doc")).unwrap();
    symlink(target.parent().unwrap(), root.join("tool")).unwrap();
    symlink(&target, root.join("doc/SKILL.md")).unwrap();
    symlink(home.0.home.join("external"), home.0.home.join(".claude")).unwrap();
    symlink(
        home.write("config", r#"{"mcpServers":{"private":{}}}"#),
        home.0.home.join(".claude.json"),
    )
    .unwrap();
    let out = inventory(&home.0);
    assert!(out.items.is_empty());
    assert_eq!(status(&out, "~/.agents/skills"), "partial");
    assert_eq!(status(&out, "~/.claude.json"), "unavailable");
    assert_eq!(status(&out, "~/.claude/settings.json"), "unavailable");
}

#[test]
fn cache_links_only_fixed_children_to_their_exact_plugin_release() {
    let home = Home::new();
    let base = ".codex/plugins/cache/catalog/foo";
    for v in ["1.0.0", "2.0.0"] {
        home.write(
            &format!("{base}/{v}/.codex-plugin/plugin.json"),
            r#"{"name":"foo","skills":"./private-alternate","mcpServers":"./private-mcp.json"}"#,
        );
        home.write(
            &format!("{base}/{v}/private-alternate/ignored/SKILL.md"),
            "private-body",
        );
        home.write(
            &format!("{base}/{v}/private-mcp.json"),
            r#"{"mcpServers":{"private-fake":{}}}"#,
        );
        home.write(
            &format!("{base}/{v}/skills/review/SKILL.md"),
            "private-body",
        );
        home.write(
            &format!("{base}/{v}/skills/more/ignore/SKILL.md"),
            "private-body",
        );
        home.write(&format!("{base}/{v}/.mcp.json"),
            r#"{"mcpServers":{"docs":{"command":"private-bin","args":["private-note"],"enabled":true,"disabled":false,"env":{"TOKEN":"private-token"}}}}"#);
    }
    home.write(
        &format!("{base}/3.0.0/.codex-plugin/plugin.json"),
        r#"{"name":"different"}"#,
    );
    home.write(&format!("{base}/3.0.0/skills/bad/SKILL.md"), "private");
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 6);
    let ids: std::collections::HashSet<_> = out.items.iter().map(|x| &x.id).collect();
    assert_eq!(ids.len(), 6);
    for plugin in out.items.iter().filter(|i| i.kind == "plugin") {
        assert!(plugin.parent.is_none() && plugin.version.is_some());
        let children: Vec<_> = out
            .items
            .iter()
            .filter(|i| i.parent.as_ref() == Some(&plugin.id))
            .collect();
        assert_eq!(children.len(), 2);
        assert!(children.iter().all(|c| c.host == "codex"
            && c.source == plugin.source
            && c.version.is_none()
            && c.state == "present"
            && !c.nested));
        assert!(children
            .iter()
            .any(|c| c.kind == "mcp" && c.transport == Some("stdio") && c.name == "docs"));
        assert!(children
            .iter()
            .any(|c| c.kind == "skill" && c.fingerprint.is_some() && c.name == "review"));
    }
    assert!(!serde_json::to_string(&out).unwrap().contains("private"));
}

#[test]
fn nested_claude_skills_stop_at_manifests_and_omit_resource_trees() {
    let home = Home::new();
    let root = ".claude/skills";
    for path in [
        "direct",
        "private-category/review",
        "private-area/sub/review",
        "direct/skip",
        "one/two/three/skip",
        "private-category/assets/skip",
        "references/skip",
        "other/scripts/skip",
        ".hidden/skip",
    ] {
        home.write(&format!("{root}/{path}/SKILL.md"), "private-body");
    }
    home.write(".hermes/skills/category/check/SKILL.md", "private-hermes");
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), 4);
    let nested: Vec<_> = out.items.iter().filter(|x| x.nested).collect();
    assert_eq!(nested.len(), 2);
    assert_ne!(nested[0].id, nested[1].id);
    assert!(nested
        .iter()
        .all(|x| x.host == "claude" && x.name == "review" && x.parent.is_none()));
    assert!(!serde_json::to_string(&out).unwrap().contains("private"));
}

#[test]
fn optional_cache_sources_share_parent_budget_and_leave_empty_cache_valid() {
    let home = Home::new();
    let root = ".codex/plugins/cache/catalog/foo/1.0.0";
    home.write(
        &format!("{root}/.codex-plugin/plugin.json"),
        r#"{"name":"foo"}"#,
    );
    let only = inventory(&home.0);
    assert_eq!(status(&only, "$CODEX_HOME/plugins/cache"), "ok");
    assert_eq!(only.items.len(), 1);
    let records: serde_json::Map<String, Value> = (0..ITEMS)
        .map(|i| (format!("tool{i}"), serde_json::json!({"command":"ignored"})))
        .collect();
    home.write(
        &format!("{root}/.mcp.json"),
        &serde_json::json!({"mcpServers":records}).to_string(),
    );
    let out = inventory(&home.0);
    assert_eq!(out.items.len(), ITEMS);
    assert_eq!(status(&out, "$CODEX_HOME/plugins/cache"), "partial");
    assert!(out
        .items
        .iter()
        .skip(1)
        .all(|i| i.parent.as_ref() == Some(&only.items[0].id)));
}
