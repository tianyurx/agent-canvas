//! One short-lived loopback callback for the Canvas account. The browser visits
//! Supabase Auth, which handles Google, and only a PKCE code returns through IPC.
use std::{
    io::{ErrorKind, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::Url;
use uuid::Uuid;

const DISABLED: &str = "Google sign-in is unavailable in this build.";
const INVALID: &str = "Invalid Canvas sign-in request.";
const FAILED: &str = "Could not open the Canvas sign-in flow.";
const CANCELED: &str = "Canvas sign-in canceled.";
const TIMEOUT: &str = "Canvas sign-in timed out.";
const DECLINED: &str = "Google sign-in was not completed.";
const POLL: Duration = Duration::from_millis(40);
const LIFETIME: Duration = Duration::from_secs(120);

fn project(enabled: Option<&str>, origin: Option<&str>) -> Result<Url, &'static str> {
    if enabled != Some("1") {
        return Err(DISABLED);
    }
    let origin = origin.ok_or(DISABLED)?;
    // Keep this exact origin in sync with validCloudConfig in profileCloud.ts.
    if origin == "https://canvas.playrill.app" {
        return Url::parse(origin).map_err(|_| DISABLED);
    }
    let name = origin
        .strip_prefix("https://")
        .and_then(|s| s.strip_suffix(".supabase.co"))
        .ok_or(DISABLED)?;
    if !(2..=63).contains(&name.len())
        || name.starts_with('-')
        || name.ends_with('-')
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(DISABLED);
    }
    Url::parse(origin).map_err(|_| DISABLED)
}

fn valid_attempt(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn authorize(mut url: Url, challenge: &str, host: &str, path: &str) -> Result<Url, &'static str> {
    if challenge.len() != 43
        || !challenge
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Err(INVALID);
    }
    url.set_path("/auth/v1/authorize");
    url.query_pairs_mut()
        .append_pair("provider", "google")
        .append_pair("redirect_to", &format!("http://{host}{path}"))
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "s256");
    Ok(url)
}

#[derive(Default)]
struct Slot {
    closing: bool,
    // A synchronous cancel may run before Tauri schedules the pending async
    // sign-in. Retain that one attempt ID so it cannot open a browser later.
    canceled: Option<String>,
    active: Option<(String, Arc<AtomicBool>)>,
}

static SLOT: Mutex<Slot> = Mutex::new(Slot {
    closing: false,
    canceled: None,
    active: None,
});

struct Pending<'a> {
    owner: &'a Mutex<Slot>,
    stop: Arc<AtomicBool>,
}

impl<'a> Pending<'a> {
    fn begin(owner: &'a Mutex<Slot>, attempt: String) -> Result<Self, &'static str> {
        if !valid_attempt(&attempt) {
            return Err(INVALID);
        }
        let mut slot = owner.lock().map_err(|_| FAILED)?;
        if slot.closing || slot.canceled.as_ref() == Some(&attempt) {
            return Err(CANCELED);
        }
        if slot.active.is_some() {
            return Err("A Canvas sign-in is already in progress.");
        }
        let stop = Arc::new(AtomicBool::new(false));
        slot.active = Some((attempt, stop.clone()));
        Ok(Self { owner, stop })
    }
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.owner.lock() {
            slot.active = None;
        }
    }
}

fn stop(owner: &Mutex<Slot>, attempt: Option<&str>) -> bool {
    let Ok(mut slot) = owner.lock() else {
        return false;
    };
    match attempt {
        Some(id) => slot.canceled = Some(id.to_owned()),
        None => slot.closing = true,
    }
    if let Some((id, stop)) = &slot.active {
        if attempt.is_none_or(|a| a == id) {
            stop.store(true, Ordering::Release);
            return true;
        }
    }
    false
}

pub(crate) fn shutdown() {
    stop(&SLOT, None);
}

#[tauri::command]
pub(crate) fn canvas_google_cancel(window: tauri::WebviewWindow, attempt: String) -> bool {
    window.label() == "main" && valid_attempt(&attempt) && stop(&SLOT, Some(&attempt))
}

