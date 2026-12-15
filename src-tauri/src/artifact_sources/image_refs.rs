//! Resolve relative image mentions in Conductor output. Never enumerate a
//! directory, expand a wildcard, or read file contents during discovery.
use super::{absolute, local, Artifacts, Origin};
use std::{fs, io::ErrorKind, path::Path};

const MAX_REFERENCES: usize = 24;
const MAX_DEPTH: usize = 16;

// Only the immediately preceding code span on this line can qualify a name.
fn qualified(name: &str, (prior, between): (&str, &str)) -> Option<String> {
    if name.contains('/')
        || prior.contains(char::is_whitespace)
        || prior.contains('\\')
        || absolute(prior)
    {
        return None;
    }
    // A report may give a pattern and then name one specific screenshot.
    if let Some((dir, pattern)) = prior.rsplit_once('/') {
        if let Some((start, end)) = pattern.split_once('*') {
            if !start.is_empty() && end.starts_with('.') && name.strip_prefix(start)?.ends_with(end)
            {
                return Some(format!("{dir}/{name}"));
            }
        }
    }
    // "sheet-01.jpg to -08.jpg" names two endpoints, not eight files.
    if !matches!(between.trim(), "to" | "–" | "—" | "到" | "至") {
        return None;
    }
    let (prefix, first) = prior.rsplit_once('-')?;
    let (a, ext) = first.split_once('.')?;
    let (b, suffix) = name.strip_prefix('-')?.split_once('.')?;
    (!prefix.is_empty()
        && ext == suffix
        && a.len() == b.len()
        && a < b
        && a.bytes().chain(b.bytes()).all(|n| n.is_ascii_digit()))
    .then(|| format!("{prefix}{name}"))
}

// A missing component allows another interpretation. Any other failure,
// including a symlink or a directory in place of a file, stops resolution.
fn exists(root: &str, address: &str) -> Option<bool> {
    let relative = address.strip_prefix(root)?.strip_prefix('/')?;
    let mut path = Path::new(root).to_owned();
    if !path.is_absolute() {
        return None;
    }
    #[cfg(windows)]
    if !crate::platform::trusted_directory(&path) {
        return None;
    }
    if !fs::symlink_metadata(&path).ok()?.is_dir() {
        return None;
    }
    let mut parts = relative.split('/').peekable();
    for _ in 0..MAX_DEPTH {
        path.push(parts.next()?);
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => return Some(false),
            Err(_) => return None,
        };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return None;
            }
        }
        if parts.peek().is_none() {
            return meta.is_file().then_some(true);
        }
        if !meta.is_dir() {
            return None;
        }
    }
    None
}

pub(super) fn resolve(
    items: &mut Artifacts,
    cwd: &str,
    text: &str,
    literal: String,
    previous: Option<(&str, &str)>,
) -> Option<String> {
    let cwd = cwd.replace('\\', "/");
    let cwd = cwd.trim_end_matches('/');
    let name = text.replace('\\', "/");
    let root = if let Some((root, _)) = cwd.split_once("/.context/") {
        root
    } else if let Some(root) = cwd.strip_suffix("/.context") {
        root
    } else if items.workspace_base && !name.starts_with(".context/") {
        cwd
    } else {
        return Some(literal);
    };
    if items.image_probes >= MAX_REFERENCES || root.is_empty() {
        return None;
    }
    items.image_probes += 1;
    if exists(root, &literal)? {
        return Some(literal);
    }
    if name.starts_with("./") || name.contains('…') {
        return None;
    }
    let hint = previous.and_then(|pair| qualified(&name, pair));
    let relative = hint.as_deref().unwrap_or(&name);
    if let Some(path) = &hint {
        let address = local(path, Some(cwd), Origin::Other)?;
        if exists(root, &address)? {
            return Some(address);
        }
    }

    // Only rebase an explicit output path, a repeated folder, or a qualified
    // filename. An unrelated file with the same basename is never evidence.
    let context = format!("{root}/.context");
    let (first, _) = relative.split_once('/')?;
    let repeated = cwd
        .strip_prefix(&context)
        .and_then(|tail| tail.strip_prefix('/'))
        .and_then(|tail| tail.split('/').next())
        == Some(first);
    if !repeated && first != ".context" && hint.is_none() && !items.workspace_base {
        return None;
    }
    let path = relative.strip_prefix(".context/").unwrap_or(relative);
    if path.starts_with('/') || path.split('/').any(|part| part == ".context") {
        return None;
    }
    let address = local(path, Some(&context), Origin::Other)?;
    if address == literal {
        return None;
    }
    exists(root, &address)?.then_some(address)
}
