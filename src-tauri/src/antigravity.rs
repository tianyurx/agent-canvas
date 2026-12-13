use crate::{
    detail::{activity, Activity},
    discovery::{millis, uuid, Agent},
};
use serde_json::Value;
use std::{
    fs::{self, Metadata},
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

const VARIANTS: [(&str, &str, &str); 3] = [
    ("app", "antigravity", "App"),
    ("ide", "antigravity-ide", "IDE"),
    ("cli", "antigravity-cli", "CLI"),
];
const TRANSCRIPT: &str = "transcript.jsonl";
const ID_PREFIX: &str = "l:antigravity:";
const RECENT_MILLIS: i64 = 90_000;
const MAX_TOOLS_PER_ROW: usize = 23;

fn plain_metadata(path: &Path) -> Option<Metadata> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if metadata.file_type().is_symlink() {
        return None;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return None;
        }
    }
    Some(metadata)
}

fn directory(path: &Path) -> bool {
    plain_metadata(path).is_some_and(|metadata| metadata.is_dir())
}

fn gemini_root(home: &Path) -> Option<PathBuf> {
    if !home.is_absolute()
        || home.components().any(|part| part == Component::ParentDir)
        || !home
            .ancestors()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .all(directory)
    {
        return None;
    }
    let gemini = home.join(".gemini");
    directory(&gemini).then_some(gemini)
}

fn variant_brain(gemini: &Path, variant: &str) -> Option<PathBuf> {
    let variant = gemini.join(variant);
    if !directory(&variant) {
        return None;
    }
    let brain = variant.join("brain");
    directory(&brain).then_some(brain)
}

fn transcript_path(session: &Path) -> PathBuf {
    session
        .join(".system_generated")
        .join("logs")
        .join(TRANSCRIPT)
}

fn transcript_metadata(session: &Path) -> Option<(PathBuf, Metadata)> {
    if !directory(session) {
        return None;
    }
    let system = session.join(".system_generated");
    if !directory(&system) || !directory(&system.join("logs")) {
        return None;
    }
    let path = transcript_path(session);
    let metadata = plain_metadata(&path)?;
    metadata.is_file().then_some((path, metadata))
}

pub(crate) fn discover(home: &Path, since: i64, now: i64) -> Vec<(Agent, PathBuf)> {
    let Some(gemini) = gemini_root(home) else {
        return Vec::new();
    };
    let mut agents = Vec::new();
    for (variant, folder, label) in VARIANTS {
        let Some(brain) = variant_brain(&gemini, folder) else {
            continue;
        };
        let Ok(entries) = fs::read_dir(brain) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(sid) = name.to_str().filter(|name| uuid(name)) else {
                continue;
            };
            let Some((path, metadata)) = transcript_metadata(&entry.path()) else {
                continue;
            };
            let Some(updated) = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .and_then(|duration| i64::try_from(duration.as_millis()).ok())
                .filter(|updated| *updated >= since)
            else {
                continue;
            };
            let status = if now.saturating_sub(updated) < RECENT_MILLIS {
                "recent"
            } else {
                "quiet"
            };
            agents.push((
                Agent {
                    id: format!("{ID_PREFIX}{variant}:{sid}"),
                    sid: sid.into(),
                    title: format!("Antigravity {label} · {}", &sid[..8]),
                    provider: "antigravity".into(),
                    space: "local:antigravity".into(),
                    kind: "local".into(),
                    status: status.into(),
                    updated,
                    linked: true,
                    ..Agent::default()
                },
                path,
            ));
        }
    }
    agents
}

pub(crate) fn validate(home: &Path, id: &str, path: &Path) -> bool {
    let Some((variant, sid)) = id.strip_prefix(ID_PREFIX).and_then(|id| id.split_once(':')) else {
        return false;
    };
    let Some((_, folder, _)) = VARIANTS.iter().find(|(key, _, _)| *key == variant) else {
        return false;
    };
    if !uuid(sid) {
        return false;
    }
    let session = home.join(".gemini").join(folder).join("brain").join(sid);
    if path != transcript_path(&session) {
        return false;
    }
    gemini_root(home)
        .and_then(|gemini| variant_brain(&gemini, folder))
        .and_then(|_| transcript_metadata(&session))
        .is_some()
}

fn role(row: &Value) -> Option<&'static str> {
    match (row["type"].as_str(), row["source"].as_str()) {
        (Some("USER_INPUT"), Some("USER_EXPLICIT")) => Some("user"),
        (Some("PLANNER_RESPONSE"), Some("MODEL")) => Some("assistant"),
        _ => None,
    }
}

fn transcript_text<'a>(row: &'a Value, kind: &str) -> Option<&'a str> {
    let mut text = row["content"].as_str()?;
    if kind == "user" {
        if let Some((_, request)) = text.split_once("<USER_REQUEST>") {
            text = request.split_once("</USER_REQUEST>")?.0;
        }
    }
    let end = [
        "<ADDITIONAL_METADATA>",
        "<USER_CONTEXT>",
        "<SYSTEM_CONTEXT>",
        "<INTERNAL_CONTEXT>",
        "<SYSTEM_REMINDER>",
        "<system-reminder>",
        "<THINKING>",
        "<thinking>",
    ]
    .iter()
    .filter_map(|tag| text.find(tag))
    .min()
    .unwrap_or(text.len());
    let text = text[..end].trim();
    (!text.is_empty()).then_some(text)
}