#[tauri::command]
pub(crate) async fn canvas_google_sign_in(
    window: tauri::WebviewWindow,
    attempt: String,
    challenge: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err(DISABLED.into());
    }
    let root = project(
        option_env!("CANVAS_GOOGLE_LOGIN"),
        option_env!("CANVAS_SUPABASE_URL"),
    )?;
    let pending = Pending::begin(&SLOT, attempt)?;
    tauri::async_runtime::spawn_blocking(move || {
        run(
            root,
            &challenge,
            &pending.stop,
            LIFETIME,
            crate::artifact::open,
        )
        .map_err(str::to_owned)
    })
    .await
    .map_err(|_| FAILED.to_owned())?
}

// Ignore unrelated requests without consuming the active attempt. Match the
// original path literally rather than normalizing dot segments or escapes.
fn callback<'a>(request: &'a str, host: &str, path: &str) -> Option<Result<&'a str, &'static str>> {
    let mut lines = request.split("\r\n");
    let target = lines
        .next()?
        .strip_prefix("GET ")?
        .strip_suffix(" HTTP/1.1")?;
    let (actual, query) = target.split_once('?')?;
    if actual != path || !query.bytes().all(|b| b.is_ascii_graphic()) {
        return None;
    }
    let mut seen = false;
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if name.is_empty()
            || value.bytes().any(|b| b.is_ascii_control() && b != b'\t')
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return None;
        }
        if name.eq_ignore_ascii_case("host") {
            if seen || value.trim_ascii() != host {
                return None;
            }
            seen = true;
        }
        if name.eq_ignore_ascii_case("transfer-encoding")
            || (name.eq_ignore_ascii_case("content-length") && value.trim_ascii() != "0")
        {
            return None;
        }
    }
    if !seen {
        return None;
    }
    if query.starts_with("error=") || query.starts_with("error_code=") {
        return Some(Err(DECLINED));
    }
    let code = query.strip_prefix("code=")?;
    if code.len() != 36
        || Uuid::parse_str(code).ok()?.hyphenated().to_string() != code.to_ascii_lowercase()
    {
        return None;
    }
    Some(Ok(code))
}

fn interrupted(stop: &AtomicBool, until: Instant) -> Result<(), &'static str> {
    if stop.load(Ordering::Acquire) {
        Err(CANCELED)
    } else if Instant::now() >= until {
        Err(TIMEOUT)
    } else {
        Ok(())
    }
}

// Bound both the bytes and wall time of an individual request. An idle
// speculative browser connection cannot keep the listener alive past expiry.
fn receive(
    socket: &mut TcpStream,
    host: &str,
    path: &str,
    stop: &AtomicBool,
    until: Instant,
) -> Option<Result<String, &'static str>> {
    socket.set_nonblocking(false).ok()?;
    socket.set_read_timeout(Some(POLL)).ok()?;
    let deadline = until.min(Instant::now() + Duration::from_secs(1));
    let mut buffer = [0; 16 * 1024];
    let mut len = 0;
    while len < buffer.len() && interrupted(stop, deadline).is_ok() {
        match socket.read(&mut buffer[len..]) {
            Ok(0) => return None,
            Ok(n) => len += n,
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                ) =>
            {
                continue
            }
            Err(_) => return None,
        }
        if let Some(data) = buffer[..len].strip_suffix(b"\r\n\r\n") {
            return callback(std::str::from_utf8(data).ok()?, host, path)
                .map(|r| r.map(str::to_owned));
        }
    }
    None
}

fn reply(socket: &mut TcpStream, matched: bool) {
    let (status, message) = if matched {
        (
            "200 OK",
            "Return to Agent Canvas to check your sign-in. You can close this tab.",
        )
    } else {
        ("400 Bad Request", "Invalid sign-in callback.")
    };
    if socket.set_write_timeout(Some(POLL)).is_ok() {
        let length = message.len();
        let response = format!(
            "HTTP/1.1 {status}\r\n\
            Content-Type: text/plain; charset=utf-8\r\nContent-Length: {length}\r\n\
            Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
            Content-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\n\
            Connection: close\r\n\r\n{message}"
        );
        let _ = socket.write_all(response.as_bytes());
    }
}

