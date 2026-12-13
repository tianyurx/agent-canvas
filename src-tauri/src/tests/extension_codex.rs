// Opt-in readback with an existing macOS Codex CLI. All config and plugin
// fixtures live under an isolated home. Never ask for credentials or call a tool.
use super::*;
use std::path::Path;
use std::process::Command;

fn readback(cli: &Path, home: &Path) -> (bool, bool) {
    let read = |args: &[&str]| {
        let output = Command::new("/usr/bin/sandbox-exec")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", home)
            .env("USERPROFILE", home)
            .env("CODEX_HOME", home.join(".codex"))
            .env("TMPDIR", home.join("tmp"))
            .env("XDG_CONFIG_HOME", home.join(".config"))
            .env("DO_NOT_TRACK", "1")
            .current_dir(home.join("project"))
            .arg("-D")
            .arg(format!("ROOT={}", home.display()))
            .arg("-p")
            .arg(
                r#"(version 1)(allow default)(deny network*)(deny file-write*)
              (allow file-write* (subpath (param "ROOT")))
              (deny file-read-data (subpath "/Users"))
              (allow file-read-data (subpath (param "ROOT")))"#,
            )
            .arg(cli)
            .args(args)
            .output()
            .expect("start isolated CLI");
        assert!(output.status.success(), "Codex rejected fixture");
        serde_json::from_slice::<serde_json::Value>(&output.stdout).expect("Codex JSON response")
    };
    let servers = read(&["mcp", "list", "--json"]);
    assert_eq!(servers.as_array().unwrap().len(), 1);
    assert!(servers[0]["name"] == "canvas_fixture");
    let plugins = read(&["plugin", "list", "-m", "sample", "--json"]);
    let installed = plugins["installed"].as_array().unwrap();
    assert_eq!(installed.len(), 1);
    assert!(
        installed[0]["name"] == "canvas-audit"
            && installed[0]["marketplaceName"] == "sample"
            && installed[0]["installed"] == true
    );
    (
        servers[0]["enabled"].as_bool().unwrap(),
        installed[0]["enabled"].as_bool().unwrap(),
    )
}

#[test]
#[ignore = "explicit CANVAS_CODEX_BIN path and macOS sandbox required"]
fn codex_cli_observes_only_the_reviewed_switch_then_restores_original_bytes() {
    let cli = std::path::PathBuf::from(std::env::var_os("CANVAS_CODEX_BIN").unwrap());
    assert!(cli.is_absolute() && cli.is_file());
    let fixture = Home::new();
    let before="[mcp_servers.canvas_fixture]\ncommand = \"/usr/bin/false\"\nenabled = false # inert\n[plugins.\"canvas-audit@sample\"]\nenabled = false\n";
    let config = fixture.write(".codex", before);
    let home = &fixture.0.home;
    for dir in [
        "tmp",
        "project",
        ".agents/plugins",
        ".codex/plugins/canvas-audit/.codex-plugin",
        ".codex/plugins/cache/sample/canvas-audit/local/.codex-plugin",
    ] {
        fs::create_dir_all(home.join(dir)).unwrap();
    }
    fs::write(home.join(".agents/plugins/marketplace.json"),r#"{"name":"sample","plugins":[{"name":"canvas-audit","source":{"source":"local","path":"./.codex/plugins/canvas-audit"},"policy":{"installation":"AVAILABLE","authentication":"ON_INSTALL"},"category":"Productivity"}]}"#).unwrap();
    for folder in ["canvas-audit", "cache/sample/canvas-audit/local"] {
        fs::write(home.join(".codex/plugins").join(folder).join(".codex-plugin/plugin.json"),r#"{"name":"canvas-audit","version":"1.0.0","description":"Empty local verification fixture."}"#).unwrap();
    }
    assert_eq!(readback(&cli, home), (false, false));
    for (kind, name, expected) in [
        ("mcp", "canvas_fixture", (true, false)),
        ("plugin", "canvas-audit@sample", (false, true)),
    ] {
        let revision = review(&fixture.0, kind, name, true).unwrap();
        let inverse = apply(&fixture.0, kind, name, true, &revision).unwrap();
        assert_eq!(readback(&cli, home), expected);
        apply(&fixture.0, kind, name, false, &inverse).unwrap();
        assert_eq!(readback(&cli, home), (false, false));
        assert_eq!(fs::read_to_string(&config).unwrap(), before);
    }
}
