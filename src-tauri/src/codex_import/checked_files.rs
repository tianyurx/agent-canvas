//! Local file identity and bounded hashing shared by import and continuation.
use super::LIMIT;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read},
    path::Path,
    time::SystemTime,
};

#[derive(PartialEq, Eq, serde::Serialize)]
pub(super) struct Stamp {
    #[cfg(unix)]
    pub(super) id: (u64, u64),
    modified: Option<SystemTime>,
    pub(super) bytes: u64,
}
pub(super) fn stamp(path: &Path, directory: bool) -> Option<Stamp> {
    let m = path.symlink_metadata().ok()?;
    if (if directory { !m.is_dir() } else { !m.is_file() }) || path.canonicalize().ok()? != path {
        return None;
    }
    #[cfg(unix)]
    let id = {
        use std::os::unix::fs::MetadataExt;
        (m.dev(), m.ino())
    };
    Some(Stamp {
        #[cfg(unix)]
        id,
        modified: if directory {
            None
        } else {
            Some(m.modified().ok()?)
        },
        bytes: if directory { 0 } else { m.len() },
    })
}

pub(super) fn optional_file(path: &Path) -> Option<Option<Stamp>> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Some(None),
        _ => Some(Some(stamp(path, false)?)),
    }
}

pub(super) fn digest(path: &Path, n: u64) -> Option<[u8; 32]> {
    if n == 0 || n > LIMIT {
        return None;
    }
    let mut file = crate::text_io::open_read(path).ok()?.take(n);
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        let read = file.read(&mut buffer).ok()?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    (file.limit() == 0).then(|| hash.finalize().into())
}
