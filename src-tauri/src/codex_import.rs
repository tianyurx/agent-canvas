//! Hand one confirmed, idle Claude transcript to the installed Codex importer.
//! No caller-supplied paths, transcript conversion, shell interpolation or model turn.
mod checked_files;
mod checkout;
pub(crate) mod continuation;
mod transcript;
use crate::discovery::{uuid, Engine};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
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
    records: usize,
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
        let source = transcript::inspect(self, &mut hash)?;
        let checkout =
            checkout::inspect(&self.workspace, &mut hash).ok_or(checkout::UNAVAILABLE)?;
        source.verify(&self.source)?;
        Ok(Preview {
            home: self.home.clone(),
            workspace: self.workspace.clone(),
            bytes: source.bytes,
            records: source.records,
            checkout,
            previous: None,
            source_sha: source.digest,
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
