//! Foreground viewing is separate from owner-gated thumbnail IPC. Source bytes
//! go only to the isolated native sheet. WebKit handles all web navigation.
use super::{document, read_bounded, read_preview, validate, Destination, INVALID, UNSAFE};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    path::Path,
    ptr,
    sync::mpsc,
};

const FAILED: &str = "Could not open the preview. Close any open sheet and try again.";
const LOCAL: &str = "Choose a local PNG, JPEG, GIF, WebP or UTF-8 HTML file up to 6 MiB.";
const BLOCKED: &str = "This address is reserved by the desktop app. Choose a regular web address.";

unsafe extern "C" {
    fn canvas_show_artifact(
        ns_window: *mut c_void,
        address: *const c_char,
        mime: *const c_char,
        bytes: *const u8,
        length: usize,
    ) -> bool;
}

struct Preview {
    address: String,
    mime: &'static CStr,
    bytes: Vec<u8>,
}

fn allowed_name(path: &str, image: bool) -> bool {
    // Permit static Conductor pages inside an output subdirectory.
    // Every descendant still passes the normal component checks.
    let context_page = path
        .split_once("/.context/")
        .is_some_and(|(_, tail)| tail.contains('/') && !tail.contains("/.context/"));
    !path.contains(['\\', ':', '#', '?', '*'])
        && !path
            .chars()
            .any(|c| matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        && path.strip_prefix('/').is_some_and(|tail| {
            tail.split('/').all(|name| {
                // Conductor stores screenshots in .context. Built web outputs
                // often live in dist/ or build/ even when those aren't source.
                !name.is_empty()
                    && !name.ends_with(['.', ' '])
                    && (((image || context_page) && name == ".context")
                        || matches!(
                            name.to_ascii_lowercase().as_str(),
                            "dist" | "build" | "coverage" | "target" | "deriveddata"
                        )
                        || !crate::artifact_sources::skip_code_component(name, false))
            })
        })
}

fn local(address: &str) -> Result<Preview, &'static str> {
    let suffix = Path::new(address)
        .extension()
        .and_then(|e| e.to_str())
        .ok_or(LOCAL)?;
    let mime = match suffix.to_ascii_lowercase().as_str() {
        "html" | "htm" => c"text/html",
        "png" => c"image/png",
        "jpg" | "jpeg" => c"image/jpeg",
        "gif" => c"image/gif",
        "webp" => c"image/webp",
        _ => return Err(LOCAL),
    };
    let image = mime != c"text/html";
    if !allowed_name(address, image) {
        return Err(UNSAFE);
    }
    let canonical = document(address)?;
    let resolved = canonical.to_str().ok_or(UNSAFE)?;
    if !allowed_name(resolved, image) {
        return Err(UNSAFE);
    }
    let bytes = if image {
        read_preview(resolved)?
    } else {
        let data = read_bounded(resolved, LOCAL)?;
        if data.contains(&0) || std::str::from_utf8(&data).is_err() {
            return Err(LOCAL);
        }
        data
    };
    if document(address)? != canonical {
        return Err(UNSAFE);
    }
    Ok(Preview {
        address: resolved.to_owned(),
        mime,
        bytes,
    })
}

fn prepare(address: &str) -> Result<Preview, &'static str> {
    if Path::new(address).is_absolute() {
        return local(address);
    }
    let Destination::Web(url) = validate(address)? else {
        return Err(INVALID);
    };
    let host = url.host_str().ok_or(INVALID)?.trim_end_matches('.');
    if host.is_empty()
        || matches!(host, "ipc" | "tauri")
        || host.ends_with(".localhost")
        || host.ends_with(".tauri")
        || host.ends_with(".ipc")
    {
        return Err(BLOCKED);
    }
    if url.port() == Some(0) {
        return Err(INVALID);
    }
    Ok(Preview {
        address: url.to_string(),
        mime: c"",
        bytes: Vec::new(),
    })
}

