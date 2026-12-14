//! A local source file is an editor argument, never an executable or an OS
//! file association. The WebView cannot supply an application path or flags.
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
};

pub(crate) fn is_code_path(path: &str) -> bool {
    static EXTENSIONS: OnceLock<HashSet<&'static str>> = OnceLock::new();
    let extensions = EXTENSIONS.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/codeExtensions.json"))
            .expect("checked source extensions")
    });
    path.rsplit_once('.').is_some_and(|(_, suffix)| {
        suffix.len() <= 12 && extensions.contains(suffix.to_ascii_lowercase().as_str())
    })
}

const INVALID_FILE: &str =
    "Choose a local source file. Check the path, file type and access permissions.";
const MISSING: &str =
    "That editor is unavailable. Refresh the list or copy the path into your editor.";
const FAILED: &str = "The editor could not be started. Open the file manually in your editor.";

fn supported(path: &Path) -> bool {
    let Some(text) = path.to_str() else {
        return false;
    };
    if !is_code_path(text)
        && !path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|v| v.eq_ignore_ascii_case("html") || v.eq_ignore_ascii_case("htm"))
    {
        return false;
    }
    path.components().all(|part| {
        let std::path::Component::Normal(part) = part else {
            return true;
        };
        let Some(s) = part.to_str() else { return false };
        if s.starts_with('.') && s != ".context"
            || s.ends_with(['.', ' '])
            || s.contains([':', '#', '?', '*', '<', '>', '"', '|'])
            || s.chars()
                .any(|ch| matches!(ch,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        {
            return false;
        }
        #[cfg(windows)]
        {
            let stem = s
                .split('.')
                .next()
                .unwrap_or("")
                .trim_end()
                .to_ascii_uppercase();
            if matches!(
                stem.as_str(),
                "CON" | "AUX" | "PRN" | "NUL" | "CONIN$" | "CONOUT$"
            ) || stem
                .strip_prefix("COM")
                .or_else(|| stem.strip_prefix("LPT"))
                .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
            {
                return false;
            }
        }
        true
    })
}

fn regular(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // The file is a data argument to a named editor even for a +x script.
        meta.is_file() && meta.nlink() == 1
    }
    #[cfg(windows)]
    {
        crate::platform::regular_file(meta)
    }
    #[cfg(not(any(unix, windows)))]
    {
        false
    }
}

fn source(address: &str) -> Result<PathBuf, &'static str> {
    let path =
        crate::artifact::checked_file(address, supported, regular).map_err(|_| INVALID_FILE)?;
    #[cfg(windows)]
    let path = crate::platform::shell_path(&path).ok_or(INVALID_FILE)?;
    Ok(path)
}

// History can outlive the file. Apply the same suffix and path checks to a
// missing leaf, plus the exclusions used when discovering source artifacts.
#[cfg(target_os = "macos")]
pub(crate) fn history_path(path: &Path) -> bool {
    let Some(address) = path.to_str() else {
        return false;
    };
    path.is_absolute()
        && address.encode_utf16().count() <= 4096
        && address.trim() == address
        && !address.contains('\\')
        && !address.contains(char::is_control)
        && address[1..].split('/').all(|part| {
            !part.is_empty() && !crate::artifact_sources::skip_code_component(part, false)
        })
        && supported(path)
        && crate::text_io::allowed_parent(path)
        && match path.symlink_metadata() {
            Ok(_) => source(address).is_ok_and(|actual| actual == path),
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        }
}

#[derive(serde::Serialize, Debug)]
pub(crate) struct Editor {
    id: &'static str,
    name: &'static str,
    #[serde(skip)]
    app: PathBuf,
}

#[cfg(target_os = "macos")]
fn installed() -> Vec<Editor> {
    // Constrain both the install location and bundle identity. Never launch
    // a path named by an agent, a preference or an environment command.
    let mut editors = Vec::new();
    let roots = [
        Path::new("/Applications"),
        Path::new("/System/Applications"),
    ];
    for (id, name, base, identifier) in [
        (
            "vscode",
            "VS Code",
            "Visual Studio Code",
            "com.microsoft.VSCode",
        ),
        (
            "cursor",
            "Cursor",
            "Cursor",
            "com.todesktop.230313mzl4w4u92",
        ),
        ("zed", "Zed", "Zed", "dev.zed.Zed"),
        (
            "sublime",
            "Sublime Text",
            "Sublime Text",
            "com.sublimetext.3",
        ),
        ("xcode", "Xcode", "Xcode", "com.apple.dt.Xcode"),
        (
            "antigravity",
            "Antigravity IDE",
            "Antigravity IDE",
            "com.google.antigravity-ide",
        ),
        ("textedit", "TextEdit", "TextEdit", "com.apple.TextEdit"),
    ] {
        let root = roots[usize::from(id == "textedit")];
        // Finder may preserve multiple versions using a numeric suffix.
        for n in 1..=9 {
            let app = root.join(if n == 1 {
                format!("{base}.app")
            } else {
                format!("{base} {n}.app")
            });
            if !fs::symlink_metadata(&app).is_ok_and(|m| m.is_dir()) {
                continue;
            }
            let info = app.join("Contents/Info.plist");
            if !fs::symlink_metadata(&info).is_ok_and(|m| m.is_file() && m.len() < 2 * 1024 * 1024)
            {
                continue;
            }
            let Ok(plist) = plist::Value::from_file(info) else {
                continue;
            };
            if plist
                .as_dictionary()
                .and_then(|d| d.get("CFBundleIdentifier"))
                .and_then(|v| v.as_string())
                == Some(identifier)
            {
                editors.push(Editor { id, name, app });
                break;
            }
        }
    }
    editors
}