pub(crate) fn events(row: &Value) -> Vec<Activity> {
    let Some(kind) = role(row) else {
        return Vec::new();
    };
    let at = row["created_at"].as_str().map_or(0, millis);
    let mut events = Vec::new();
    if let Some(text) = transcript_text(row, kind) {
        events.push(activity(kind, at, text, "", false));
    }
    if kind == "assistant" {
        events.extend(
            row["tool_calls"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|call| call["name"].as_str())
                .filter(|name| {
                    !name.is_empty()
                        && name.len() <= 160
                        && name
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
                })
                .take(MAX_TOOLS_PER_ROW)
                .map(|name| activity("tool", at, "", name, false)),
        );
    }
    events
}

pub(crate) fn output_tokens(row: &Value) -> Option<u64> {
    if role(row) == Some("assistant") {
        row["output_tokens"].as_u64()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SID: &str = "a1b2c3d4-1111-4111-8111-111111111111";
    const OTHER: &str = "a1b2c3d4-2222-4222-8222-222222222222";
    const APP_ID: &str = "l:antigravity:app:a1b2c3d4-1111-4111-8111-111111111111";
    const STAMP: &str = "2026-01-01T00:00:00Z";

    struct Home(PathBuf);

    impl Home {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "canvas-antigravity-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn session(&self, folder: &str, sid: &str) -> PathBuf {
            self.0.join(".gemini").join(folder).join("brain").join(sid)
        }

        fn log(&self, folder: &str, sid: &str) -> PathBuf {
            let log = transcript_path(&self.session(folder, sid));
            fs::create_dir_all(log.parent().unwrap()).unwrap();
            fs::write(&log, b"fixture").unwrap();
            log
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn indexes_only_exact_variants_and_fresh_transcripts() {
        let home = Home::new();
        let app = home.log("antigravity", SID);
        home.log("antigravity-ide", SID);
        home.log("antigravity-cli", SID);
        home.log("antigravity-other", SID);
        home.log("antigravity", "not-a-uuid");
        home.log("antigravity", &format!(".{SID}"));
        let different = transcript_path(&home.session("antigravity", OTHER));
        fs::create_dir_all(different.parent().unwrap()).unwrap();
        fs::write(
            different.with_file_name("transcript_full.jsonl"),
            b"fixture",
        )
        .unwrap();
        fs::write(different.with_extension("pb"), b"fixture").unwrap();
        let discovered = discover(&home.0, 0, 0);
        assert_eq!(discovered.len(), 3);
        for ((variant, _, label), (agent, path)) in VARIANTS.iter().zip(discovered) {
            assert_eq!(agent.id, format!("{ID_PREFIX}{variant}:{SID}"));
            assert_eq!(agent.title, format!("Antigravity {label} · a1b2c3d4"));
            assert_eq!(agent.sid, SID);
            assert_eq!(agent.provider, "antigravity");
            assert_eq!(agent.space, "local:antigravity");
            assert_eq!(agent.kind, "local");
            assert_eq!(agent.status, "recent");
            assert!(agent.linked);
            assert!(validate(&home.0, &agent.id, &path));
        }
        assert!(!validate(&home.0, &format!("{ID_PREFIX}ide:{SID}"), &app));
        assert!(!validate(&home.0, APP_ID, &different));
        assert_eq!(discover(&home.0, 0, i64::MAX)[0].0.status, "quiet");
        assert!(discover(&home.0, i64::MAX, i64::MAX).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_at_every_transcript_segment_on_scan_and_read() {
        use std::os::unix::fs::symlink;

        for depth in 1..=7 {
            let home = Home::new();
            let log = home.log("antigravity", SID);
            let path = log.ancestors().nth(7 - depth).unwrap();
            let moved = path.with_extension("moved");
            fs::rename(path, &moved).unwrap();
            symlink(&moved, path).unwrap();
            assert!(discover(&home.0, 0, 0).is_empty(), "segment {depth}");
            assert!(!validate(&home.0, APP_ID, &log), "segment {depth}");
        }
    }

    #[test]
    fn shows_only_user_request_assistant_text_and_tool_names() {
        let user = json!({"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":STAMP,
            "content":"<USER_REQUEST>\nKeep this request\n</USER_REQUEST>\n<ADDITIONAL_METADATA>Private</ADDITIONAL_METADATA>",
            "tool_calls":[{"name":"skip_user_tool"}],"output_tokens":999
        });
        let user_events = events(&user);
        assert_eq!(user_events.len(), 1);
        assert_eq!(user_events[0].kind, "user");
        assert_eq!(user_events[0].text, "Keep this request");
        assert_eq!(user_events[0].at, millis(STAMP));
        assert_eq!(output_tokens(&user), None);

        let model = json!({"type":"PLANNER_RESPONSE","source":"MODEL","created_at":STAMP,
            "status":"DONE","content":"Visible reply\n<INTERNAL_CONTEXT>Private</INTERNAL_CONTEXT>",
            "thinking":"Private chain","output_tokens":12,"tool_calls":[
                {"name":"open_file","args":{"path":"Private path"}},
                {"name":"Not a tool identifier","args":{"path":"Private path"}}
            ]
        });
        let model_events = events(&model);
        assert_eq!(model_events.len(), 2);
        assert_eq!(model_events[0].kind, "assistant");
        assert_eq!(model_events[0].text, "Visible reply");
        assert_eq!(model_events[1].kind, "tool");
        assert_eq!(model_events[1].name, "open_file");
        assert!(model_events[1].text.is_empty());
        assert_eq!(output_tokens(&model), Some(12));

        for row in [
            json!({"type":"GENERIC","source":"MODEL","content":"Generic log","output_tokens":1}),
            json!({"type":"PLANNER_RESPONSE","source":"USER_EXPLICIT","content":"Wrong source","output_tokens":1}),
            json!({"type":"USER_INPUT","source":"USER_EXPLICIT","content":"<USER_REQUEST>Incomplete"}),
        ] {
            assert!(events(&row).is_empty());
            assert_eq!(output_tokens(&row), None);
        }
    }
}
