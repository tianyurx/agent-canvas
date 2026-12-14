use serde::Serialize;
use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

const GIT: &str = "/usr/bin/git";
const MAX_FILE: usize = 256 * 1024;
const MAX_DIFF: usize = 512 * 1024;
const LIST_LIMIT: usize = 100;
const ZERO_COMMIT: &str = "0000000000000000000000000000000000000000";
const CONFIG: &str = "[core]\n\trepositoryformatversion = 0\n\tbare = true\n";
const HEAD: &str = "ref: refs/heads/canvas\n";
const CONTENT: &str = "document";

#[derive(Serialize)]
pub(crate) struct Revision {
    pub id: String,
    pub at: i64,
    pub kind: String,
}

pub(crate) struct History {
    root: PathBuf,
}

impl History {
    #[cfg(target_os = "macos")]
    pub(crate) fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub(crate) fn list(&self, file: &str) -> Result<Vec<Revision>, String> {
        let branch = branch(file)?;
        let Some(repo) = self.repository(false)? else {
            return Ok(Vec::new());
        };
        let Some(tip) = tip(&repo, &branch)? else {
            return Ok(Vec::new());
        };
        let limit = format!("--max-count={LIST_LIMIT}");
        let (_, data) = run(
            &repo,
            true,
            &["log", &limit, "--format=%H%x09%s", &tip, "--"],
            None,
            24 * 1024,
            &[0],
        )?;
        as_text(data)?
            .lines()
            .map(|row| {
                let (id, subject) = row.split_once('\t').ok_or("Invalid history revision.")?;
                revision(id, subject, file)
            })
            .collect()
    }

    pub(crate) fn read(&self, file: &str, commit: &str) -> Result<String, String> {
        let branch = branch(file)?;
        if !hex(commit, 40) {
            return Err("Invalid history revision.".into());
        }
        let repo = self
            .repository(false)?
            .ok_or("History revision not found.")?;
        let tip = tip(&repo, &branch)?.ok_or("History revision not found.")?;
        let (code, _) = run(
            &repo,
            true,
            &["merge-base", "--is-ancestor", commit, &tip],
            None,
            0,
            &[0, 1],
        )
        .map_err(|_| "History revision not found.".to_owned())?;
        if code != 0 {
            return Err("History revision not found.".into());
        }
        let (_, subject) = run(
            &repo,
            true,
            &["show", "-s", "--format=%s", commit, "--"],
            None,
            256,
            &[0],
        )?;
        revision(commit, as_text(subject)?.trim_end_matches('\n'), file)?;
        let object = format!("{commit}:{CONTENT}");
        let (_, data) = run(
            &repo,
            true,
            &["cat-file", "blob", &object],
            None,
            MAX_FILE,
            &[0],
        )?;
        as_text(data)
    }

    pub(crate) fn record(&self, file: &str, text: &str, kind: &str) -> Result<String, String> {
        self.record_at(file, text, kind, None)
    }