#[cfg(target_os = "linux")]
fn installed() -> Vec<Editor> {
    use std::os::unix::fs::PermissionsExt;
    let mut apps = Vec::new();
    for (id, name, paths) in [
        (
            "vscode",
            "VS Code",
            &["/usr/bin/code", "/snap/bin/code"][..],
        ),
        (
            "cursor",
            "Cursor",
            &["/usr/bin/cursor", "/opt/Cursor/cursor"],
        ),
        ("zed", "Zed", &["/usr/bin/zed", "/usr/bin/zeditor"]),
        (
            "sublime",
            "Sublime Text",
            &["/usr/bin/subl", "/opt/sublime_text/sublime_text"],
        ),
        ("kate", "Kate", &["/usr/bin/kate"]),
        ("gnome", "Text Editor", &["/usr/bin/gnome-text-editor"]),
        ("gedit", "gedit", &["/usr/bin/gedit"]),
        ("mousepad", "Mousepad", &["/usr/bin/mousepad"]),
    ] {
        if let Some(app) = paths.iter().map(PathBuf::from).find(|p| {
            p.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        }) {
            apps.push(Editor { id, name, app });
        }
    }
    apps
}

#[cfg(windows)]
fn installed() -> Vec<Editor> {
    let mut apps = Vec::new();
    let dirs = [
        std::env::var_os("ProgramFiles").map(PathBuf::from),
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs")),
    ];
    let system = [std::env::var_os("SystemRoot").map(PathBuf::from)];
    for (id, name, relative) in [
        ("vscode", "VS Code", "Microsoft VS Code/Code.exe"),
        ("cursor", "Cursor", "cursor/Cursor.exe"),
        ("zed", "Zed", "Zed/Zed.exe"),
        ("sublime", "Sublime Text", "Sublime Text/sublime_text.exe"),
        ("notepadpp", "Notepad++", "Notepad++/notepad++.exe"),
        ("notepad", "Notepad", "System32/notepad.exe"),
    ] {
        let roots = if id == "notepad" {
            &system[..]
        } else {
            &dirs[..]
        };
        if let Some(app) = roots.iter().flatten().map(|r| r.join(relative)).find(|p| {
            p.parent().is_some_and(crate::platform::trusted_directory)
                && fs::symlink_metadata(p).is_ok_and(|m| crate::platform::regular_file(&m))
        }) {
            apps.push(Editor { id, name, app });
        }
    }
    apps
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn installed() -> Vec<Editor> {
    Vec::new()
}

fn prepare(address: &str, editor: &str, apps: Vec<Editor>) -> Result<Command, &'static str> {
    let chosen = apps.into_iter().find(|e| e.id == editor).ok_or(MISSING)?;
    let file = source(address)?;
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("/usr/bin/open");
        c.arg("-a").arg(chosen.app);
        c
    };
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new(chosen.app);
    cmd.arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(cmd)
}

