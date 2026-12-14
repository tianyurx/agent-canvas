//! Hand one confirmed, idle Claude transcript to the installed Codex importer.
//! No caller-supplied paths, transcript conversion, shell interpolation or model turn.
mod checked_files;
mod checkout;
pub(crate) mod continuation;
use crate::discovery::{uuid, Engine};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::Command,
};

const MISSING: &str = "No matching local Claude transcript. Try Same chat or Another chat instead.";
const CHANGED: &str =
    "The transcript, destination or Git checkout changed. Review the import again.";
const LIMIT: u64 = 256 * 1024 * 1024;

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Plan {
    base: PathBuf,
    home: PathBuf,
    workspace: PathBuf,
    source: PathBuf,
    binary: PathBuf,
    sid: String,
    key: String,
}

#[derive(Serialize)]
pub(crate) struct Preview {
    workspace: PathBuf,
    home: PathBuf,
    bytes: u64,
    checkout: Option<checkout::View>,
    pub(crate) revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    previous: Option<continuation::checkpoint::Previous>,
    #[serde(skip)]
    source_sha: String,
}

fn folder(path: &Path) -> Option<PathBuf> {
    path.is_absolute()
        .then(|| path.canonicalize().ok())
        .flatten()
        .filter(|p| p.is_dir())
}

