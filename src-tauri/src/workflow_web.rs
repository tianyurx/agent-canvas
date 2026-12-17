//! The same Canvas front end in a browser, served by the MCP process a chat starts.
//! It listens on this computer only. Commands need a key that is placed in the page
//! address after `#`, so it is never sent in a request line or a referrer.
//! The page can read and edit workflows. It cannot start agents, use accounts or change files.
use crate::{detail, discovery::Engine, workflow_store::*};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::{
    io::{Cursor, Read},
    net::{Ipv4Addr, TcpStream},
    path::PathBuf,
    process::{Command, Stdio},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tiny_http::{Header, Method, Request, Response, Server};

/// One address for every chat, so the page keeps its layout and language.
const PORT: u16 = 47821;
const MAX_BODY: u64 = 4 * 1024 * 1024;
const SESSIONS: &str = ".web-sessions";
const SHIM: &str = include_str!("workflow_web.js");
// Matches tauri.conf.json, without the native bridge.
const POLICY: &str = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
type Files = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

pub(crate) struct Web {
    data: PathBuf,
    files: Files,
    client: String,
    desktop: bool,
    /// The shared address, or 0 for a test library.
    wanted: u16,
    port: OnceLock<u16>,
}
struct Page {
    store: Store,
    client: Option<Client>,
    files: Files,
    key: String,
    host: String,
    engine: Mutex<Engine>,
}

impl Web {
    /// A client gets its own address, so a browser also keeps its page storage apart.
    pub fn new(data: PathBuf, files: Files, desktop: bool, client: &str) -> Self {
        let shift = client
            .bytes()
            .fold(0u32, |n, b| (n * 31 + u32::from(b)) % 900) as u16;
        Self {
            data,
            files,
            client: client.into(),
            desktop,
            wanted: match (desktop, client.is_empty()) {
                (false, _) => 0,
                (true, true) => PORT,
                (true, false) => PORT + 1 + shift,
            },
            port: OnceLock::new(),
        }
    }
    /// The page address. Starts the page if no other chat is already serving it.
    pub fn address(&self, workflow: &str, run: &str) -> Result<String, String> {
        let key = Store::open(&self.data, &self.client)?.private(".web-key", || {
            format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            )
        })?;
        let port = match self.port.get() {
            Some(port) => *port,
            None => {
                let port = self.start(&key)?;
                *self.port.get_or_init(|| port)
            }
        };
        // The chat that served the page may have just closed. Never give the key to another program.
        let wait = [0, 1500, 1500];
        if !wait.iter().any(|ms| {
            std::thread::sleep(Duration::from_millis(*ms));
            ours(port, &key)
        }) {
            return Err("The local page is restarting. Try again in a moment.".into());
        }
        Ok(format!(
            "http://127.0.0.1:{port}/#k={key}&w={workflow}&r={run}"
        ))
    }
    /// Opens the page. The address holds the key, so only a test library returns it.
    pub fn open(&self, workflow: &str, run: &str) -> Value {
        match self.address(workflow, run) {
            Ok(url) if !self.desktop => json!({"opened": false, "url": url}),
            Ok(url) if browse(&url) => json!({"opened": true}),
            Ok(_) => {
                json!({"opened": false, "note": "The browser could not be opened. The run is recorded and visible in the Canvas app."})
            }
            Err(e) => json!({"opened": false, "note": e}),
        }
    }
    fn start(&self, key: &str) -> Result<u16, String> {
        let wanted = self.wanted;
        if let Ok(server) = Server::http((Ipv4Addr::LOCALHOST, wanted)) {
            return self.serve(server, key);
        }
        if ours(wanted, key) {
            // Another chat serves the page. Take over when that chat closes.
            let next = Self::new(
                self.data.clone(),
                self.files.clone(),
                self.desktop,
                &self.client,
            );
            let key = key.to_string();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(2));
                if let Ok(server) = Server::http((Ipv4Addr::LOCALHOST, wanted)) {
                    let _ = next.serve(server, &key);
                    return;
                }
            });
            return Ok(wanted);
        }
        let server = Server::http((Ipv4Addr::LOCALHOST, 0))
            .map_err(|_| "The local page could not start on this computer.")?;
        self.serve(server, key)
    }
    fn serve(&self, server: Server, key: &str) -> Result<u16, String> {
        let port = server
            .server_addr()
            .to_ip()
            .ok_or("The local page could not start on this computer.")?
            .port();
        let page = Arc::new(Page {
            store: Store::open(&self.data, &self.client)?,
            client: clients(&self.data)
                .into_iter()
                .find(|c| c.id == self.client),
            files: self.files.clone(),
            key: key.into(),
            host: format!("127.0.0.1:{port}"),
            engine: Mutex::new(Engine::new()),
        });
        let server = Arc::new(server);
        for _ in 0..4 {
            let (server, page) = (server.clone(), page.clone());
            std::thread::spawn(move || {
                while let Ok(request) = server.recv() {
                    page.handle(request);
                }
            });
        }
        Ok(port)
    }
}

