use super::*;

#[cfg(not(target_os = "macos"))]
#[test]
fn other_platforms_do_not_touch_configuration() {
    let engine = Engine::default();
    assert!(review(&engine, "mcp", "tool", true).is_err());
    assert!(apply(&engine, "plugin", "test@demo", false, "").is_err());
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::{
        fs,
        io::ErrorKind,
        io::Write,
        os::unix::fs::{symlink, DirBuilderExt, OpenOptionsExt, PermissionsExt},
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };

    mod codex_readback {
        include!("extension_codex.rs");
    }
    struct Home(Engine);
    impl Home {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let mut engine = Engine::default();
            loop {
                let id = NEXT.fetch_add(1, Ordering::Relaxed);
                let scratch = std::env::temp_dir()
                    .canonicalize()
                    .unwrap()
                    .join(format!("canvas-switch-{}-{id}", std::process::id()));
                match fs::DirBuilder::new().mode(0o700).create(&scratch) {
                    Ok(()) => {
                        engine.home = scratch;
                        return Self(engine);
                    }
                    Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                    Err(e) => panic!("{e}"),
                }
            }
        }
        fn write(&self, folder: &str, body: &str) -> PathBuf {
            let root = self.0.home.join(folder);
            fs::DirBuilder::new().mode(0o700).create(&root).unwrap();
            let path = root.join("config.toml");
            let mut file = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&path)
                .unwrap();
            file.write_all(body.as_bytes()).unwrap();
            path
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0.home).unwrap()
        }
    }

    #[test]
    fn exact_plugin_and_mcp_switch_preserves_format_and_supports_inverse() {
        let home = Home::new();
        let before="# 例 enabled = false\r\n[plugins.\"site@demo\"]\r\n enabled  = false  # false\r\n[mcp_servers.\"site.test\"]\r\ncommand = 'demo'\r\nenabled=true\r\n[mcp_servers.\"site.test\".env]\r\nSECRET='sensitive-test-data'";
        let path = home.write(".codex", before);
        for (kind, name, desired, expected) in [
            (
                "plugin",
                "site@demo",
                true,
                before.replace("= false  # false", "= true  # false"),
            ),
            (
                "mcp",
                "site.test",
                false,
                before.replace("enabled=true", "enabled=false"),
            ),
        ] {
            let token = review(&home.0, kind, name, desired).unwrap();
            assert_eq!(token.len(), 64);
            assert!(token.bytes().all(|c| c.is_ascii_hexdigit()));
            assert_eq!(fs::read_to_string(&path).unwrap(), before);
            let undo = apply(&home.0, kind, name, desired, &token).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), expected);
            let log = versions(&home.0, kind, name, desired).unwrap();
            assert_eq!(log.len(), 2);
            assert_eq!(log[0].value, if desired { "enabled" } else { "disabled" });
            assert!(log
                .iter()
                .all(|v| matches!(v.value.as_str(), "enabled" | "disabled")));
            assert!(!serde_json::to_string(&log)
                .unwrap()
                .contains("sensitive-test-data"));
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(review(&home.0, kind, name, !desired).unwrap(), undo);
            assert!(apply(&home.0, kind, name, desired, &token).is_err());
            apply(&home.0, kind, name, !desired, &undo).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), before);
            assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        }
    }

    #[test]
    fn tokens_bind_to_target_name_file_and_exact_preimage() {
        let mut home = Home::new();
        let body = "[mcp_servers.a]\nenabled = true\n[mcp_servers.b]\nenabled = true\n";
        let main = home.write(".codex", body);
        let alternate = home.write("alt", body);
        let token = review(&home.0, "mcp", "a", false).unwrap();
        assert!(apply(&home.0, "mcp", "b", false, &token).is_err());
        assert!(apply(&home.0, "mcp", "a", true, &token).is_err());
        home.0.codex_home = Some(home.0.home.join("alt"));
        assert!(apply(&home.0, "mcp", "a", false, &token).is_err());
        let alt_token = review(&home.0, "mcp", "a", false).unwrap();
        let undo = apply(&home.0, "mcp", "a", false, &alt_token).unwrap();
        assert_eq!(fs::read_to_string(&main).unwrap(), body);
        let changed = format!(
            "{}# another edit\n",
            fs::read_to_string(&alternate).unwrap()
        );
        fs::write(&alternate, &changed).unwrap();
        assert!(apply(&home.0, "mcp", "a", true, &undo).is_err());
        assert_eq!(fs::read_to_string(&alternate).unwrap(), changed);
    }

    #[test]
    fn unsupported_shapes_and_private_errors_never_publish() {
        let home = Home::new();
        let path = home.write(".codex", "");
        for (kind, name, body) in [
            ("plugin", "_default", "[plugins._default]\nenabled = false"),
            ("mcp", "_default", "[mcp_servers._default]\nenabled = false"),
            (
                "mcp",
                "test",
                "[mcp_servers.test]\nenabled = false\ndisabled = true",
            ),
            (
                "mcp",
                "test",
                "[mcp_servers.test]\nurl = 'sensitive-test-data'",
            ),
            ("mcp", "test", "[mcp_servers.test]\nenabled = 'false'"),
            (
                "mcp",
                "test",
                "[mcp_servers.test]\nenabled = false\nenabled = false",
            ),
            ("mcp", "test", "[mcp_servers]\ntest.enabled = false"),
            ("mcp", "test", "[mcp_servers]\ntest = {enabled = false}"),
            ("mcp", "../test", "[mcp_servers.'../test']\nenabled = false"),
            ("plugin", "test", "[plugins.test]\nenabled = false"),
            ("arbitrary", "test", "[arbitrary.test]\nenabled = false"),
            (
                "mcp",
                "test",
                "[mcp_servers.test]\nenabled = sensitive-test-data",
            ),
        ] {
            fs::write(&path, body).unwrap();
            let error = review(&home.0, kind, name, true).unwrap_err();
            assert!(!error.contains("sensitive-test-data"));
            assert!(apply(&home.0, kind, name, true, "").is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), body);
        }
    }

    #[test]
    fn rejects_missing_links_and_unsafe_permissions() {
        let home = Home::new();
        assert!(review(&home.0, "mcp", "tool", true).is_err());
        let before = "[mcp_servers.tool]\nenabled = false";
        let path = home.write(".codex", before);
        let token = review(&home.0, "mcp", "tool", true).unwrap();
        for mode in [0o400, 0o666, 0o700] {
            fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
            assert!(apply(&home.0, "mcp", "tool", true, &token).is_err());
        }
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let other = home.0.home.join("other");
        fs::hard_link(&path, &other).unwrap();
        assert!(apply(&home.0, "mcp", "tool", true, &token).is_err());
        fs::remove_file(&path).unwrap();
        symlink(&other, &path).unwrap();
        assert!(apply(&home.0, "mcp", "tool", true, &token).is_err());
        assert_eq!(fs::read_to_string(&other).unwrap(), before);
    }
}