    /// For read-modify-write callers, compare the tip that supplied the original data
    /// as well as the tip at update-ref time. A competing save must never drop a name.
    pub(crate) fn record_at(
        &self,
        file: &str,
        text: &str,
        kind: &str,
        expected: Option<Option<&str>>,
    ) -> Result<String, String> {
        let (commit, update) = self.prepare_update(file, text, kind, expected)?;
        if let Some(command) = update {
            self.advance(&command)?;
        }
        Ok(commit)
    }
    // All rows in a reviewed pause share one ref transaction. A locked or
    // stale later ref must leave every previous field at its prior version.
    pub(crate) fn record_batch(&self, items: &[(&str, &str, &str)]) -> Result<(), String> {
        if items.is_empty() || items.len() > 30 {
            return Err("Invalid history batch.".into());
        }
        let mut transaction = String::new();
        for (file, text, kind) in items {
            let (commit, command) = self.prepare_update(file, text, kind, None)?;
            transaction
                .push_str(&command.unwrap_or(format!("verify {} {commit}\n", branch(file)?)));
        }
        self.advance(&transaction)
    }
    fn advance(&self, transaction: &str) -> Result<(), String> {
        let repo = self
            .repository(false)?
            .ok_or("History storage unavailable.")?;
        run(
            &repo,
            true,
            &["update-ref", "--no-deref", "--stdin"],
            Some(transaction.as_bytes()),
            0,
            &[0],
        )?;
        Ok(())
    }
    fn prepare_update(
        &self,
        file: &str,
        text: &str,
        kind: &str,
        expected: Option<Option<&str>>,
    ) -> Result<(String, Option<String>), String> {
        let branch = branch(file)?;
        check_text(text)?;
        if !valid_kind(kind) || (kind == "missing" && !text.is_empty()) {
            return Err("Invalid history revision type.".into());
        }
        let repo = self
            .repository(true)?
            .ok_or("History storage unavailable.")?;
        let parent = tip(&repo, &branch)?;
        if expected.is_some_and(|e| e != parent.as_deref()) {
            return Err("History changed. Refresh and try again.".into());
        }
        let blob = object_id(
            &repo,
            &["hash-object", "--stdin", "--no-filters", "-w"],
            Some(text.as_bytes()),
        )?;
        if let Some(current) = &parent {
            let old_blob = object_id(&repo, &["rev-parse", &format!("{current}:{CONTENT}")], None)?;
            let (_, subject) = run(
                &repo,
                true,
                &["show", "-s", "--format=%s", current, "--"],
                None,
                256,
                &[0],
            )?;
            let previous = revision(current, as_text(subject)?.trim_end_matches('\n'), file)?;
            if blob == old_blob && (previous.kind == "missing") == (kind == "missing") {
                return Ok((current.clone(), None));
            }
        }

        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "Could not date history revision.")?
            .as_millis();
        let entry = format!("100644 blob {blob}\t{CONTENT}\n");
        let tree = object_id(&repo, &["mktree"], Some(entry.as_bytes()))?;
        let mut args = vec!["commit-tree", &tree];
        if let Some(current) = &parent {
            args.extend(["-p", current]);
        }
        let message = format!("{kind} {at} {file}\n");
        let commit = object_id(&repo, &args, Some(message.as_bytes()))?;
        let command = format!(
            "update {branch} {commit} {}\n",
            parent.as_deref().unwrap_or(ZERO_COMMIT)
        );
        Ok((commit, Some(command)))
    }

    // Fetch a bounded list of scalar settings in one Git process. The log
    // validates each commit, file identity and ancestry before any bulk read.
    pub(crate) fn scalars(&self, file: &str) -> Result<Vec<(Revision, String)>, String> {
        let entries = self.list(file)?;
        if entries.is_empty() {
            return Ok(vec![]);
        }
        let repo = self
            .repository(false)?
            .ok_or("History storage unavailable.")?;
        let requests = entries
            .iter()
            .map(|r| format!("{}:{CONTENT}\n", r.id))
            .collect::<String>();
        let (_, bytes) = run(
            &repo,
            true,
            &["cat-file", "--batch"],
            Some(requests.as_bytes()),
            128 * LIST_LIMIT,
            &[0],
        )?;
        let s = as_text(bytes)?;
        let mut lines = s.lines();
        let err = "Invalid setting in history.";
        let mut out = vec![];
        for row in entries {
            let header = lines.next().ok_or(err)?;
            let (id, length) = header.split_once(" blob ").ok_or(err)?;
            let value = lines.next().ok_or(err)?;
            if !hex(id, 40) || value.len() > 16 || length != value.len().to_string() {
                return Err(err.into());
            }
            out.push((row, value.to_owned()));
        }
        if lines.next().is_some() {
            return Err(err.into());
        }
        Ok(out)
    }

    pub(crate) fn diff(&self, old: &str, new: &str) -> Result<String, String> {
        check_text(old)?;
        check_text(new)?;
        if old == new {
            return Ok(String::new());
        }
        let repo = self
            .repository(true)?
            .ok_or("History storage unavailable.")?;
        let temporary = ScratchDirectory::new(&repo, "diff")?;
        write_private(&temporary.0.join("before"), old.as_bytes())?;
        write_private(&temporary.0.join("after"), new.as_bytes())?;
        let (_, data) = run(
            &temporary.0,
            false,
            &[
                "diff",
                "--no-index",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--no-renames",
                "--text",
                "--diff-algorithm=histogram",
                "--",
                "before",
                "after",
            ],
            None,
            MAX_DIFF,
            &[0, 1],
        )?;
        as_text(data)
    }

    fn repository(&self, create: bool) -> Result<Option<PathBuf>, String> {
        match self.root.symlink_metadata() {
            Ok(meta) if private_directory(&meta) => {}
            Ok(_) => return Err("History storage must be a private directory.".into()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound && !create => return Ok(None),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                directory(&self.root, true)
                    .map_err(|_| "Could not create private history storage.")?;
            }
            Err(_) => return Err("History storage unavailable.".into()),
        }
        let repo = self
            .root
            .canonicalize()
            .map_err(|_| "History storage unavailable.")?;
        if fs::read_dir(&repo)
            .map_err(|_| "History storage unavailable.")?
            .next()
            .is_none()
        {
            if !create {
                return Ok(None);
            }
            initialize(&repo)?;
        }
        if !fixed_file(&repo.join("config"), CONFIG)
            || !fixed_file(&repo.join("HEAD"), HEAD)
            || [
                "commondir",
                "config.worktree",
                "objects/info/alternates",
                "objects/info/http-alternates",
            ]
            .iter()
            .any(|name| repo.join(name).symlink_metadata().is_ok())
            || ["objects", "objects/info", "refs", "refs/heads"]
                .iter()
                .any(|name| {
                    !repo
                        .join(name)
                        .symlink_metadata()
                        .is_ok_and(|meta| meta.is_dir())
                })
        {
            return Err("History storage is invalid.".into());
        }
        Ok(Some(repo))
    }
}

