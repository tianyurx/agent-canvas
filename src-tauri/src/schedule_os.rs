//! Read-only user timers. A single OS-reported start is not a recurring rule.
//! Nothing in a task or unit name is passed to a process or used as a path.
use super::{Scan, Task, FILE_BYTES};
use serde_json::Value;

#[cfg(target_os = "linux")]
pub(super) fn linux(scan: &mut Scan) {
    let output = super::system_output(
        std::path::Path::new("/usr/bin/systemctl"),
        &[
            "--user",
            "--no-pager",
            "--no-ask-password",
            "--all",
            "--output=json",
            "list-timers",
        ],
    );
    match output {
        Ok(bytes) => parse(scan, &bytes, systemd),
        Err(_) => scan.error = true,
    }
}

#[cfg(windows)]
pub(super) fn windows(scan: &mut Scan) {
    let Some(program) = powershell() else {
        scan.error = true;
        return;
    };
    match super::system_output(
        &program,
        &[
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            TASKS,
        ],
    ) {
        Ok(bytes) => parse(scan, &bytes, windows_task),
        Err(_) => scan.error = true,
    }
}

#[cfg(windows)]
fn powershell() -> Option<std::path::PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
    }
    let mut buf = [0u16; 1024];
    // SAFETY: the buffer is writable for the supplied count of UTF-16 units.
    let len = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if len == 0 || len >= buf.len() {
        return None;
    }
    let program = PathBuf::from(OsString::from_wide(&buf[..len]))
        .join(r"WindowsPowerShell\v1.0\powershell.exe");
    if !crate::platform::trusted_directory(program.parent()?)
        || !crate::platform::regular_file(&program.symlink_metadata().ok()?)
    {
        return None;
    }
    Some(program)
}