fn run(
    root: Url,
    challenge: &str,
    stop: &Arc<AtomicBool>,
    timeout: Duration,
    open: impl FnOnce(&str) -> Result<(), String> + Send + 'static,
) -> Result<String, &'static str> {
    let until = Instant::now() + timeout;
    interrupted(stop, until)?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| FAILED)?;
    listener.set_nonblocking(true).map_err(|_| FAILED)?;
    let host = listener.local_addr().map_err(|_| FAILED)?.to_string();
    let path = format!("/canvas/{}", Uuid::new_v4().simple());
    let url = authorize(root, challenge, &host, &path)?;
    // Launching a browser through the OS can block. The worker never owns a
    // socket, so cancellation and expiry still close the listener promptly.
    let (tx, rx) = mpsc::channel();
    let canceled = Arc::clone(stop);
    thread::Builder::new()
        .spawn(move || {
            if interrupted(&canceled, until).is_ok() {
                let _ = tx.send(open(url.as_str()).is_ok());
            }
        })
        .map_err(|_| FAILED)?;
    let mut opened = false;
    loop {
        interrupted(stop, until)?;
        if !opened {
            match rx.try_recv() {
                Ok(true) => opened = true,
                Err(mpsc::TryRecvError::Empty) => {}
                _ => return Err(FAILED),
            }
        }
        match listener.accept() {
            Ok((mut stream, peer)) if peer.ip().is_loopback() => {
                let result = receive(&mut stream, &host, &path, stop, until);
                // A stalled browser may still be connected when the attempt
                // ends. Close it without sending a stale callback response.
                interrupted(stop, until)?;
                reply(&mut stream, result.is_some());
                if let Some(result) = result {
                    interrupted(stop, until)?;
                    return result;
                }
            }
            Ok(_) => continue,
            Err(e) if e.kind() == ErrorKind::WouldBlock => thread::sleep(POLL),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => return Err(FAILED),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PROJECT: &str = "https://canvas-fixture.supabase.co";
    const CHALLENGE: &str = "ABCDEFghijklmnop_QRSTUV-wXYZabcde0123456789";
    const CODE: &str = "009e5066-fc11-4eca-8c8c-6fd82aa263f2";
    const ATTEMPT: &str = "111111110000000022222222aaaaaaaa";
    const OTHER: &str = "222222221111111100000000bbbbbbbb";
    fn root() -> Url {
        project(Some("1"), Some(PROJECT)).unwrap()
    }

    #[test]
    fn private_pilot_requires_exact_origin_and_enabled_google() {
        let pilot = "https://canvas.playrill.app";
        assert_eq!(project(None, Some(pilot)), Err(DISABLED));
        assert_eq!(project(Some("0"), Some(pilot)), Err(DISABLED));
        for invalid in [
            "http://canvas.playrill.app",
            "https://playrill.app",
            "https://x.canvas.playrill.app",
            "https://canvas.playrill.app.example.invalid",
            "https://canvas.playrill.app@other.invalid",
            "https://canvas.playrill.app:443",
            "https://canvas.playrill.app/",
            "https://canvas.playrill.app?next=other",
            "https://canvas.playrill.app#x",
        ] {
            assert_eq!(project(Some("1"), Some(invalid)), Err(DISABLED));
        }
        let root = project(Some("1"), Some(pilot)).unwrap();
        let url = authorize(root, CHALLENGE, "127.0.0.1:32100", "/canvas/nonce").unwrap();
        assert_eq!(url.origin().ascii_serialization(), pilot);
        assert_eq!(url.path(), "/auth/v1/authorize");
    }

    #[test]
    fn only_configured_google_project_and_pkce_parameters() {
        for origin in [
            "http://abc.supabase.co",
            "https://ab.supabase.co/",
            "https://ab.supabase.co:8443",
            "https://abc.def.supabase.co",
            "https://evil.test@abc.supabase.co",
            "https://-bad.supabase.co",
            "https://ab.supabase.co?x=a",
            "https://ab.supabase.co#x",
        ] {
            assert_eq!(project(Some("1"), Some(origin)), Err(DISABLED));
        }
        for flag in [None, Some("true"), Some("0")] {
            assert_eq!(project(flag, Some(PROJECT)), Err(DISABLED));
        }
        for challenge in ["", "too-short", &"+".repeat(43), &"A".repeat(44)] {
            assert!(authorize(root(), challenge, "host", "/").is_err());
        }
        let url = authorize(root(), CHALLENGE, "127.0.0.1:32100", "/canvas/nonce").unwrap();
        assert_eq!(url.origin().ascii_serialization(), PROJECT);
        assert_eq!(url.path(), "/auth/v1/authorize");
        let query = url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect::<Vec<_>>();
        assert_eq!(
            query,
            [
                ("provider".to_owned(), "google".to_owned()),
                (
                    "redirect_to".to_owned(),
                    "http://127.0.0.1:32100/canvas/nonce".to_owned()
                ),
                ("code_challenge".to_owned(), CHALLENGE.to_owned()),
                ("code_challenge_method".to_owned(), "s256".to_owned()),
            ]
        );
    }

    #[test]
    fn strict_callback_ignores_unrelated_requests_and_redacts_denials() {
        let host = "127.0.0.1:4545";
        let path = "/canvas/nonce";
        let valid = format!("GET {path}?code={CODE} HTTP/1.1\r\nhOSt: {host}");
        assert_eq!(callback(&valid, host, path), Some(Ok(CODE)));
        for request in [
            valid.replace("GET ", "POST "),
            valid.replace("/nonce", "/stale"),
            valid.replace(path, "/foo/../canvas/nonce"),
            valid.replace(host, "localhost:4545"),
            valid.replace(host, "127.0.0.1:4444"),
            format!("{valid}\r\nHost: {host}"),
            format!("{valid}\r\nContent-Length: 1"),
            format!("{valid}\r\nTransfer-Encoding: chunked"),
            valid.replace("hOSt", "Other"),
            valid.replace(CODE, &format!("{CODE}&code={CODE}")),
            valid.replace(CODE, &format!("{CODE}&access_token=untrusted")),
            valid.replace(CODE, "unrecognized"),
        ] {
            assert_eq!(callback(&request, host, path), None);
        }
        let denied = valid.replace(
            &format!("code={CODE}"),
            "error=denied&error_description=private",
        );
        assert_eq!(callback(&denied, host, path), Some(Err(DECLINED)));
    }

    #[test]
    fn exclusive_attempt_cancel_and_shutdown() {
        let slot = Mutex::new(Slot::default());
        for id in ["", &"a".repeat(31), &"A".repeat(32)] {
            assert!(Pending::begin(&slot, id.into()).is_err());
        }
        assert!(!stop(&slot, Some(OTHER)));
        assert!(matches!(Pending::begin(&slot, OTHER.into()), Err(CANCELED)));
        let first = Pending::begin(&slot, ATTEMPT.into()).unwrap();
        assert!(Pending::begin(&slot, OTHER.into()).is_err());
        assert!(!stop(&slot, Some(OTHER)));
        assert!(!first.stop.load(Ordering::Acquire));
        assert!(stop(&slot, Some(ATTEMPT)));
        assert!(first.stop.load(Ordering::Acquire));
        drop(first);
        let second = Pending::begin(&slot, OTHER.into()).unwrap();
        assert!(!stop(&slot, Some(ATTEMPT)));
        assert!(stop(&slot, None));
        assert!(second.stop.load(Ordering::Acquire));
        drop(second);
        assert!(Pending::begin(&slot, ATTEMPT.into()).is_err());
    }

    fn redirect(auth: &str) -> Url {
        let url = Url::parse(auth).unwrap();
        let (_, redirect) = url.query_pairs().find(|(k, _)| k == "redirect_to").unwrap();
        Url::parse(&redirect).unwrap()
    }

    fn request(host: &str, path: &str) -> String {
        let mut stream = TcpStream::connect(host).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        write!(stream, "GET {path}?code={CODE} HTTP/1.1\r\n").unwrap();
        write!(stream, "Host: {host}\r\n\r\n").unwrap();
        let mut text = String::new();
        stream.read_to_string(&mut text).unwrap();
        text
    }

    #[test]
    fn callback_is_loopback_only_single_use_and_does_not_echo_the_code() {
        let (tx, rx) = mpsc::channel();
        let worker = thread::spawn(move || {
            run(
                root(),
                CHALLENGE,
                &Arc::default(),
                Duration::from_secs(5),
                move |url| {
                    tx.send(redirect(url)).unwrap();
                    Ok(())
                },
            )
        });
        let dest = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(dest.host_str(), Some("127.0.0.1"));
        let host = format!("127.0.0.1:{}", dest.port().unwrap());
        assert!(valid_attempt(dest.path().strip_prefix("/canvas/").unwrap()));
        assert!(request(&host, "/unrelated").starts_with("HTTP/1.1 400"));
        let page = request(&host, dest.path());
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("Cache-Control: no-store"));
        assert!(!page.contains(CODE) && !page.contains(dest.path()));
        assert_eq!(worker.join().unwrap().unwrap(), CODE);
        assert!(listener_released(&host));
    }

    fn closed_without_data(mut socket: TcpStream, deadline: Instant) -> bool {
        socket.set_nonblocking(true).unwrap();
        while Instant::now() < deadline {
            match socket.read(&mut [0; 1]) {
                Ok(n) => return n == 0,
                Err(e) if e.kind() == ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(1))
                }
                Err(e) => {
                    return matches!(
                        e.kind(),
                        ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted
                    )
                }
            }
        }
        false
    }

    fn listener_released(host: &str) -> bool {
        let addr = host.parse().unwrap();
        let limit = Duration::from_millis(250);
        #[cfg(target_os = "macos")]
        let deadline = Instant::now() + limit;
        let attempt = TcpStream::connect_timeout(&addr, limit);
        #[cfg(not(target_os = "macos"))]
        {
            attempt.is_err()
        }
        #[cfg(target_os = "macos")]
        {
            // Under concurrent process launches on macOS, the first connect
            // after drop can succeed and immediately reset. Require both a
            // silent close and a subsequent refusal within the same budget.
            let peer = match attempt {
                Err(e) => return e.kind() == ErrorKind::ConnectionRefused,
                Ok(stream) => stream,
            };
            if !closed_without_data(peer, deadline) {
                return false;
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            !remaining.is_zero()
                && matches!(
                    TcpStream::connect_timeout(&addr, remaining),
                    Err(e) if e.kind() == ErrorKind::ConnectionRefused
                )
        }
    }

    #[test]
    fn listener_check_rejects_an_open_port() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        assert!(!listener_released(
            &listener.local_addr().unwrap().to_string()
        ));
    }

    #[test]
    fn browser_errors_cancellation_and_stalled_connections_release_the_listener() {
        assert_eq!(
            run(root(), CHALLENGE, &Arc::default(), LIFETIME, |_| Err(
                "private diagnostic".into()
            )),
            Err(FAILED)
        );
        for stalled in [false, true] {
            let (tx, rx) = mpsc::channel();
            let (release, resume) = mpsc::channel();
            let flag = Arc::new(AtomicBool::new(false));
            let stop = flag.clone();
            let worker = thread::spawn(move || {
                run(
                    root(),
                    CHALLENGE,
                    &stop,
                    Duration::from_secs(5),
                    move |url| {
                        tx.send(redirect(url)).unwrap();
                        let _ = resume.recv_timeout(Duration::from_secs(3));
                        Ok(())
                    },
                )
            });
            let dest = rx.recv_timeout(Duration::from_secs(3)).unwrap();
            let host = format!("127.0.0.1:{}", dest.port().unwrap());
            let idle = TcpStream::connect(&host).unwrap();
            if stalled {
                // Cover a browser that has already opened a connection but
                // has yet to deliver an HTTP request when the user cancels.
                thread::sleep(POLL * 3);
            }
            flag.store(true, Ordering::Release);
            assert_eq!(worker.join().unwrap(), Err(CANCELED));
            assert!(closed_without_data(
                idle,
                Instant::now() + Duration::from_millis(500)
            ));
            assert!(listener_released(&host));
            release.send(()).unwrap();
        }
        assert_eq!(
            run(
                root(),
                CHALLENGE,
                &Arc::default(),
                Duration::from_millis(120),
                |_| Ok(())
            ),
            Err(TIMEOUT)
        );
    }
}
