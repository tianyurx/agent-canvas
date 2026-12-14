//! System Git only. Network commands use a reviewed HTTPS target, never
//! remotes, filters, helper commands or hooks supplied by an edited checkout.
use super::{run, valid_branch, valid_repo, valid_sha, Branch, Client, Target};
use crate::agent_files::{digest, trusted_dir};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};

const INVALID: &str = "Check the repository, branch and revision.";
const LOCAL: &str = "The local branch is missing or has changed. Check the checkout.";
const BLOCKED: &str = "This checkout is unavailable or unsafe. Nothing was overwritten.";
const REVIEW: &str = "The remote branch changed. Refresh and review it again.";
const LIMIT: usize = 4 * 1024 * 1024;
const MAX_BRANCHES: usize = 500;

struct Endpoint<'a> {
    client: &'a Client,
    url: String,
    #[cfg(test)]
    file: bool,
}

impl<'a> Endpoint<'a> {
    fn new(client: &'a Client, target: &Target) -> Result<Self, String> {
        if !matches!(
            target.host.as_str(),
            "github.com" | "gitlab.com" | "gitee.com" | "bitbucket.org"
        ) || !valid_repo(&target.host, &target.repo)
            || (target.host != "github.com" && !target.account.is_empty())
        {
            return Err(INVALID.into());
        }
        Ok(Self {
            client,
            url: format!("https://{}/{}.git", target.host, target.repo),
            #[cfg(test)]
            file: false,
        })
    }

    fn command(&self, cwd: &Path) -> Result<Command, String> {
        let mut cmd = git(cwd)?;
        #[cfg(test)]
        if self.file {
            cmd.env("GIT_ALLOW_PROTOCOL", "file");
            return Ok(cmd);
        }
        self.client.git_auth(&mut cmd)?;
        Ok(cmd)
    }
}

fn git(cwd: &Path) -> Result<Command, String> {
    #[cfg(windows)]
    let (binary, path, null) = (
        r"C:\Program Files\Git\cmd\git.exe",
        r"C:\Program Files\Git\cmd;C:\Windows\System32",
        "NUL",
    );
    #[cfg(not(windows))]
    let (binary, path, null) = ("/usr/bin/git", "/usr/bin:/bin", "/dev/null");
    if !Path::new(binary).is_file() {
        return Err("Install system Git in its standard location to manage branches.".into());
    }
    let mut cmd = Command::new(binary);
    cmd.current_dir(cwd)
        .env_clear()
        .env("PATH", path)
        .env("HOME", null)
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_ALLOW_PROTOCOL", "https")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CEILING_DIRECTORIES", cwd.parent().unwrap_or(cwd))
        .arg("--no-pager")
        .args([
            "-c",
            &format!("core.hooksPath={null}"),
            "-c",
            "core.symlinks=false",
            "-c",
            "core.protectNTFS=true",
            "-c",
            "core.protectHFS=true",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "maintenance.auto=false",
            "-c",
            "http.followRedirects=false",
            "-c",
            "fetch.fsckObjects=true",
            "-c",
            "gc.auto=0",
            "-c",
            "submodule.recurse=false",
        ]);
    #[cfg(windows)]
    cmd.env("SystemRoot", r"C:\Windows")
        .env("COMSPEC", r"C:\Windows\System32\cmd.exe");
    Ok(cmd)
}

