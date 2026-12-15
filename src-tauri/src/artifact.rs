#[cfg(unix)]
use std::os::unix::fs::{MetadataExt, PermissionsExt};
#[cfg(any(target_os = "macos", target_os = "linux"))]
use std::process::{Command, Stdio};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::Url;

pub(crate) mod original;

#[cfg(target_os = "macos")]
mod viewer;
#[cfg(target_os = "macos")]
pub(crate) use viewer::*;

const INVALID: &str = "Enter an HTTP(S) URL without credentials or a supported absolute file path.";
const UNSAFE: &str = "Choose a supported, regular document without executable permissions or a symbolic link at its final path.";
const OPEN_FAILED: &str = "Could not open this artifact with the system viewer.";

#[derive(Debug, PartialEq, Eq)]
enum Destination {
    Web(Url),
    Document(PathBuf),
}

pub fn open(address: &str) -> Result<(), String> {
    launch(validate(address)?)
}

#[cfg(target_os = "macos")]
fn launch(destination: Destination) -> Result<(), String> {
    let mut command = Command::new("/usr/bin/open");
    match destination {
        Destination::Web(url) => command.arg("-u").arg(url.as_str()),
        Destination::Document(path) => command.arg(path),
    };
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| OPEN_FAILED)?;
    if status.success() {
        Ok(())
    } else {
        Err(OPEN_FAILED.into())
    }
}

#[cfg(target_os = "linux")]
fn launch(destination: Destination) -> Result<(), String> {
    let mut command = Command::new("/usr/bin/xdg-open");
    match destination {
        Destination::Web(url) => command.arg(url.as_str()),
        Destination::Document(path) => command.arg(path),
    };
    let mut opener = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            "The system viewer is unavailable. Install xdg-utils in your desktop session."
        })?;
    if let Some(status) = opener.try_wait().map_err(|_| OPEN_FAILED)? {
        return if status.success() {
            Ok(())
        } else {
            Err(OPEN_FAILED.into())
        };
    }
    std::thread::spawn(move || {
        let _ = opener.wait();
    });
    Ok(())
}

#[cfg(windows)]
fn launch(destination: Destination) -> Result<(), String> {
    use std::{
        ffi::{c_void, OsStr},
        os::windows::ffi::OsStrExt,
        ptr,
    };
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            window: *mut c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    let target = match destination {
        Destination::Web(url) => OsStr::new(url.as_str())
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>(),
        Destination::Document(path) => crate::platform::shell_path(&path)
            .ok_or(OPEN_FAILED)?
            .as_os_str()
            .encode_wide()
            .chain([0])
            .collect(),
    };
    let operation: Vec<_> = "open".encode_utf16().chain([0]).collect();
    // SAFETY: Both UTF-16 buffers are NUL-terminated and live for the complete call.
    let result = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            operation.as_ptr(),
            target.as_ptr(),
            ptr::null(),
            ptr::null(),
            1,
        )
    };
    if result > 32 {
        Ok(())
    } else {
        Err(OPEN_FAILED.into())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn launch(_destination: Destination) -> Result<(), String> {
    Err("Opening artifacts is unavailable on this platform.".into())
}

fn valid_text(address: &str) -> bool {
    !address.is_empty()
        && address.encode_utf16().count() <= 4096
        && !address.chars().any(char::is_control)
}

fn validate(address: &str) -> Result<Destination, &'static str> {
    if !valid_text(address) || address != address.trim() {
        return Err(INVALID);
    }
    if Path::new(address).is_absolute() {
        return document(address).map(Destination::Document);
    }
    if address.contains('\\') {
        return Err(INVALID);
    }
    let (scheme, rest) = address.split_once("://").ok_or(INVALID)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(INVALID);
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() || authority.contains('@') {
        return Err(INVALID);
    }
    let url = Url::parse(address).map_err(|_| INVALID)?;
    if url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || !valid_text(url.as_str())
    {
        return Err(INVALID);
    }
    Ok(Destination::Web(url))
}

fn supported_document(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "htm" | "html" | "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "txt" | "md"
            )
        })
}

fn safe_metadata(metadata: &fs::Metadata) -> bool {
    #[cfg(unix)]
    return metadata.is_file() && metadata.permissions().mode() & 0o111 == 0;
    #[cfg(windows)]
    return crate::platform::regular_file(metadata);
    #[cfg(not(any(unix, windows)))]
    return false;
}

fn path_error(error: io::Error) -> &'static str {
    if error.kind() == io::ErrorKind::NotFound {
        "The artifact file was not found."
    } else {
        "The artifact file could not be checked."
    }
}

fn document(address: &str) -> Result<PathBuf, &'static str> {
    checked_file(address, supported_document, safe_metadata)
}