// The main UI invokes this only from its open action. A remote site in the
// sheet has no Tauri WebView, IPC bridge, owner identity or local byte API.
#[tauri::command]
pub(crate) async fn view_artifact(
    window: tauri::WebviewWindow,
    address: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(FAILED.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let preview = prepare(&address)?;
        let address = CString::new(preview.address).map_err(|_| INVALID)?;
        let (tx, rx) = mpsc::sync_channel(1);
        window
            .clone()
            .run_on_main_thread(move || {
                let opened = window.ns_window().is_ok_and(|parent| {
                    if parent.is_null() {
                        return false;
                    }
                    let data = if preview.mime.is_empty() {
                        ptr::null()
                    } else {
                        preview.bytes.as_ptr()
                    };
                    // SAFETY: The native window is obtained and used on the main
                    // thread. Both strings and the byte buffer outlive the call,
                    // and the sheet copies all input before returning.
                    unsafe {
                        canvas_show_artifact(
                            parent,
                            address.as_ptr(),
                            preview.mime.as_ptr(),
                            data,
                            preview.bytes.len(),
                        )
                    }
                });
                let _ = tx.send(opened);
            })
            .map_err(|_| FAILED)?;
        if rx.recv() == Ok(true) {
            Ok(())
        } else {
            Err(FAILED)
        }
    })
    .await
    .map_err(|_| FAILED.to_owned())?
    .map_err(String::from)
}