impl Engine {
    pub(crate) fn import_plan(&self, key: &str) -> Result<Plan, String> {
        if !cfg!(target_os = "macos") {
            return Err(
                "Importing through Conductor's Codex CLI is available on macOS only.".into(),
            );
        }
        let chat = self.sessions.get(key).filter(|x| uuid(x)).ok_or(MISSING)?;
        let (sid, cwd, status): (String, String, String) = self
            .db()
            .and_then(|db| {
                db.query_row(
                    "SELECT s.claude_session_id, w.workspace_path, s.status
                 FROM sessions s JOIN workspaces w ON w.id=s.workspace_id
                 WHERE s.id=?1 AND s.agent_type='claude' AND s.closed_at IS NULL
                 AND coalesce(s.is_hidden,0)=0 AND w.state='ready'
                 AND w.hosting_server_url IS NULL",
                    [chat],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
            })
            .map_err(|_| MISSING)?;
        if !matches!(status.as_str(), "idle" | "error") {
            return Err("Wait until Claude stops working, then review the import again.".into());
        }
        if !uuid(&sid) {
            return Err(MISSING.into());
        }
        let source = self.files.get(key).ok_or(MISSING)?;
        let projects = self.home.join(".claude/projects");
        if source.parent().and_then(Path::parent) != Some(projects.as_path())
            || source.file_name().and_then(|s| s.to_str()) != Some(&format!("{sid}.jsonl"))
            || !source.symlink_metadata().is_ok_and(|m| m.is_file())
        {
            return Err(MISSING.into());
        }
        let source = source.canonicalize().map_err(|_| MISSING)?;
        if source.parent().and_then(Path::parent)
            != Some(projects.canonicalize().map_err(|_| MISSING)?.as_path())
        {
            return Err(MISSING.into());
        }
        let app = self
            .home
            .join("Library/Application Support/com.conductor.app");
        let binary = app
            .join("bin/codex")
            .canonicalize()
            .map_err(|_| "Conductor's Codex CLI is unavailable.")?;
        if !binary.is_file() || !binary.starts_with(app.canonicalize().map_err(|_| MISSING)?) {
            return Err("Verify the Codex installation in Conductor.".into());
        }
        let home = folder(
            &self
                .codex_home
                .clone()
                .unwrap_or_else(|| self.home.join(".codex")),
        )
        .ok_or("Set up your local Codex home before importing.")?;
        let workspace =
            folder(Path::new(&cwd)).ok_or("The original working directory is unavailable.")?;
        Ok(Plan {
            base: self.home.clone(),
            home,
            workspace,
            source,
            binary,
            sid,
            key: key.into(),
        })
    }
}

impl Plan {
    pub(crate) fn preview(&self) -> Result<Preview, String> {
        let mut file = File::open(&self.source).map_err(|_| MISSING)?;
        let meta = file.metadata().map_err(|_| MISSING)?;
        let bytes = meta.len();
        if !meta.is_file() || bytes == 0 || bytes > LIMIT {
            return Err(
                "Choose a non-empty Claude log up to 256 MiB or share a brief instead.".into(),
            );
        }
        // Check the provider identity and the project before asking Codex to read this file.
        let mut header = Vec::new();
        (&mut file)
            .take(bytes.min(2 * 1024 * 1024))
            .read_to_end(&mut header)
            .map_err(|_| MISSING)?;
        let first = header
            .split(|c| *c == b'\n')
            .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
            .find(|v| {
                matches!(v["type"].as_str(), Some("user" | "assistant"))
                    && v["sessionId"].is_string()
                    && v["cwd"].is_string()
            })
            .ok_or(MISSING)?;
        if first["sessionId"] != self.sid
            || first["isSidechain"] == true
            || first["cwd"]
                .as_str()
                .and_then(|p| folder(Path::new(p)))
                .as_ref()
                != Some(&self.workspace)
        {
            return Err(
                "The transcript identity or working directory does not match this chat.".into(),
            );
        }
        // Bind consent to this exact source, destination, CLI and file contents.
        let mut hash = Sha256::new();
        for field in [
            self.key.as_bytes(),
            self.source.as_os_str().as_encoded_bytes(),
            self.workspace.as_os_str().as_encoded_bytes(),
            self.home.as_os_str().as_encoded_bytes(),
            self.binary.as_os_str().as_encoded_bytes(),
        ] {
            hash.update(field);
            hash.update([0]);
        }
        let mut content = Sha256::new();
        content.update(&header);
        hash.update(&header);
        let mut reader =
            BufReader::with_capacity(64 * 1024, file.take(bytes - header.len() as u64));
        let mut count = header.len() as u64;
        loop {
            let buf = reader.fill_buf().map_err(|_| CHANGED)?;
            if buf.is_empty() {
                break;
            }
            hash.update(buf);
            content.update(buf);
            let n = buf.len();
            count += n as u64;
            reader.consume(n);
        }
        let checkout =
            checkout::inspect(&self.workspace, &mut hash).ok_or(checkout::UNAVAILABLE)?;
        let end = fs::symlink_metadata(&self.source).map_err(|_| CHANGED)?;
        if count != bytes
            || !end.is_file()
            || end.len() != bytes
            || end.modified().ok() != meta.modified().ok()
        {
            return Err(CHANGED.into());
        }
        Ok(Preview {
            home: self.home.clone(),
            workspace: self.workspace.clone(),
            bytes,
            checkout,
            previous: None,
            source_sha: crate::agent_files::hex(&content.finalize()),
            revision: crate::agent_files::hex(&hash.finalize()),
        })
    }

    fn verify(&self, revision: &str) -> Result<(), String> {
        let preview = self.preview()?;
        if revision != preview.revision {
            return Err(CHANGED.into());
        }
        if !matches!(
            crate::import_links::prior(&self.home, &self.source, &preview.source_sha),
            crate::import_links::Prior::None
        ) {
            return Err(
                "Previous import or unreadable Codex history. Review the existing thread first."
                    .into(),
            );
        }
        Ok(())
    }

    pub(crate) fn run(&self, revision: &str) -> Result<String, String> {
        self.verify(revision)?;
        let approved = self.clone();
        let revision = revision.to_owned();
        crate::codex_rpc::import(
            &mut self.command(),
            &self.source,
            &self.workspace,
            &self.home,
            move || approved.verify(&revision),
        )
    }

    fn command(&self) -> Command {
        let mut cmd = Command::new(&self.binary);
        cmd.env_clear()
            .current_dir("/")
            .env("HOME", &self.base)
            .env("CODEX_HOME", &self.home)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("LANG", "en_US.UTF-8")
            .args([
                "app-server",
                "-c",
                "analytics.enabled=false",
                "-c",
                "check_for_update_on_startup=false",
            ]);
        cmd
    }
}
