//! Inspect the same bytes used for the source digest and review revision.
//! Only the local importer receives the file. Never return its contents in an error.
use super::{folder, Plan, CHANGED, LIMIT, MISSING};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    fs::{self, Metadata},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

const MIXED: &str = "Some records belong to another Claude chat, subagent or working directory. Import stopped. Review the original chat or write a brief instead.";
const INCOMPLETE: &str = "Canvas could not verify every record in this transcript. Wait for Claude to finish writing or share a brief instead.";

// Ignore message bodies, tool payloads and nested identity fields. Deriving the
// envelope also rejects duplicate top-level fields instead of picking the last.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    session_id: Cow<'a, str>,
    #[serde(default, borrow)]
    cwd: Cow<'a, str>,
    #[serde(default)]
    is_sidechain: bool,
}

pub(super) struct Source {
    pub(super) records: usize,
    pub(super) bytes: u64,
    pub(super) digest: String,
    opened: Metadata,
}

impl Source {
    pub(super) fn verify(&self, path: &Path) -> Result<(), String> {
        let end = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
        if !end.is_file()
            || self.bytes != end.len()
            || self.opened.modified().map_err(|_| CHANGED)?
                != end.modified().map_err(|_| CHANGED)?
        {
            return Err(CHANGED.into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if (self.opened.dev(), self.opened.ino()) != (end.dev(), end.ino()) {
                return Err(CHANGED.into());
            }
        }
        Ok(())
    }
}

pub(super) fn inspect(plan: &Plan, revision: &mut Sha256) -> Result<Source, String> {
    let file = crate::text_io::open_read(&plan.source).map_err(|_| MISSING)?;
    let opened = file.metadata().map_err(|_| MISSING)?;
    let bytes = opened.len();
    if !opened.is_file() || bytes == 0 || bytes > LIMIT {
        return Err("Choose a non-empty Claude log up to 256 MiB or share a brief instead.".into());
    }
    let mut input = BufReader::with_capacity(64 * 1024, file.take(bytes));
    let mut content = Sha256::new();
    let mut line = Vec::new();
    let mut records = 0;
    let mut alias: Option<PathBuf> = None;
    loop {
        line.clear();
        if input.read_until(b'\n', &mut line).map_err(|_| CHANGED)? == 0 {
            break;
        }
        revision.update(&line);
        content.update(&line);
        let data = line.trim_ascii();
        if data.is_empty() {
            continue;
        }
        if !data.starts_with(b"{") {
            return Err(INCOMPLETE.into());
        }
        let record: Record =
            serde_json::from_str(std::str::from_utf8(data).map_err(|_| INCOMPLETE)?)
                .map_err(|_| INCOMPLETE)?;
        let message = matches!(record.kind.as_ref(), "user" | "assistant");
        if message && (record.session_id.is_empty() || record.cwd.is_empty()) {
            return Err(INCOMPLETE.into());
        }
        if record.is_sidechain || (!record.session_id.is_empty() && record.session_id != plan.sid) {
            return Err(MIXED.into());
        }
        if !record.cwd.is_empty() {
            let path = Path::new(record.cwd.as_ref());
            if path != plan.workspace && Some(path) != alias.as_deref() {
                // Accept an original path such as /tmp that resolves to the approved
                // workspace. Do not perform a filesystem lookup per message.
                if alias.is_some() || folder(path).as_ref() != Some(&plan.workspace) {
                    return Err(MIXED.into());
                }
                alias = Some(path.to_owned());
            }
        }
        records += usize::from(message);
    }
    if input.get_ref().limit() != 0 {
        return Err(CHANGED.into());
    }
    if records == 0 {
        return Err(MISSING.into());
    }
    Ok(Source {
        records,
        bytes,
        digest: crate::agent_files::hex(&content.finalize()),
        opened,
    })
}
