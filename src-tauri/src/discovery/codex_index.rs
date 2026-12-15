//! Local Codex indexes are optional. Never follow a database path outside
//! the set of session files already validated by discovery.
use super::{uuid, Header, Stamp};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

pub(super) fn open(p: &Path) -> Option<rusqlite::Connection> {
    use rusqlite::{Connection, OpenFlags};
    if !crate::text_io::allowed_parent(p) || !p.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let db = Connection::open_with_flags(
        p,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    db.busy_timeout(std::time::Duration::ZERO).ok()?;
    db.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")
        .ok()?;
    Some(db)
}

// Paginated rollouts use <thread>_<page>.jsonl. The first page may use
// just <thread>. Accept only one complete chain ending at the registered
// file. A copy, branch, self-loop or offline index leaves the conflict intact.
pub(super) fn current_segment<'a>(
    db: &rusqlite::Connection,
    sid: &str,
    paths: &'a [PathBuf],
    headers: &HashMap<PathBuf, (Stamp, Header)>,
) -> Option<&'a PathBuf> {
    let current: String = db.query_row(
        "SELECT rollout_path FROM threads WHERE id=?1 GROUP BY id HAVING count(*)=1 AND archived=0",
        [sid], |row| row.get(0),
    ).ok()?;
    let selected = paths.iter().find(|p| p.to_str() == Some(&current))?;
    let mut pages = HashMap::new();
    let mut page = None;
    for path in paths {
        let (_, h) = headers.get(path)?;
        if !h.paginated || h.id != sid || h.root != sid || h.child || h.side_of.is_some() {
            return None;
        }
        let stem = path.file_stem()?.to_str()?;
        let (name, id) = match stem.rsplit_once('_') {
            Some((name, id)) if uuid(id) => (name, id),
            None => (stem, sid),
            _ => return None,
        };
        if !name.ends_with(&format!("-{sid}"))
            || pages.insert(id, h.history_base.as_deref()).is_some()
        {
            return None;
        }
        if path == selected {
            page = Some(id)
        }
    }
    let mut visited = std::collections::HashSet::new();
    while let Some(id) = page {
        let Some(prev) = pages.get(id) else { break };
        if !visited.insert(id) {
            return None;
        }
        page = *prev;
    }
    (visited.len() == paths.len()).then_some(selected)
}