// Fixed local COM query. Ignore Microsoft folders, hidden tasks, disabled jobs,
// event-only triggers and principals that can't be matched to this user. The
// service can return a next time for a disabled trigger, so withhold the time for a task
// with both enabled and disabled timer triggers.
#[cfg(windows)]
const TASKS: &str = r#"
$ErrorActionPreference = 'Stop'
$env:PSModulePath = $PSHOME + '\Modules'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$service = [Activator]::CreateInstance([type]::GetTypeFromProgID('Schedule.Service'))
$service.Connect()
$queue = [Collections.Queue]::new()
$queue.Enqueue($service.GetFolder('\'))
$results = [Collections.Generic.List[object]]::new()
$hash = [Security.Cryptography.SHA256]::Create()
$seen = 0
$partial = $false
while ($queue.Count -gt 0) {
    $folder = $queue.Dequeue()
    try {
        foreach ($child in $folder.GetFolders(0)) {
            if ($child.Path -eq '\Microsoft') { continue }
            if (++$seen -gt 1024) { break }
            $queue.Enqueue($child)
        }
        foreach ($task in $folder.GetTasks(0)) {
            if (++$seen -gt 1024) { break }
            if (-not $task.Enabled) { continue }
            $definition = $task.Definition
            $owner = $definition.Principal.UserId
            if ($owner -ne $identity.User.Value -and $owner -ne $identity.Name) { continue }
            $timed = $false
            $uncertain = $false
            foreach ($trigger in $definition.Triggers) {
                if ($trigger.Type -in 1,2,3,4,5) {
                    if ($trigger.Enabled) { $timed = $true } else { $uncertain = $true }
                }
            }
            if (-not $timed) { continue }
            if ($results.Count -ge 512) { $partial = $true; break }
            $when = [datetime]$task.NextRunTime
            $next = $null
            if (-not $uncertain -and $when -gt [datetime]::Now -and
                -not [TimeZoneInfo]::Local.IsInvalidTime($when) -and
                -not [TimeZoneInfo]::Local.IsAmbiguousTime($when)) {
                $next = [DateTimeOffset]::new($when).ToUnixTimeMilliseconds()
            }
            $key = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($task.Path))).Replace('-', '')
            $name = $task.Name
            if ($name -match 'S-1-[0-9]+-' -or $name.IndexOf([Environment]::UserName, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $name = 'Scheduled job ' + $key.Substring(0,6)
            }
            $results.Add(@{key=$key; name=$name; next=$next})
        }
    } catch { $partial = $true }
    if ($seen -gt 1024) { $partial = $true; break }
}
if ($partial) { $results.Add(@{partial=$true}) }
[Console]::Out.Write((ConvertTo-Json -InputObject $results.ToArray() -Compress))
"#;

fn parse(scan: &mut Scan, bytes: &[u8], project: fn(&Value) -> Option<Task>) {
    if bytes.len() as u64 > FILE_BYTES {
        scan.error = true;
        return;
    }
    let Ok(Value::Array(rows)) = serde_json::from_slice(bytes) else {
        scan.error = true;
        return;
    };
    scan.found = true;
    for row in &rows {
        if !scan.accept_row() {
            break;
        }
        if let Some(task) = project(row) {
            scan.add(task);
        } else {
            // Also handles a partial-enumeration marker from the fixed query.
            scan.error = true;
        }
    }
}

fn instant(value: &Value, scale: u64) -> Option<Option<i64>> {
    if value.is_null() || value.as_u64() == Some(0) {
        return Some(None);
    }
    let ms = value.as_u64()? / scale;
    // Refuse seconds masquerading as milliseconds and values outside JS dates.
    (100_000_000_000..=8_640_000_000_000_000)
        .contains(&ms)
        .then_some(Some(ms as i64))
}

fn next_task(source: &'static str, id: &str, label: &str, next: Option<i64>) -> Task {
    let mut task = Task::new(source, id, None, "Next only");
    task.describe(Some(label), None);
    task.rule_type = "upcoming";
    if let Some(ms) = next {
        task.state = "active";
        task.starts.push(ms);
    }
    // A missing next time does not establish that the user paused the job.
    task
}

#[cfg(any(target_os = "linux", test))]
fn systemd(row: &Value) -> Option<Task> {
    let unit = row.get("unit")?.as_str()?;
    if unit.len() > 255 || unit.len() <= 6 || !unit.ends_with(".timer") || unit.contains('/') {
        return None;
    }
    // systemctl's JSON timestamp columns use epoch microseconds.
    let next = instant(row.get("next")?, 1_000)?;
    let mut task = next_task("systemd", unit, unit, next);
    if let Some(last) = row.get("last") {
        task.last_run = instant(last, 1_000)?;
    }
    Some(task)
}

#[cfg(any(windows, test))]
fn windows_task(row: &Value) -> Option<Task> {
    let id = row.get("key")?.as_str()?;
    let label = row.get("name")?.as_str()?;
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) || label.trim().is_empty() {
        return None;
    }
    let next = instant(row.get("next")?, 1)?;
    Some(next_task("windows", id, label, next))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // Validate the exact production source with the inbox parser. Quoting the
    // whole script as data keeps tests from contacting the scheduler.
    #[cfg(windows)]
    #[test]
    fn inbox_powershell_parses_the_read_only_query() {
        let source = TASKS.replace('\'', "''");
        let check = format!(
            "$ErrorActionPreference='Stop';$tokens=$null;$errList=$null;\
             $null=[System.Management.Automation.Language.Parser]::ParseInput('{source}',\
             [ref]$tokens,[ref]$errList);if($errList.Count){{exit 1}};[Console]::Out.Write('OK')"
        );
        let result = super::super::system_output(
            &powershell().expect("Windows PowerShell"),
            &[
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &check,
            ],
        );
        assert_eq!(result.unwrap(), b"OK");
    }

    #[test]
    fn linux_projects_only_timer_identity_and_reported_instants() {
        let rows = json!([
            {"unit":"rotate.timer","next":1_800_000_000_000_120_u64,"last":1_790_000_000_000_000_u64,"activates":"private-target.service"},
            {"unit":"user@private-host.timer","next":null,"last":0},
            {"unit":"other.service","next":1_800_000_000_000_000_u64}
        ]);
        let mut scan = Scan::default();
        parse(&mut scan, rows.to_string().as_bytes(), systemd);
        assert!(scan.found && scan.error);
        assert_eq!(scan.tasks.len(), 2);
        assert_eq!(scan.tasks[0].name, "rotate.timer");
        assert_eq!(scan.tasks[0].starts, vec![1_800_000_000_000]);
        assert_eq!(scan.tasks[0].last_run, Some(1_790_000_000_000));
        assert_eq!(scan.tasks[1].state, "unknown");
        assert!(!serde_json::to_string(&scan.tasks)
            .unwrap()
            .contains("private"));
    }

    #[test]
    fn windows_keeps_same_name_tasks_distinct_and_never_forwards_extra_fields() {
        let rows = json!([
            {"key":"a".repeat(64),"name":"Cache trim","next":1_800_000_000_000_i64,"arguments":"private-token"},
            {"key":"b".repeat(64),"name":"Cache trim","next":null},
            {"key":"c".repeat(64),"name":"private-mail@example.com","next":1_800_000_000_000_i64},
            {"partial":true}
        ]);
        let mut scan = Scan::default();
        parse(&mut scan, rows.to_string().as_bytes(), windows_task);
        assert!(scan.found && scan.error);
        assert_eq!(scan.tasks.len(), 3);
        assert_ne!(scan.tasks[0].id, scan.tasks[1].id);
        assert_eq!(scan.tasks[0].starts, vec![1_800_000_000_000]);
        assert_eq!(scan.tasks[0].state, "active");
        assert_eq!(scan.tasks[1].state, "unknown");
        assert!(!serde_json::to_string(&scan.tasks)
            .unwrap()
            .contains("private"));
    }

    #[test]
    fn empty_malformed_and_oversize_outputs_are_distinct() {
        let mut scan = Scan::default();
        parse(&mut scan, b"[]", systemd);
        assert!(scan.found && !scan.error);
        for input in [
            b"{}".as_slice(),
            b"[",
            &vec![b' '; FILE_BYTES as usize + 1][..],
        ] {
            let mut scan = Scan::default();
            parse(&mut scan, input, systemd);
            assert!(!scan.found && scan.error);
        }
        assert_eq!(instant(&json!(1800000000), 1), None);
        assert_eq!(instant(&json!(-1), 1_000), None);
    }
}