fn fixed_file(path: &Path, value: &str) -> bool {
    path.symlink_metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() == value.len() as u64)
        && fs::read(path).is_ok_and(|data| data == value.as_bytes())
}

fn write_private(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
        .open(path)
        .and_then(|mut file| file.write_all(data))
        .map_err(|_| "Could not write private history storage.".into())
}

fn directory(path: &Path, recursive: bool) -> std::io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

fn private_directory(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            return false;
        }
    }
    meta.is_dir()
}

fn initialize(repo: &Path) -> Result<(), String> {
    let parent = repo.parent().ok_or("History storage unavailable.")?;
    let mut staged = ScratchDirectory::new(parent, "init")?;
    run(
        &staged.0,
        true,
        &[
            "init",
            "--bare",
            "--template=",
            "--object-format=sha1",
            "--initial-branch=canvas",
            "--quiet",
        ],
        None,
        4096,
        &[0],
    )?;
    fs::remove_file(staged.0.join("config"))
        .map_err(|_| "Could not configure private history storage.")?;
    write_private(&staged.0.join("config"), CONFIG.as_bytes())?;
    fs::rename(&staged.0, repo).map_err(|_| "Could not initialize private history storage.")?;
    // The path has been published. Cleanup only applies to unpublished scratch directories.
    staged.0.clear();
    Ok(())
}

struct ScratchDirectory(PathBuf);

impl ScratchDirectory {
    fn new(parent: &Path, purpose: &str) -> Result<Self, String> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        for _ in 0..16 {
            let path = parent.join(format!(
                "{purpose}-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            match directory(&path, false) {
                Ok(()) => return Ok(Self(path)),
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => break,
            }
        }
        Err("Could not create private history scratch directory.".into())
    }
}

impl Drop for ScratchDirectory {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

fn run(
    dir: &Path,
    repository: bool,
    args: &[&str],
    input: Option<&[u8]>,
    max: usize,
    accepted: &[i32],
) -> Result<(i32, Vec<u8>), String> {
    if !cfg!(any(target_os = "macos", target_os = "linux")) {
        return Err("Local Git history is unavailable on this platform.".into());
    }
    let mut command = Command::new(GIT);
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("LC_ALL", "C")
        .env("TZ", "UTC")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_AUTHOR_NAME", "Universal Agent Canvas")
        .env("GIT_AUTHOR_EMAIL", "history@canvas.invalid")
        .env("GIT_COMMITTER_NAME", "Universal Agent Canvas")
        .env("GIT_COMMITTER_EMAIL", "history@canvas.invalid")
        .current_dir(dir)
        .arg("--no-pager")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.attributesFile=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.logAllRefUpdates=false",
            "-c",
            "commit.gpgSign=false",
            "-c",
            "maintenance.auto=false",
            "-c",
            "gc.auto=0",
            "-c",
            "protocol.allow=never",
            "-c",
            "diff.submodule=short",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
    if repository {
        command.arg("--git-dir").arg(dir);
    } else {
        // A no-index diff compares only the supplied snapshots. Do not discover
        // a repository or config while running it from the scratch directory.
        command.env("GIT_CEILING_DIRECTORIES", dir.parent().unwrap_or(dir));
    }
    let mut child = command
        .args(args)
        .spawn()
        .map_err(|_| "Could not start local Git.")?;
    if let Some(data) = input {
        let result = child.stdin.take().expect("piped stdin").write_all(data);
        if result.is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Could not write local Git input.".into());
        }
    }
    let mut data = Vec::new();
    let result = child
        .stdout
        .take()
        .expect("piped stdout")
        .take(max as u64 + 1)
        .read_to_end(&mut data);
    if result.is_err() || data.len() > max {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Local Git output exceeds the history limit.".into());
    }
    let code = child
        .wait()
        .map_err(|_| "Could not read local Git result.")?
        .code()
        .unwrap_or(-1);
    if accepted.contains(&code) {
        Ok((code, data))
    } else {
        Err(format!("Local Git {} failed.", args[0]))
    }
}