struct Scratch(PathBuf);
impl Scratch {
    fn new(parent: &Path) -> Result<Self, String> {
        if !trusted_dir(parent) {
            return Err(BLOCKED.into());
        }
        let path = parent.join(format!(".canvas-{}", uuid::Uuid::new_v4().simple()));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&path).map_err(|_| BLOCKED)?;
        Ok(Self(path))
    }
    fn publish(mut self, dest: &Path) -> Result<(), String> {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            use std::{ffi::CString, os::unix::ffi::OsStrExt};
            let from = CString::new(self.0.as_os_str().as_bytes()).map_err(|_| BLOCKED)?;
            let to = CString::new(dest.as_os_str().as_bytes()).map_err(|_| BLOCKED)?;
            // SAFETY: both NUL-terminated paths remain valid for this call.
            // The exclusive flag rejects even a newly created empty directory.
            #[cfg(target_os = "macos")]
            let rc = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
            #[cfg(target_os = "linux")]
            let rc = unsafe {
                libc::renameat2(
                    libc::AT_FDCWD,
                    from.as_ptr(),
                    libc::AT_FDCWD,
                    to.as_ptr(),
                    libc::RENAME_NOREPLACE,
                )
            };
            if rc != 0 {
                return Err(BLOCKED.into());
            }
        }
        #[cfg(windows)]
        {
            #[link(name = "kernel32")]
            extern "system" {
                fn MoveFileW(existing: *const u16, new: *const u16) -> i32;
            }
            use std::os::windows::ffi::OsStrExt;
            let from: Vec<_> = self.0.as_os_str().encode_wide().chain(Some(0)).collect();
            let to: Vec<_> = dest.as_os_str().encode_wide().chain(Some(0)).collect();
            // SAFETY: MoveFileW receives borrowed NUL-terminated UTF-16 paths.
            if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
                return Err(BLOCKED.into());
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        return Err(BLOCKED.into());
        self.0.clear();
        Ok(())
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

pub(super) fn branches(client: &Client, target: &Target) -> Result<(Vec<Branch>, bool), String> {
    let endpoint = Endpoint::new(client, target)?;
    list(&endpoint)
}

fn list(endpoint: &Endpoint<'_>) -> Result<(Vec<Branch>, bool), String> {
    let root = std::env::temp_dir().canonicalize().map_err(|_| BLOCKED)?;
    let stage = Scratch::new(&root)?;
    let mut cmd = endpoint.command(&stage.0)?;
    let output = run(
        cmd.args(["ls-remote", "--heads", "--refs", "--", &endpoint.url]),
        None,
        LIMIT,
        45,
    )
    .map_err(|_| "Could not read public branches. Check the repository URL and Git connection.")?;
    parse_branches(&output)
}
fn parse_branches(output: &[u8]) -> Result<(Vec<Branch>, bool), String> {
    let mut found = Vec::new();
    let mut truncated = false;
    let mut seen = std::collections::HashSet::new();
    for raw in output.split(|b| *b == b'\n').filter(|row| !row.is_empty()) {
        if found.len() == MAX_BRANCHES {
            truncated = true;
            break;
        }
        let Some((sha, name)) = std::str::from_utf8(raw)
            .ok()
            .and_then(|v| v.split_once("\trefs/heads/"))
        else {
            truncated = true;
            continue;
        };
        if !valid_sha(sha) || !valid_branch(name) {
            truncated = true;
            continue;
        }
        if !seen.insert(name) {
            return Err("Duplicate remote branch. Refresh the list.".into());
        }
        found.push(Branch {
            name: name.into(),
            sha: sha.into(),
        });
    }
    Ok((found, truncated))
}

// The location is chosen by the native controller. It may never be supplied
// as a path by a webview, or point to an existing worktree.
pub(super) fn checkout(
    client: &Client,
    target: &Target,
    branch: &Branch,
    dest: &Path,
) -> Result<(), String> {
    let endpoint = Endpoint::new(client, target)?;
    copy_branch(&endpoint, branch, dest)
}

fn copy_branch(endpoint: &Endpoint<'_>, branch: &Branch, dest: &Path) -> Result<(), String> {
    if !valid_branch(&branch.name) || !valid_sha(&branch.sha) {
        return Err(INVALID.into());
    }
    if !dest.is_absolute() || dest.symlink_metadata().is_ok() {
        return Err(BLOCKED.into());
    }
    let stage = Scratch::new(dest.parent().ok_or(BLOCKED)?)?;
    let mut clone = endpoint.command(&stage.0)?;
    clone.args([
        "clone",
        "--quiet",
        "--template=",
        "--no-local",
        "--no-recurse-submodules",
        "--no-checkout",
        "--single-branch",
        "--no-tags",
        "--branch",
        &branch.name,
        "--",
        &endpoint.url,
        ".",
    ]);
    run(&mut clone, None, 16384, 120)
        .map_err(|_| "Git could not copy this branch. No checkout was installed.")?;
    if local(&stage.0, &branch.name).as_deref() != Ok(&branch.sha) {
        return Err(REVIEW.into());
    }
    // Only materialize tracked files after checking the exact ref, without
    // credentials, user filter commands or a recursive submodule checkout.
    for args in [["read-tree", "HEAD"], ["checkout-index", "--all"]] {
        run(git(&stage.0)?.args(args), None, 16384, 120)
            .map_err(|_| "Git could not materialize the selected revision.")?;
    }
    fs::write(
        stage.0.join(".git/canvas-source"),
        digest(endpoint.url.as_bytes()),
    )
    .map_err(|_| BLOCKED)?;
    stage.publish(dest)
}

fn read_small(path: &Path, max: usize) -> Result<String, String> {
    if !trusted_dir(path.parent().ok_or(LOCAL)?) {
        return Err(LOCAL.into());
    }
    let meta = path.symlink_metadata().map_err(|_| LOCAL)?;
    if !meta.is_file() || meta.len() > max as u64 {
        return Err(LOCAL.into());
    }
    #[cfg(windows)]
    let file = crate::platform::open_regular(path).map_err(|_| LOCAL)?;
    #[cfg(not(windows))]
    let file = fs::File::open(path).map_err(|_| LOCAL)?;
    let mut data = String::new();
    file.take(max as u64 + 1)
        .read_to_string(&mut data)
        .map_err(|_| LOCAL)?;
    if data.len() > max {
        return Err(LOCAL.into());
    }
    Ok(data)
}

// Read the branch pointer without ever invoking Git with a user-editable
// .git directory. A packed ref is eligible only if a loose ref is absent.
pub(super) fn local(dest: &Path, branch: &str) -> Result<String, String> {
    if !valid_branch(branch) || !trusted_dir(dest) {
        return Err(LOCAL.into());
    }
    let meta = dest.join(".git");
    let name = format!("refs/heads/{branch}");
    if read_small(&meta.join("HEAD"), 2048)?.trim_end_matches(['\n', '\r'])
        != format!("ref: {name}")
    {
        return Err(LOCAL.into());
    }
    let path = meta.join(&name);
    let sha = match path.symlink_metadata() {
        Ok(_) => read_small(&path, 80)?
            .trim_end_matches(['\n', '\r'])
            .to_string(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            read_small(&meta.join("packed-refs"), LIMIT)?
                .lines()
                .filter_map(|s| s.split_once(' '))
                .find(|(_, r)| *r == name)
                .map(|(sha, _)| sha.to_owned())
                .ok_or(LOCAL)?
        }
        _ => return Err(LOCAL.into()),
    };
    if !valid_sha(&sha) {
        return Err(LOCAL.into());
    }
    Ok(sha)
}

pub(super) fn push(
    client: &Client,
    target: &Target,
    branch: &Branch,
    dest: &Path,
    local_sha: &str,
) -> Result<(), String> {
    if target.host != "github.com" || target.account.is_empty() {
        return Err("A signed-in GitHub profile is required to push.".into());
    }
    publish_branch(&Endpoint::new(client, target)?, branch, dest, local_sha)
}

fn publish_branch(
    endpoint: &Endpoint<'_>,
    branch: &Branch,
    dest: &Path,
    local_sha: &str,
) -> Result<(), String> {
    if !valid_sha(local_sha)
        || !valid_sha(&branch.sha)
        || local_sha == branch.sha
        || local(dest, &branch.name)? != local_sha
        || read_small(&dest.join(".git/canvas-source"), 128)? != digest(endpoint.url.as_bytes())
    {
        return Err(LOCAL.into());
    }
    let objects = dest.join(".git/objects");
    if !trusted_dir(&objects)
        || !trusted_dir(&objects.join("info"))
        || !trusted_dir(&objects.join("pack"))
        || ["info/alternates", "info/http-alternates"].iter().any(|f| {
            objects
                .join(f)
                .symlink_metadata()
                .err()
                .is_none_or(|e| e.kind() != std::io::ErrorKind::NotFound)
        })
    {
        return Err(BLOCKED.into());
    }
    // Construct a private bare Git view over only the local object store.
    // Never load the checkout's config, hooks, remotes, grafts or ref aliases.
    let stage = Scratch::new(dest.parent().ok_or(BLOCKED)?)?;
    fs::create_dir(stage.0.join("refs")).map_err(|_| BLOCKED)?;
    fs::create_dir(stage.0.join("objects")).map_err(|_| BLOCKED)?;
    fs::write(stage.0.join("HEAD"), "ref: refs/heads/canvas\n").map_err(|_| BLOCKED)?;
    let isolated = |mut cmd: Command| {
        cmd.arg("--git-dir=.").env("GIT_OBJECT_DIRECTORY", &objects);
        cmd
    };
    run(
        isolated(git(&stage.0)?).args(["merge-base", "--is-ancestor", &branch.sha, local_sha]),
        None,
        1024,
        45,
    )
    .map_err(|_| "Cannot fast-forward. Resolve the branch divergence in your Git client.")?;
    if local(dest, &branch.name)? != local_sha {
        return Err(LOCAL.into());
    }
    // The ancestry check above permits only a fast-forward. The explicit
    // compare-and-swap rejects remote changes and deletion since review.
    let reference = format!("refs/heads/{}", branch.name);
    let mut cmd = isolated(endpoint.command(&stage.0)?);
    cmd.args([
        "push",
        "--porcelain",
        "--no-verify",
        "--no-follow-tags",
        "--recurse-submodules=no",
        &format!("--force-with-lease={reference}:{}", branch.sha),
        "--",
        &endpoint.url,
        &format!("{local_sha}:{reference}"),
    ]);
    run(&mut cmd, None, 16384, 120)
        .map_err(|_| "Push unconfirmed. Check the remote branch before trying again.")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Contacts three public forges anonymously through system Git"]
    fn public_git_branch_inventory() {
        let client = Client::public();
        for (host, repo) in [
            ("gitlab.com", "gitlab-org/cli"),
            ("gitee.com", "mirrors/git"),
            ("bitbucket.org", "atlassian/aui"),
        ] {
            let target = Target {
                host: host.into(),
                repo: repo.into(),
                account: String::new(),
            };
            let (items, truncated) = branches(&client, &target).expect(host);
            assert!(!items.is_empty() && items.len() <= MAX_BRANCHES, "{host}");
            assert!(
                items
                    .iter()
                    .all(|b| valid_branch(&b.name) && valid_sha(&b.sha)),
                "{host}"
            );
            println!("{host}: {} branches, truncated={truncated}", items.len());
        }
    }

    #[test]
    fn branch_limits_and_untrusted_endpoints() {
        let sha = "1".repeat(40);
        let row = format!("{sha}\trefs/heads/plans/doc\n");
        let (items, truncated) =
            parse_branches(format!("{row}{sha}\trefs/heads/../invalid\npartial\n").as_bytes())
                .unwrap();
        assert!(truncated);
        assert_eq!(items.len(), 1);
        assert!(parse_branches(row.repeat(2).as_bytes()).is_err());
        let many = (0..MAX_BRANCHES + 1)
            .map(|i| format!("{sha}\trefs/heads/branch-{i}\n"))
            .collect::<String>();
        let (items, truncated) = parse_branches(many.as_bytes()).unwrap();
        assert!(truncated);
        assert_eq!(items.len(), MAX_BRANCHES);
        let client = Client::public();
        for (host, repo, account) in [
            ("gitlab.com", "foo/name", "account"),
            ("gitee.com", "team/x?auth=", ""),
            ("file", "one/two", ""),
            ("github.com", "owner/../target", "owner"),
        ] {
            assert!(Endpoint::new(
                &client,
                &Target {
                    host: host.into(),
                    repo: repo.into(),
                    account: account.into()
                }
            )
            .is_err());
        }
        for host in ["gitlab.com", "bitbucket.org", "gitee.com"] {
            let target = Target {
                host: host.into(),
                repo: "team/name".into(),
                account: String::new(),
            };
            assert_eq!(
                Endpoint::new(&client, &target).unwrap().url,
                format!("https://{host}/team/name.git")
            );
            assert!(push(&client, &target, &items[0], Path::new("."), &sha).is_err());
        }
    }

    #[cfg(unix)]
    fn command(dir: &Path, args: &[&str]) -> String {
        let output = git(dir)
            .unwrap()
            .args([
                "-c",
                "user.name=Canvas",
                "-c",
                "user.email=canvas@example.invalid",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "Git fixture failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap().trim().to_owned()
    }
    #[cfg(unix)]
    fn fixture() -> Scratch {
        let root = std::env::temp_dir().canonicalize().unwrap();
        let tree = Scratch::new(&root).unwrap();
        let repo = tree.0.join("source");
        fs::create_dir(&repo).unwrap();
        command(
            &repo,
            &["init", "--template=", "--initial-branch=main", "-q"],
        );
        fs::write(repo.join("file.txt"), "first").unwrap();
        command(&repo, &["add", "file.txt"]);
        command(&repo, &["commit", "-qm", "First commit"]);
        command(&repo, &["branch", "topic/work"]);
        command(&repo, &["tag", "not-a-branch"]);
        tree
    }

    #[cfg(unix)]
    #[test]
    fn scoped_checkout_fast_forward_ignores_local_commands_and_keeps_drafts() {
        use std::os::unix::fs::PermissionsExt;
        let tree = fixture();
        let repo = tree.0.join("source");
        let client = Client::public();
        let remote = Endpoint {
            client: &client,
            url: repo.to_str().unwrap().into(),
            file: true,
        };
        let (items, truncated) = list(&remote).unwrap();
        assert_eq!(items.len(), 2);
        assert!(!truncated);
        let branch = items.iter().find(|b| b.name == "topic/work").unwrap();
        let dest = tree.0.join("checkout");
        let stale = Branch {
            name: branch.name.clone(),
            sha: "1".repeat(40),
        };
        assert!(copy_branch(&remote, &stale, &dest).is_err());
        assert!(!dest.exists());
        copy_branch(&remote, branch, &dest).unwrap();
        assert_eq!(dest.metadata().unwrap().permissions().mode() & 0o077, 0);
        assert_eq!(fs::read_to_string(dest.join("file.txt")).unwrap(), "first");
        assert_eq!(local(&dest, &branch.name).unwrap(), branch.sha);
        assert!(local(&dest, "main").is_err());
        assert!(copy_branch(&remote, branch, &dest).is_err());
        command(&dest, &["commit", "--allow-empty", "-qm", "Second commit"]);
        let next = local(&dest, &branch.name).unwrap();
        command(&dest, &["pack-refs", "--all"]);
        assert_eq!(local(&dest, &branch.name).unwrap(), next);
        fs::write(dest.join("file.txt"), "draft").unwrap();
        fs::write(dest.join(".git/config"), "invalid config\n").unwrap();
        let hooks = dest.join(".git/hooks");
        fs::create_dir_all(&hooks).unwrap();
        let hook = hooks.join("pre-push");
        fs::write(&hook, "#!/bin/sh\ntouch called\nexit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(publish_branch(&remote, branch, &dest, &"2".repeat(40)).is_err());
        publish_branch(&remote, branch, &dest, &next).unwrap();
        assert_eq!(command(&repo, &["rev-parse", "topic/work"]), next);
        assert_eq!(command(&repo, &["rev-parse", "main"]), branch.sha);
        assert!(!dest.join("called").exists());
        assert_eq!(fs::read_to_string(dest.join("file.txt")).unwrap(), "draft");
    }

    #[cfg(unix)]
    #[test]
    fn divergence_deleted_branch_alternates_and_ref_links_are_held() {
        let tree = fixture();
        let repo = tree.0.join("source");
        let client = Client::public();
        let remote = Endpoint {
            client: &client,
            url: repo.to_str().unwrap().into(),
            file: true,
        };
        let branch = list(&remote)
            .unwrap()
            .0
            .into_iter()
            .find(|b| b.name == "topic/work")
            .unwrap();
        let dest = tree.0.join("copy");
        copy_branch(&remote, &branch, &dest).unwrap();
        command(&dest, &["commit", "--allow-empty", "-qm", "Next"]);
        let next = local(&dest, &branch.name).unwrap();
        let alt = dest.join(".git/objects/info/alternates");
        fs::write(&alt, "/tmp/example").unwrap();
        assert!(publish_branch(&remote, &branch, &dest, &next).is_err());
        fs::remove_file(alt).unwrap();
        command(&repo, &["commit", "--allow-empty", "-qm", "Remote edit"]);
        let other = command(&repo, &["rev-parse", "main"]);
        command(&repo, &["update-ref", "refs/heads/topic/work", &other]);
        assert!(publish_branch(&remote, &branch, &dest, &next).is_err());
        assert_eq!(command(&repo, &["rev-parse", "topic/work"]), other);
        command(&repo, &["update-ref", "-d", "refs/heads/topic/work"]);
        assert!(publish_branch(&remote, &branch, &dest, &next).is_err());
        assert_eq!(list(&remote).unwrap().0.len(), 1);
        let head = dest.join(".git/refs/heads/topic/work");
        fs::remove_file(&head).unwrap();
        std::os::unix::fs::symlink(repo.join(".git/refs/heads/main"), &head).unwrap();
        assert!(local(&dest, &branch.name).is_err());
    }
}