fn launch(mut cmd: Command) -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    {
        if !cmd.status().is_ok_and(|s| s.success()) {
            return Err(FAILED);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut child = cmd.spawn().map_err(|_| FAILED)?;
        std::thread::sleep(std::time::Duration::from_millis(100));
        match child.try_wait() {
            Ok(Some(s)) if s.success() => {}
            Ok(None) => {
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
            }
            _ => return Err(FAILED),
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn code_editors() -> Result<Vec<Editor>, String> {
    tauri::async_runtime::spawn_blocking(installed)
        .await
        .map_err(|_| MISSING.to_string())
}
#[tauri::command]
pub(crate) async fn edit_source(
    app: tauri::AppHandle,
    address: String,
    editor: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let command = prepare(&address, &editor, installed())?;
        #[cfg(target_os = "macos")]
        {
            if command.get_args().last() != Some(std::ffi::OsStr::new(&address)) {
                return Err(INVALID_FILE.to_string());
            }
            crate::code_history::checkpoint(&app, &address)?;
        }
        #[cfg(not(target_os = "macos"))]
        drop(app);
        launch(command).map_err(String::from)
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .join(format!("Canvas editors {}", uuid::Uuid::new_v4().simple()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn file(&self, name: &str) -> PathBuf {
            let path = self.0.join(name);
            fs::write(&path, "// test fixture").unwrap();
            path
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn fake() -> Vec<Editor> {
        vec![Editor {
            id: "example",
            name: "Example",
            app: PathBuf::from("/application path/editor"),
        }]
    }

    #[test]
    fn only_a_known_editor_can_receive_a_single_regular_source_argument() {
        let f = Fixture::new();
        let path = f.file("test & $(example) [id].tsx");
        let file = path.to_str().unwrap();
        assert!(crate::artifact::open("not-a-local-source.ts").is_err());
        assert!(prepare(file, "/bin/sh", fake()).is_err());
        assert!(prepare(file, "example --another-option", fake()).is_err());
        let command = prepare(file, "example", fake()).unwrap();
        let safe = source(file).unwrap();
        let args: Vec<_> = command.get_args().collect();
        #[cfg(target_os = "macos")]
        {
            assert_eq!(command.get_program(), "/usr/bin/open");
            assert_eq!(
                args,
                vec![
                    std::ffi::OsStr::new("-a"),
                    Path::new("/application path/editor").as_os_str(),
                    safe.as_os_str()
                ]
            );
        }
        #[cfg(not(target_os = "macos"))]
        {
            assert_eq!(command.get_program(), "/application path/editor");
            assert_eq!(args, vec![safe.as_os_str()]);
        }
        assert!(!serde_json::to_string(&fake())
            .unwrap()
            .contains("application path"));
        for name in [
            "hello.PY",
            "page.html",
            "组件.vue",
            "lib.rs",
            "style.css",
            "worker.js",
            "main.cpp",
            "run.sh",
        ] {
            assert!(source(f.file(name).to_str().unwrap()).is_ok(), "{name}");
        }
    }
    #[test]
    fn reject_untrusted_sources_and_disappearing_editors() {
        let f = Fixture::new();
        for name in [
            "driver.exe",
            "image.png",
            "patch.cmd",
            "credentials.env",
            "sample.py.txt",
            "x\u{202e}fdp.ts",
            ".secret.js",
            "side#effect.rs",
        ] {
            assert!(source(f.file(name).to_str().unwrap()).is_err(), "{name}");
        }
        let path = f.file("temp.py");
        assert!(prepare(path.to_str().unwrap(), "example", vec![]).is_err());
        assert!(source(
            f.0.join("..")
                .join(f.0.file_name().unwrap())
                .join("temp.py")
                .to_str()
                .unwrap()
        )
        .is_err());
        for name in [
            "https://host/src/index.js",
            "file:///foo/bar.rs",
            "index.ts",
            "//host/x.sh",
            "C:/test.py:alt.js",
        ] {
            assert!(source(name).is_err());
        }
        let alias = f.0.join("alias.py");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&path, &alias).unwrap();
            assert!(source(alias.to_str().unwrap()).is_err());
            fs::remove_file(&alias).unwrap();
        }
        fs::hard_link(&path, &alias).unwrap();
        assert!(source(alias.to_str().unwrap()).is_err());
        fs::remove_file(&path).unwrap();
        assert!(source(path.to_str().unwrap()).is_err());
        fs::create_dir(&path).unwrap();
        assert!(source(path.to_str().unwrap()).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn executable_script_only_goes_to_an_explicit_editor() {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::new();
        let path = f.file("script.sh");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        let address = path.to_str().unwrap();
        assert!(crate::artifact::open(address).is_err());
        assert!(prepare(address, "example", fake()).is_ok());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn edit_claimed_source_with_a_local_batch_editor() {
        // Test-only, noninteractive Vim. Exercise the exact file argument
        // produced by the editor bridge with a name requiring quoting in a shell.
        let f = Fixture::new();
        let path = f.file("Canvas [test] & editor.ts");
        let prepared = prepare(path.to_str().unwrap(), "example", fake()).unwrap();
        let status = Command::new("/usr/bin/vim")
            .args([
                "-Nu",
                "NONE",
                "-i",
                "NONE",
                "--noplugin",
                "-n",
                "-es",
                "-c",
                "set nomodeline",
                "-c",
                "call setline(1, '// edited')",
                "-c",
                "wq",
                "--",
            ])
            .arg(prepared.get_args().last().unwrap())
            .stdin(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        assert_eq!(fs::read_to_string(path).unwrap().trim(), "// edited");
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Interactive macOS edit check on a disposable file"]
    fn save_a_fixture_with_textedit() {
        let f = Fixture::new();
        let path = f.file("Canvas editor check.ts");
        launch(prepare(path.to_str().unwrap(), "textedit", installed()).unwrap()).unwrap();
        println!("Save the fixture with the text '// edited' and close its window.");
        for _ in 0..180 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            if fs::read_to_string(&path).is_ok_and(|s| s.trim() == "// edited") {
                return;
            }
        }
        panic!("No verified edit");
    }
}