fn valid_kind(kind: &str) -> bool {
    matches!(
        kind,
        "baseline" | "edit" | "external" | "restore" | "missing"
    )
}

fn hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn check_text(text: &str) -> Result<(), String> {
    if text.len() > MAX_FILE {
        Err("History supports documents up to 256 KiB.".into())
    } else {
        Ok(())
    }
}

fn branch(file: &str) -> Result<String, String> {
    if hex(file, 64) {
        Ok(format!("refs/heads/{file}"))
    } else {
        Err("Invalid history file ID.".into())
    }
}

fn as_text(bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes).map_err(|_| "History contains invalid UTF-8.".into())
}

fn revision(id: &str, subject: &str, file: &str) -> Result<Revision, String> {
    let mut words = subject.split(' ');
    let kind = words
        .next()
        .filter(|kind| valid_kind(kind))
        .ok_or("Invalid history revision.")?;
    let at = words
        .next()
        .and_then(|at| at.parse::<i64>().ok())
        .filter(|at| *at > 0)
        .ok_or("Invalid history revision.")?;
    if !hex(id, 40) || words.next() != Some(file) || words.next().is_some() {
        return Err("Invalid history revision.".into());
    }
    Ok(Revision {
        id: id.to_owned(),
        at,
        kind: kind.to_owned(),
    })
}

fn object_id(repo: &Path, args: &[&str], input: Option<&[u8]>) -> Result<String, String> {
    let (_, bytes) = run(repo, true, args, input, 128, &[0])?;
    parse_id(bytes)
}

fn parse_id(bytes: Vec<u8>) -> Result<String, String> {
    let id = as_text(bytes)?;
    let id = id.trim_end_matches('\n');
    if hex(id, 40) {
        Ok(id.to_owned())
    } else {
        Err("Invalid local Git object.".into())
    }
}