pub(crate) fn checked_file(
    address: &str,
    supported: fn(&Path) -> bool,
    safe: fn(&fs::Metadata) -> bool,
) -> Result<PathBuf, &'static str> {
    let path = Path::new(address);
    if !valid_text(address) || address != address.trim() || !path.is_absolute() {
        return Err(INVALID);
    }
    #[cfg(windows)]
    let local_path = crate::platform::local_path(path)
        && !address.starts_with('\\')
        && !address.starts_with('/')
        && path
            .parent()
            .is_some_and(crate::platform::trusted_directory);
    #[cfg(not(windows))]
    let local_path = !address.starts_with("//") && !address.contains('\\');
    if !local_path
        || address
            .split(['/', '\\'])
            .any(|part| part == "." || part == "..")
        || !supported(path)
    {
        return Err(INVALID);
    }
    // Inspect the requested file before resolution so final symlinks are rejected.
    let original = fs::symlink_metadata(path).map_err(path_error)?;
    if !safe(&original) {
        return Err(UNSAFE);
    }

    let resolved = path.canonicalize().map_err(path_error)?;
    if !resolved.to_str().is_some_and(valid_text) || !supported(&resolved) {
        return Err(UNSAFE);
    }
    let canonical = fs::symlink_metadata(&resolved).map_err(path_error)?;
    if !safe(&canonical) {
        return Err(UNSAFE);
    }
    #[cfg(unix)]
    if (original.dev(), original.ino()) != (canonical.dev(), canonical.ino())
        || resolved.to_str().is_some_and(|path| path.contains('\\'))
    {
        return Err(UNSAFE);
    }
    #[cfg(windows)]
    if !crate::platform::same_path(path, &resolved)
        || crate::platform::open_regular(&resolved).is_err()
    {
        return Err(UNSAFE);
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::{
        os::unix::fs::symlink,
        sync::atomic::{AtomicUsize, Ordering},
    };

    #[cfg(unix)]
    struct Fixture(PathBuf);

    #[cfg(unix)]
    impl Fixture {
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "agent-canvas-artifact-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed),
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    #[cfg(unix)]
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn artifact_accepts_only_well_formed_http_and_https_destinations() {
        for address in [
            "http://localhost:1420/example?view=1#output",
            "https://[::1]:8443/",
            "HTTPS://example.com/Report%20A",
        ] {
            assert!(
                matches!(validate(address), Ok(Destination::Web(_))),
                "{address}"
            );
        }
        for address in [
            "javascript:alert(1)",
            "file:///tmp/preview.html",
            "data:text/plain,preview",
            "https://student:secret@example.com/",
            "http://@example.com/",
            "http://example.com:abc/",
            "http:///example.com/",
            "https://?example.com",
            "https:///",
            "http://example.com\\@elsewhere.test/",
            "http://example.com/x\ny",
            "https://example.com/\u{7f}",
            "https://example.com/\0",
            "https://example.com/ ",
            "--args",
        ] {
            assert!(validate(address).is_err(), "{address}");
        }
        assert!(validate(&format!("https://example.com/{}", "x".repeat(4100))).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn artifact_rejects_aliases_executables_non_documents_and_non_files() {
        let folder = Fixture::new();
        let document = folder.0.join("report with spaces.MD");
        fs::write(&document, "sample").unwrap();
        assert_eq!(
            validate(document.to_str().unwrap()).unwrap(),
            Destination::Document(document.canonicalize().unwrap()),
        );

        let executable = folder.0.join("executable.pdf");
        fs::write(&executable, "sample").unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        let alias = folder.0.join("alias.md");
        symlink(&document, &alias).unwrap();
        let bundle = folder.0.join("folder.html");
        fs::create_dir(&bundle).unwrap();
        let unsupported = folder.0.join("script.command");
        fs::write(&unsupported, "sample").unwrap();
        for path in [
            executable,
            alias,
            bundle,
            unsupported,
            folder.0.join("absent.pdf"),
        ] {
            assert!(validate(path.to_str().unwrap()).is_err(), "{path:?}");
        }

        assert!(validate(&format!("{}/./report with spaces.MD", folder.0.display())).is_err());
        assert!(validate(&format!(
            "{}/folder.html/../report with spaces.MD",
            folder.0.display()
        ))
        .is_err());
        assert!(validate("report.txt").is_err());
        assert!(validate("//tmp/report.txt").is_err());
        assert!(validate("/tmp/report\\name.md").is_err());
    }

    #[test]
    #[cfg(unix)]
    fn artifact_validates_canonical_paths_after_directory_resolution() {
        let folder = Fixture::new();
        let target = folder.0.join("resolved");
        fs::create_dir(&target).unwrap();
        let names = [
            "index.htm",
            "preview.HTML",
            "document.pdf",
            "image.png",
            "photo.jpg",
            "photo.jpeg",
            "example.webp",
            "sample.gif",
            "notes.txt",
            "README.md",
        ];
        for name in names {
            fs::write(target.join(name), "sample").unwrap();
        }
        let via = folder.0.join("directory-link");
        symlink(&target, &via).unwrap();
        for name in names {
            let path = via.join(name);
            assert_eq!(
                validate(path.to_str().unwrap()).unwrap(),
                Destination::Document(target.join(name).canonicalize().unwrap()),
            );
        }

        let unsupported_canonical = folder.0.join("hidden\nname");
        fs::create_dir(&unsupported_canonical).unwrap();
        fs::write(unsupported_canonical.join("report.md"), "sample").unwrap();
        let via = folder.0.join("regular-directory-name");
        symlink(unsupported_canonical, &via).unwrap();
        assert!(validate(via.join("report.md").to_str().unwrap()).is_err());
    }
}
// A managed reply is already available to the user in this WebView. Parse it using
// the same rules as a transcript, without granting it access to a file or viewer.
#[tauri::command]
pub(crate) fn reply_artifacts(
    replies: Vec<(String, i64)>,
) -> Vec<crate::artifact_sources::ObservedArtifact> {
    crate::artifact_sources::managed_replies(replies)
}

const PREVIEW_LIMIT: u64 = 6 * 1024 * 1024;
const IMAGE_ONLY: &str = "Preview requires a local PNG, JPEG, GIF or WebP image up to 6 MB.";

// No path-only read command. The caller has to supply a current indexed owner,
// and the actual transcript must still identify the requested address.
#[tauri::command]
pub(crate) async fn preview_artifact(
    state: tauri::State<'_, crate::Shared>,
    id: String,
    address: String,
) -> Result<tauri::ipc::Response, String> {
    crate::blocking(&state, move |engine| {
        if !valid_text(&address)
            || !Path::new(&address).is_absolute()
            || !crate::artifact_sources::observed_image(engine, &id, &address)
        {
            return Err(
                "This image is no longer in the agent's recent output. Check the original file."
                    .into(),
            );
        }
        read_preview(&address)
            .map(tauri::ipc::Response::new)
            .map_err(String::from)
    })
    .await
}

fn read_preview(address: &str) -> Result<Vec<u8>, &'static str> {
    let ext = Path::new(address)
        .extension()
        .and_then(|e| e.to_str())
        .ok_or(IMAGE_ONLY)?
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
        return Err(IMAGE_ONLY);
    }
    let bytes = read_bounded(address, IMAGE_ONLY)?;
    let matches = match ext.as_str() {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "gif" => bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"),
        "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    };
    if !matches {
        return Err(IMAGE_ONLY);
    }
    Ok(bytes)
}

fn read_bounded(address: &str, too_large: &'static str) -> Result<Vec<u8>, &'static str> {
    use std::io::Read;
    let path = document(address)?;
    #[cfg(windows)]
    let reader = crate::platform::open_regular(&path).map_err(path_error)?;
    #[cfg(unix)]
    let reader = {
        use std::os::unix::fs::OpenOptionsExt;
        let original = fs::symlink_metadata(address).map_err(path_error)?;
        #[cfg(target_os = "macos")]
        let nofollow = libc::O_NOFOLLOW_ANY;
        #[cfg(not(target_os = "macos"))]
        let nofollow = libc::O_NOFOLLOW;
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(nofollow | libc::O_NONBLOCK)
            .open(&path)
            .map_err(path_error)?;
        let checked = file.metadata().map_err(path_error)?;
        if !safe_metadata(&checked)
            || checked.nlink() != 1
            || (original.dev(), original.ino()) != (checked.dev(), checked.ino())
        {
            return Err(UNSAFE);
        }
        file
    };
    if reader.metadata().map_err(path_error)?.len() > PREVIEW_LIMIT {
        return Err(too_large);
    }
    let mut bytes = Vec::new();
    reader
        .take(PREVIEW_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(path_error)?;
    if bytes.len() as u64 > PREVIEW_LIMIT {
        return Err(too_large);
    }
    Ok(bytes)
}

#[test]
fn image_preview_accepts_only_bounded_raster_files() {
    let temp = std::env::temp_dir().canonicalize().unwrap();
    // A Windows TEMP value can use an 8.3 alias. The viewer accepts only the
    // actual disk path in ordinary drive syntax, as supplied by the UI.
    #[cfg(windows)]
    let temp = crate::platform::shell_path(&temp).unwrap();
    let base = temp.join(format!("canvas-image-check-{}", std::process::id()));
    fs::create_dir(&base).unwrap();
    let file = base.join("graphic.png");
    let path = file.to_str().unwrap();
    let png = include_bytes!("../icons/32x32.png");
    fs::write(&file, png).unwrap();
    assert_eq!(read_preview(path).unwrap(), png);
    #[cfg(windows)]
    assert_eq!(read_preview(&path.replace('\\', "/")).unwrap(), png);
    let other = base.join("graphic.jpg");
    fs::hard_link(&file, &other).unwrap();
    assert!(read_preview(path).is_err());
    fs::remove_file(other).unwrap();
    fs::write(&file, b"<html>not an image</html>").unwrap();
    assert!(read_preview(path).is_err());
    fs::write(&file, png).unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&file)
        .unwrap()
        .set_len(PREVIEW_LIMIT + 1)
        .unwrap();
    assert!(read_preview(path).is_err());
    assert!(read_preview("https://example.com/picture.png").is_err());
    fs::remove_dir_all(base).unwrap();
}