/// The sheet calls this on its worker queue for an explicit local reload.
/// No request is made for a URL, and no bytes are retained after callback.
///
/// # Safety
/// The caller supplies a live NUL-terminated path and a valid context for the
/// callback. The callback must copy the buffer synchronously and never unwind.
#[no_mangle]
unsafe extern "C" fn canvas_reload_artifact(
    address: *const c_char,
    context: *mut c_void,
    callback: unsafe extern "C" fn(*mut c_void, *const u8, usize),
) -> bool {
    if address.is_null() {
        return false;
    }
    std::panic::catch_unwind(|| {
        // SAFETY: address is a valid C string for the duration of this call.
        let Ok(address) = unsafe { CStr::from_ptr(address) }.to_str() else {
            return false;
        };
        let Ok(preview) = local(address) else {
            return false;
        };
        // SAFETY: the callback receives a borrowed slice valid until it returns.
        unsafe { callback(context, preview.bytes.as_ptr(), preview.bytes.len()) };
        true
    })
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::artifact::PREVIEW_LIMIT;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
        path::PathBuf,
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("canvas-viewer-{}", uuid::Uuid::new_v4().simple()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn file(&self, name: &str, bytes: &[u8]) -> String {
            let path = self.0.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, bytes).unwrap();
            path.to_str().unwrap().to_owned()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn http_navigation_is_normalized_without_loading_or_allowing_reserved_hosts() {
        for (input, expected) in [
            ("http://localhost", "http://localhost/"),
            (
                "http://127.0.0.1:4173/test?ok#item",
                "http://127.0.0.1:4173/test?ok#item",
            ),
            ("https://[::1]:8443", "https://[::1]:8443/"),
            (
                "HTTPS://EXAMPLE.TEST:443/page 1",
                "https://example.test/page%201",
            ),
        ] {
            let view = prepare(input).unwrap();
            assert_eq!(view.address, expected);
            assert!(view.bytes.is_empty() && view.mime.is_empty());
        }
        for invalid in [
            "tauri://localhost",
            "ipc://localhost",
            "javascript:alert(1)",
            "data:text/html,No",
            "//elsewhere.test/screenshot.png",
            "file:///tmp/any.html",
            "https://user:password@example.test/",
            "http://@example.test",
            "http://example.test\\bad",
            "http:///example.test",
            "http://one\ntwo",
            "http://localhost:0",
            "https://ipc.localhost/",
            "HTTP://TAURI.LOCALHOST.:8080/",
            "http://asset.localhost",
            "http://dev.localhost:1234",
            "http://%69pc%2Elocalhost",
            "https://tauri",
            "https://IPC.",
            "https://example.tauri",
            "https://foo.ipc",
        ] {
            assert!(prepare(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn local_views_preserve_utf8_and_use_canonical_raster_types() {
        let root = Fixture::new();
        let png = include_bytes!("../../icons/32x32.png");
        for (name, bytes, mime) in [
            ("dist/网页 1.HTML", "<h1>测试</h1>".as_bytes(), c"text/html"),
            ("build/index.htm", b"hello".as_slice(), c"text/html"),
            (
                ".context/site/board.html",
                b"dashboard".as_slice(),
                c"text/html",
            ),
            (
                ".context/artifacts/charts/index.html",
                b"charts".as_slice(),
                c"text/html",
            ),
            (".context/output.PNG", png.as_slice(), c"image/png"),
            ("photo.jpg", b"\xff\xd8\xff".as_slice(), c"image/jpeg"),
            ("second.JPEG", b"\xff\xd8\xff".as_slice(), c"image/jpeg"),
            ("clip.GIF", b"GIF89a".as_slice(), c"image/gif"),
            ("preview.WebP", b"RIFF0000WEBP".as_slice(), c"image/webp"),
        ] {
            let address = root.file(name, bytes);
            let view = prepare(&address).unwrap();
            assert_eq!(view.address, address);
            assert_eq!(view.mime, mime);
            assert_eq!(view.bytes, bytes);
        }
        let bounded = root.file("bounded.html", &vec![b'x'; PREVIEW_LIMIT as usize]);
        assert_eq!(prepare(&bounded).unwrap().bytes.len() as u64, PREVIEW_LIMIT);
        fs::OpenOptions::new()
            .write(true)
            .open(&bounded)
            .unwrap()
            .set_len(PREVIEW_LIMIT + 1)
            .unwrap();
        assert!(prepare(&bounded).is_err());
    }

    #[test]
    fn rejects_disguised_files_links_and_hidden_or_sensitive_sources() {
        let root = Fixture::new();
        for name in [
            "fake.png",
            "fake.gif",
            "fake.jpeg",
            "fake.webp",
            "README.md",
            "doc.pdf",
            "script.js",
            "icon.svg",
            ".context/index.html",
            ".context/secrets/report.html",
            ".context/site/.context/other/page.html",
            ".context/site/.private/page.html",
            ".hidden/page.htm",
            "credentials.html",
            "secrets/page.html",
            "PRIVATE_KEY.htm",
            "token-preview.html",
            "hidden\u{202e}.html",
            "bad#file.html",
            "x?file.html",
            "hidden\\path.html",
        ] {
            let address = root.file(name, b"<b>hello</b>");
            assert!(prepare(&address).is_err(), "{name}");
        }
        for bytes in [b"abc\x00def".as_slice(), b"\xff\xfe".as_slice()] {
            assert!(prepare(&root.file("invalid.html", bytes)).is_err());
        }
        let hidden = root.0.join(".hidden");
        let redirected = root.0.join("alias");
        symlink(&hidden, &redirected).unwrap();
        assert!(prepare(redirected.join("page.htm").to_str().unwrap()).is_err());
        let path = root.file("local.html", b"local");
        let alias = root.0.join("alias.html");
        symlink(&path, &alias).unwrap();
        assert!(prepare(alias.to_str().unwrap()).is_err());
        fs::remove_file(&alias).unwrap();
        fs::hard_link(&path, &alias).unwrap();
        assert!(prepare(&path).is_err());
        fs::remove_file(&alias).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(prepare(&path).is_err());
    }

    #[derive(Default)]
    struct Capture {
        calls: usize,
        bytes: Vec<u8>,
    }
    unsafe extern "C" fn receive(context: *mut c_void, bytes: *const u8, length: usize) {
        // SAFETY: reload() passes a live, exclusively borrowed Capture and
        // canvas_reload_artifact supplies a buffer for this synchronous call.
        let result = unsafe { &mut *context.cast::<Capture>() };
        result.calls += 1;
        result.bytes = unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec();
    }
    fn reload(address: &CStr, result: &mut Capture) -> bool {
        // SAFETY: both arguments stay alive until the synchronous call returns.
        unsafe { canvas_reload_artifact(address.as_ptr(), ptr::from_mut(result).cast(), receive) }
    }

    #[test]
    fn native_reload_rechecks_the_live_file_and_calls_back_only_on_success() {
        let root = Fixture::new();
        let path = root.file("index.html", b"before");
        let address = CString::new(path.as_str()).unwrap();
        let mut capture = Capture::default();
        assert!(reload(&address, &mut capture));
        assert_eq!(capture.calls, 1);
        assert_eq!(capture.bytes, b"before");
        fs::write(&path, b"after").unwrap();
        assert!(reload(&address, &mut capture));
        assert_eq!(capture.calls, 2);
        assert_eq!(capture.bytes, b"after");
        fs::write(&path, b"\x00").unwrap();
        assert!(!reload(&address, &mut capture));
        fs::remove_file(&path).unwrap();
        assert!(!reload(&address, &mut capture));
        symlink(root.file("elsewhere.html", b"other"), &path).unwrap();
        assert!(!reload(&address, &mut capture));
        assert!(!reload(c"https://example.test/page.html", &mut capture));
        assert!(!reload(c"bad\xff.html", &mut capture));
        assert_eq!(capture.calls, 2);
        assert_eq!(capture.bytes, b"after");
        let image = root.file("local.gif", b"GIF87a");
        let address = CString::new(image.as_str()).unwrap();
        assert!(reload(&address, &mut capture));
        fs::write(image, b"<html>").unwrap();
        assert!(!reload(&address, &mut capture));
        assert_eq!(capture.calls, 3);
        assert_eq!(capture.bytes, b"GIF87a");
    }
}