fn tip(repo: &Path, branch: &str) -> Result<Option<String>, String> {
    let (code, bytes) = run(
        repo,
        true,
        &["rev-parse", "--verify", "--quiet", branch],
        None,
        128,
        &[0, 1],
    )?;
    if code == 0 {
        parse_id(bytes).map(Some)
    } else {
        Ok(None)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    const FIRST: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const SECOND: &str = "123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0";

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let root = std::env::temp_dir().join(format!(
                "canvas-file-history-tests-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            directory(&root, false).unwrap();
            Self(root)
        }

        fn repo(&self) -> History {
            History::new(self.0.join("history.git"))
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn locked_second_ref_cannot_partially_publish_settings() {
        let folder = Fixture::new();
        let history = folder.repo();
        history
            .record_batch(&[
                (FIRST, "active", "baseline"),
                (SECOND, "active", "baseline"),
            ])
            .unwrap();
        let lock = history
            .root
            .join(format!("{}.lock", branch(SECOND).unwrap()));
        fs::write(&lock, "held").unwrap();
        assert!(history
            .record_batch(&[(FIRST, "paused", "edit"), (SECOND, "paused", "edit")])
            .is_err());
        for id in [FIRST, SECOND] {
            let values = history.scalars(id).unwrap();
            assert_eq!(values.len(), 1);
            assert_eq!(values[0].1, "active");
        }
        fs::remove_file(lock).unwrap();
        history
            .record_batch(&[(FIRST, "paused", "edit"), (SECOND, "paused", "edit")])
            .unwrap();
        assert_eq!(history.scalars(FIRST).unwrap()[0].1, "paused");
    }
    #[test]
    fn a_lazy_private_repository_keeps_independent_file_revisions() {
        let fixture = Fixture::new();
        let history = fixture.repo();
        assert_eq!(history.list(FIRST).unwrap().len(), 0);
        assert!(!history.root.exists());
        let baseline = history.record(FIRST, "hello\n", "baseline").unwrap();
        let same_baseline = history.record(SECOND, "hello\n", "baseline").unwrap();
        assert_ne!(baseline, same_baseline);
        let latest = history.record(FIRST, "world\n", "edit").unwrap();
        assert_eq!(
            history.record(FIRST, "world\n", "external").unwrap(),
            latest
        );
        assert_eq!(history.read(FIRST, &baseline).unwrap(), "hello\n");
        assert!(history.read(FIRST, &same_baseline).is_err());
        assert!(history.read(SECOND, &latest).is_err());
        let revisions = history.list(FIRST).unwrap();
        assert_eq!(revisions.len(), 2);
        assert_eq!(revisions[0].id, latest);
        assert_eq!(revisions[0].kind, "edit");
        assert_eq!(revisions[1].kind, "baseline");
        assert!(revisions[0].at >= revisions[1].at);
        assert!(private_directory(&history.root.symlink_metadata().unwrap()));
        let repo = history.root.canonicalize().unwrap();
        let (_, author) = run(
            &repo,
            true,
            &["show", "-s", "--format=%ae", &latest, "--"],
            None,
            256,
            &[0],
        )
        .unwrap();
        assert_eq!(as_text(author).unwrap(), "history@canvas.invalid\n");
    }

    #[test]
    fn missing_and_present_empty_documents_have_distinct_revisions() {
        let fixture = Fixture::new();
        let history = fixture.repo();
        let missing = history.record(FIRST, "", "missing").unwrap();
        assert_eq!(history.record(FIRST, "", "missing").unwrap(), missing);
        let present = history.record(FIRST, "", "edit").unwrap();
        assert_ne!(present, missing);
        assert_eq!(history.record(FIRST, "", "restore").unwrap(), present);
        let removed = history.record(FIRST, "", "missing").unwrap();
        assert_ne!(present, removed);
        assert_eq!(history.read(FIRST, &removed).unwrap(), "");
        let kinds: Vec<String> = history
            .list(FIRST)
            .unwrap()
            .into_iter()
            .map(|item| item.kind)
            .collect();
        assert_eq!(kinds, ["missing", "edit", "missing"]);
        assert!(history.record(FIRST, "unexpected", "missing").is_err());
        assert!(history.record(FIRST, "unexpected", "other").is_err());
    }

    #[test]
    fn unified_diff_compares_only_supplied_content_and_caps_large_results() {
        let fixture = Fixture::new();
        let history = fixture.repo();
        assert_eq!(history.diff("same", "same").unwrap(), "");
        let output = history.diff("hello\nsecond\n", "hello\nthird\n").unwrap();
        assert!(output.starts_with("diff --git a/before b/after\n"));
        assert!(output.contains("\n-second\n+third\n"));
        assert!(!output.contains(&fixture.0.to_string_lossy().into_owned()));
        assert!(history.diff(&"x".repeat(MAX_FILE + 1), "").is_err());
        assert!(history
            .record(FIRST, &"x".repeat(MAX_FILE + 1), "edit")
            .is_err());
        assert!(history
            .diff(&"a\n".repeat(MAX_FILE / 2), &"b\n".repeat(MAX_FILE / 2))
            .is_err());
        assert!(fs::read_dir(&history.root)
            .unwrap()
            .flatten()
            .all(|entry| !entry.file_name().to_string_lossy().starts_with("diff-")));
    }

    #[test]
    fn rejects_bad_identifiers_and_foreign_repository_configuration() {
        let fixture = Fixture::new();
        let history = fixture.repo();
        assert!(history.list("../elsewhere").is_err());
        assert!(history.read(FIRST, "HEAD").is_err());
        let baseline = history.record(FIRST, "hello", "baseline").unwrap();
        fs::write(history.root.join("config"), "[include]\npath = /dev/null\n").unwrap();
        assert!(history.record(FIRST, "new", "edit").is_err());
        assert!(history.read(FIRST, &baseline).is_err());
    }

    #[test]
    fn list_caps_revisions_at_one_hundred() {
        let fixture = Fixture::new();
        let history = fixture.repo();
        let first = history.record(FIRST, "original", "baseline").unwrap();
        let mut last = String::new();
        for i in 0..LIST_LIMIT {
            last = history.record(FIRST, &i.to_string(), "edit").unwrap();
        }
        let revisions = history.list(FIRST).unwrap();
        assert_eq!(revisions.len(), LIST_LIMIT);
        assert_eq!(revisions[0].id, last);
        assert!(!revisions.iter().any(|item| item.id == first));
        assert_eq!(history.read(FIRST, &first).unwrap(), "original");
    }
}