/// Proves that the program on this port knows the key, without sending it the key.
fn proof(key: &str, nonce: &str) -> String {
    crate::agent_files::digest(format!("{key}:{nonce}").as_bytes())
}
fn ours(port: u16, key: &str) -> bool {
    use std::io::Write;
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let Ok(mut stream) =
        TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_secs(1))
    else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let ask = format!(
        "GET /ping/{nonce} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    let mut reply = String::new();
    stream.write_all(ask.as_bytes()).is_ok()
        && stream.take(4096).read_to_string(&mut reply).is_ok()
        && reply.ends_with(&proof(key, &nonce))
}
fn browse(url: &str) -> bool {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("/usr/bin/open")
    } else if cfg!(windows) {
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        Command::new("xdg-open")
    };
    // stdout carries the protocol.
    command
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}
fn header(request: &Request, name: &str) -> String {
    request
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map_or(String::new(), |h| h.value.as_str().into())
}
fn kind(path: &str) -> &'static str {
    match path.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("json") => "application/json",
        Some("woff2") => "font/woff2",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}
fn reply(status: u16, kind: &str, body: Vec<u8>) -> Response<Cursor<Vec<u8>>> {
    let mut response = Response::from_data(body).with_status_code(status);
    for (name, value) in [
        ("Content-Type", kind),
        ("Content-Security-Policy", POLICY),
        ("Cache-Control", "no-store"),
        ("Referrer-Policy", "no-referrer"),
        ("X-Content-Type-Options", "nosniff"),
        ("Cross-Origin-Resource-Policy", "same-origin"),
    ] {
        if let Ok(h) = Header::from_bytes(name, value) {
            response.add_header(h);
        }
    }
    response
}
fn read<T: DeserializeOwned>(args: &mut Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args[name].take()).map_err(|_| format!("Invalid {name}."))
}
fn shown<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|_| "Could not read this.".into())
}

