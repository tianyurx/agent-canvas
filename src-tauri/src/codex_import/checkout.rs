//! Bind the preview to the Git checkout at the workspace root. No Git process,
//! config, hooks, working files or paths from the transcript are used.
use super::checked_files::{digest, optional_file, stamp, Stamp};
use crate::agent_files::{primary_checkout, small_pointer};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read},
    path::Path,
};

const PACKED_LIMIT: u64 = 8 * 1024 * 1024;
const INDEX_LIMIT: u64 = 64 * 1024 * 1024;
pub(super) const UNAVAILABLE: &str =
    "Cannot verify the Git checkout. Finish any Git operation and review again, or share a brief instead.";

#[derive(Serialize, Clone)]
pub(super) struct View {
    branch: Option<String>,
    commit: Option<String>,
    index: bool,
}

fn absent(path: &Path) -> bool {
    matches!(path.symlink_metadata(), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

fn valid_branch(name: &str) -> bool {
    !name.is_empty() && name.len() <= 1024 && !name.ends_with('.')
        && !name.contains("..") && !name.contains("@{")
        && !name.chars().any(|c| c.is_control() || c.is_whitespace()
            || matches!(c, '\\' | ':' | '~' | '^' | '?' | '*' | '[' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        && name.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with(".lock"))
}

fn oid(value: &str) -> Option<String> {
    (matches!(value.len(), 40 | 64)
        && value.bytes().all(|b| b.is_ascii_hexdigit())
        && value.bytes().any(|b| b != b'0'))
    .then(|| value.to_ascii_lowercase())
}

// A missing loose ref can mean a packed ref or a branch without a commit.
// Resolve only the selected branch. No other ref names leave this function.
fn packed_commit(path: &Path, packed: &Stamp, name: &str) -> Option<Option<String>> {
    if packed.bytes > PACKED_LIMIT {
        return None;
    }
    let mut bytes = Vec::new();
    crate::text_io::open_read(path)
        .ok()?
        .take(packed.bytes + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 != packed.bytes {
        return None;
    }
    let mut found = None;
    for line in bytes.split(|&b| b == b'\n') {
        if line.is_empty() || matches!(line[0], b'#' | b'^') {
            continue;
        }
        let split = line.iter().position(|&c| c == b' ')?;
        if &line[split + 1..] == name.as_bytes() {
            if found.is_some() {
                return None;
            }
            found = Some(oid(std::str::from_utf8(&line[..split]).ok()?)?);
        }
    }
    Some(found)
}

pub(super) fn inspect(workspace: &Path, hash: &mut Sha256) -> Option<Option<View>> {
    let dot = workspace.join(".git");
    let root = stamp(workspace, true)?;
    hash.update(b"\0canvas-checkout-v1\0");
    hash.update(serde_json::to_vec(&root).ok()?);
    if absent(&dot) {
        return Some(None);
    }
    let primary = primary_checkout(workspace)?.join(".git");
    let (private, pointer) = if primary == dot {
        (dot.clone(), None)
    } else {
        let pointer = stamp(&dot, false)?;
        let dir = workspace
            .join(small_pointer(&dot)?.strip_prefix("gitdir: ")?)
            .canonicalize()
            .ok()?;
        if dir.parent()? != primary.join("worktrees") {
            return None;
        }
        (dir, Some(pointer))
    };
    let private_stamp = stamp(&private, true)?;
    let head = private.join("HEAD");
    let index = private.join("index");
    let locked = || !absent(&private.join("index.lock")) || !absent(&private.join("HEAD.lock"));
    if locked() {
        return None;
    }
    let head_stamp = stamp(&head, false)?;
    let index_stamp = optional_file(&index)?;
    let fingerprint = match &index_stamp {
        Some(meta) if meta.bytes <= INDEX_LIMIT => Some(digest(&index, meta.bytes)?),
        Some(_) => return None,
        None => None,
    };
    let value = small_pointer(&head)?;
    let (branch, commit) = if let Some(name) = value.strip_prefix("ref: refs/heads/") {
        if !valid_branch(name) {
            return None;
        }
        let key = format!("refs/heads/{name}");
        let loose = primary.join(&key);
        let packed = primary.join("packed-refs");
        let ref_locked = || {
            !absent(&primary.join(format!("{key}.lock")))
                || !absent(&primary.join("packed-refs.lock"))
        };
        if ref_locked() {
            return None;
        }
        let reference = optional_file(&loose)?;
        let pack = optional_file(&packed)?;
        let resolved = if reference.is_some() {
            Some(oid(&small_pointer(&loose)?)?)
        } else if let Some(meta) = &pack {
            packed_commit(&packed, meta, &key)?
        } else {
            None
        };
        if ref_locked() || optional_file(&loose)? != reference || optional_file(&packed)? != pack {
            return None;
        }
        hash.update(serde_json::to_vec(&(reference, pack)).ok()?);
        (Some(name.into()), resolved)
    } else {
        (None, Some(oid(&value)?))
    };
    if locked()
        || stamp(&head, false)? != head_stamp
        || optional_file(&index)? != index_stamp
        || stamp(workspace, true)? != root
        || stamp(&private, true)? != private_stamp
        || (pointer.is_some() && optional_file(&dot)? != pointer)
    {
        return None;
    }
    let view = View {
        branch,
        commit,
        index: index_stamp.is_some(),
    };
    hash.update(
        serde_json::to_vec(&(pointer, private_stamp, head_stamp, &view, fingerprint)).ok()?,
    );
    Some(Some(view))
}
