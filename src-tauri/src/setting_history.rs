//! Selective history. Credentials, commands, prompts, config files and their
//! paths must never enter this archive. Use the existing format-specific writers.
use crate::{
    agent_files::digest,
    discovery::Engine,
    file_history::{History, Revision},
    text_io,
};
use serde::Serialize;
use std::path::Path;

const ERR: &str = "Local Git history is unavailable. Check the setting and refresh.";
#[derive(Serialize)]
pub(crate) struct Version {
    #[serde(flatten)]
    pub revision: Revision,
    pub value: String,
}
pub(crate) struct Field {
    history: History,
    key: String,
    kind: &'static str,
}
impl Field {
    pub fn new(engine: &Engine, path: &Path, kind: &'static str, id: &str) -> Result<Self, String> {
        let home = engine.home.canonicalize().map_err(|_| ERR)?;
        let root =
            home.join("Library/Application Support/dev.tianyurx.agentcanvas/SettingsHistory.git");
        if !text_io::allowed_parent(&root) {
            return Err(ERR.into());
        }
        let hash = digest(path.as_os_str().as_encoded_bytes());
        let key = digest(format!("setting-v1\0{kind}\0{hash}\0{id}").as_bytes());
        Ok(Self {
            history: History::new(root),
            key,
            kind,
        })
    }
    fn valid(&self, s: &str) -> bool {
        match self.kind {
            "clock" => s.split_once(':').is_some_and(|(h, m)| {
                let num = |s: &str, b: u8| {
                    (1..=2).contains(&s.len())
                        && s.bytes().all(|v| v.is_ascii_digit())
                        && s.parse::<u8>().is_ok_and(|n| n < b)
                };
                num(h, 24) && num(m, 60)
            }),
            "schedule" => matches!(s, "active" | "paused"),
            "mcp" | "plugin" => matches!(s, "enabled" | "disabled"),
            _ => false,
        }
    }
    pub fn record(&self, value: &str, action: &str) -> Result<(), String> {
        if !self.valid(value) {
            return Err(ERR.into());
        }
        self.history
            .record(&self.key, value, action)
            .map(|_| ())
            .map_err(|_| ERR.to_owned())
    }
    pub fn read(&self, id: &str) -> Result<String, String> {
        let value = self.history.read(&self.key, id).map_err(|_| ERR)?;
        if !self.valid(&value) {
            return Err(ERR.into());
        }
        Ok(value)
    }
    pub fn versions(&self) -> Result<Vec<Version>, String> {
        self.history
            .scalars(&self.key)?
            .into_iter()
            .map(|(revision, value)| {
                if !self.valid(&value) {
                    return Err(ERR.into());
                }
                Ok(Version { revision, value })
            })
            .collect()
    }
    pub fn batch(fields: &[Self], value: &str, kind: &str) -> Result<(), String> {
        if fields
            .iter()
            .any(|f| f.kind != "schedule" || !f.valid(value))
        {
            return Err(ERR.into());
        }
        let updates = fields
            .iter()
            .map(|f| (f.key.as_str(), value, kind))
            .collect::<Vec<_>>();
        fields.first().ok_or(ERR)?.history.record_batch(&updates)
    }
}