impl Page {
    fn handle(&self, mut request: Request) {
        // A page elsewhere that points its own name at this address is refused here.
        if header(&request, "Host") != self.host {
            let _ = request.respond(reply(
                403,
                "text/plain",
                b"Open the address from the chat.".to_vec(),
            ));
            return;
        }
        let path = request.url().split('?').next().unwrap_or("/").to_string();
        let response = match (request.method(), path.strip_prefix("/api/")) {
            (Method::Post, Some(name)) => self.command(&mut request, name),
            (Method::Get, None) => self.file(&path),
            _ => reply(404, "text/plain", vec![]),
        };
        let _ = request.respond(response);
    }
    fn file(&self, path: &str) -> Response<Cursor<Vec<u8>>> {
        if let Some(nonce) = path.strip_prefix("/ping/") {
            return reply(200, "text/plain", proof(&self.key, nonce).into_bytes());
        }
        match path {
            "/canvas-web.js" => reply(200, kind(path), SHIM.into()),
            "/" | "/index.html" => match (self.files)("/index.html") {
                Some(html) => {
                    let html = String::from_utf8_lossy(&html).replacen(
                        "<head>",
                        "<head><script src=\"/canvas-web.js\"></script>",
                        1,
                    );
                    reply(200, kind("index.html"), html.into_bytes())
                }
                None => reply(404, "text/plain", b"This build has no web page.".to_vec()),
            },
            _ => match (self.files)(path) {
                Some(data) => reply(200, kind(path), data),
                None => reply(404, "text/plain", vec![]),
            },
        }
    }
    fn command(&self, request: &mut Request, name: &str) -> Response<Cursor<Vec<u8>>> {
        let digest = |s: &str| crate::agent_files::digest(s.as_bytes());
        if digest(&header(request, "X-Canvas-Key")) != digest(&self.key)
            || header(request, "Origin") != format!("http://{}", self.host)
        {
            return reply(
                403,
                "text/plain",
                b"Open this page from the chat again.".to_vec(),
            );
        }
        let mut body = String::new();
        let parsed = request
            .as_reader()
            .take(MAX_BODY)
            .read_to_string(&mut body)
            .ok()
            .and_then(|_| serde_json::from_str(&body).ok());
        let Some(args) = parsed else {
            return reply(
                400,
                "text/plain",
                b"This request could not be read.".to_vec(),
            );
        };
        match self.run(name, args) {
            Ok(value) => reply(200, "application/json", value.to_string().into_bytes()),
            Err(message) => reply(400, "text/plain; charset=utf-8", message.into_bytes()),
        }
    }
    /// The whole list of what the page can do.
    fn run(&self, name: &str, mut a: Value) -> Result<Value, String> {
        let store = &self.store;
        match name {
            "workflow_library" => shown(store.library(&read::<String>(&mut a, "stamp")?)?),
            "workflow_history" => {
                let id: String = read(&mut a, "id")?;
                shown((store.history(&id)?, store.runs(&id)?))
            }
            "workflow_save" => shown(
                store
                    .save(
                        &read::<String>(&mut a, "id")?,
                        read(&mut a, "base")?,
                        "canvas",
                        &read::<String>(&mut a, "note")?,
                        &read::<Workflow>(&mut a, "workflow")?,
                    )?
                    .0,
            ),
            "workflow_remove" => shown(store.remove(&read::<String>(&mut a, "id")?)?),
            "workflow_request" => {
                let run: Run = read(&mut a, "run")?;
                if !run.by_chat() || run.by != "canvas" {
                    return Err("Start this run in the Mac app.".into());
                }
                shown(store.request(run)?.0)
            }
            "workflow_progress" => shown(store.progress(read(&mut a, "run")?)?),
            "workflow_control" => shown(store.control(
                &read::<String>(&mut a, "workflow")?,
                &read::<String>(&mut a, "id")?,
                read(&mut a, "control")?,
            )?),
            "workflow_activity" => shown(store.activity(
                &read::<String>(&mut a, "workflow")?,
                &read::<String>(&mut a, "id")?,
            )?),
            "workflow_online" => crate::workflow_online::answer(read(&mut a, "request")?),
            "workflow_connection" => shown(workflow_connection()?),
            "workflow_clients" => Ok(json!(self.client.iter().collect::<Vec<_>>())),
            // Local chats and the Mac app belong to every client, so a client page has neither.
            "web_sessions" | "web_open_app" | "detail" | "usage_samples" | "receipts"
                if self.client.is_some() =>
            {
                Err("This is not available in a client library.".into())
            }
            "web_sessions" => {
                if let Some(on) = a["allow"].as_bool() {
                    store.set_flag(SESSIONS, on)?;
                }
                Ok(json!(store.flag(SESSIONS)))
            }
            "web_open_app" => {
                store.focus(&read::<String>(&mut a, "id")?)?;
                Ok(json!(crate::workflow_mcp::launch()))
            }
            // Session history is private, so the person turns it on in the page.
            "snapshot" if self.client.is_some() || !store.flag(SESSIONS) => Ok(
                json!({"spaces": [], "agents": [], "relations": [], "scanned": now(), "warning": null}),
            ),
            "snapshot" | "detail" | "usage_samples" | "receipts" if store.flag(SESSIONS) => {
                let engine = &mut *self.engine.lock().map_err(|_| {
                    "Session index unavailable. Ask the chat to open the page again."
                })?;
                match name {
                    "snapshot" => shown(engine.scan_with_chat_history(
                        a["history"] == true,
                        a["local"] == true,
                        a["olderChats"] == true,
                    )),
                    "detail" => shown(detail::handoff::page(
                        engine,
                        &read::<String>(&mut a, "id")?,
                        read(&mut a, "before")?,
                        a["handoff"] == true,
                        a["inspector"] == true,
                    )?),
                    "usage_samples" => {
                        shown(detail::tokens::samples(engine, read(&mut a, "ids")?)?)
                    }
                    _ => shown(engine.receipts(
                        &read::<String>(&mut a, "source")?,
                        &read::<String>(&mut a, "target")?,
                        read(&mut a, "before")?,
                    )?),
                }
            }
            // No program can be started from the page.
            "runtime_detect" | "ollama_models" => Ok(json!([])),
            _ => Err("This action needs the Canvas app on this computer.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Stands in for another program on the shared address, until it is told to stop.
    fn other(key: Option<&str>) -> (u16, std::sync::mpsc::Sender<()>) {
        let server = Server::http((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let (stop, stopped) = std::sync::mpsc::channel();
        let key = key.map(String::from);
        std::thread::spawn(move || {
            while stopped.try_recv().is_err() {
                if let Ok(Some(r)) = server.recv_timeout(Duration::from_millis(50)) {
                    let nonce = r.url().trim_start_matches("/ping/").to_string();
                    let text = key
                        .as_ref()
                        .map_or("hello".into(), |key| proof(key, &nonce));
                    let _ = r.respond(Response::from_string(text));
                }
            }
        });
        (port, stop)
    }
    fn web(data: &std::path::Path, port: u16) -> Web {
        let mut web = Web::new(data.into(), Arc::new(|_| None), true, "");
        web.wanted = port;
        web
    }

    #[test]
    fn chats_share_one_page_and_take_over() {
        let data = std::env::temp_dir().join(format!("canvas-web-{}", uuid::Uuid::new_v4()));
        let key = Store::new(&data)
            .private(".web-key", || "synthetic-key".into())
            .unwrap();
        let (port, stop) = other(Some(&key));
        let second = web(&data, port);
        let at = format!("http://127.0.0.1:{port}/");
        assert!(second.address("a", "").unwrap().starts_with(&at));
        // The first chat closes. The second one serves the same address.
        stop.send(()).unwrap();
        std::thread::sleep(Duration::from_secs(5));
        assert!(second.address("a", "").unwrap().starts_with(&at));
        let _ = std::fs::remove_dir_all(data);
    }
    #[test]
    fn another_program_on_the_port_never_gets_the_key() {
        let data = std::env::temp_dir().join(format!("canvas-web-{}", uuid::Uuid::new_v4()));
        let (port, stop) = other(None);
        let mine = web(&data, port);
        assert!(!mine
            .address("a", "")
            .unwrap()
            .contains(&format!(":{port}/")));
        let late = web(&data, port);
        late.port.set(port).unwrap();
        assert!(late.address("a", "").is_err());
        let _ = stop.send(());
        let _ = std::fs::remove_dir_all(data);
    }
}
