// Outbound-only desktop alerts. Web content cannot choose a host or supply message text.
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Write,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::State;

const INVALID: &str = "Invalid destination.";
const UNKNOWN: &str = "Alert unconfirmed.";
const OFF: &str = "Alerts unavailable.";
const LIMIT: Duration = Duration::from_secs(30);
const MAX_RESPONSE: usize = 65536;

#[derive(Deserialize)]
#[serde(tag = "provider", rename_all = "lowercase", deny_unknown_fields)]
pub enum Destination {
    Telegram { secret: String, chat: String },
    Discord { secret: String },
}
#[derive(Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Event {
    Question,
    Reply,
    Error,
    Due,
    Ready,
    Accepted,
}
impl Event {
    fn key(self) -> &'static str {
        match self {
            Self::Question => "question",
            Self::Reply => "reply",
            Self::Error => "error",
            Self::Due => "due",
            Self::Ready => "ready",
            Self::Accepted => "accepted",
        }
    }
}

struct Session {
    destination: Arc<Destination>,
    ticket: String,
    // Only chosen categories get a rate-limit entry.
    enabled: HashMap<Event, Option<Instant>>,
}
#[derive(Default)]
pub struct Alerts(Mutex<Option<Session>>);

fn digits(s: &str) -> bool {
    !s.is_empty() && !s.starts_with('0') && s.bytes().all(|c| c.is_ascii_digit())
}
fn token(s: &str, min: usize) -> bool {
    (min..=128).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

impl Destination {
    fn valid(&self) -> bool {
        match self {
            Self::Telegram { secret, chat } => {
                digits(chat)
                    && chat.parse::<u64>().is_ok_and(|id| id < 1 << 52)
                    && secret.split_once(':').is_some_and(|(id, key)| {
                        digits(id) && (5..=16).contains(&id.len()) && token(key, 30)
                    })
            }
            Self::Discord { secret } => secret
                .strip_prefix("https://discord.com/api/webhooks/")
                .and_then(|s| s.split_once('/'))
                .is_some_and(|(id, key)| {
                    digits(id) && (17..=20).contains(&id.len()) && token(key, 50)
                }),
        }
    }

    fn config(&self, kind: Option<Event>) -> Result<String, &'static str> {
        if !self.valid() {
            return Err(INVALID);
        }
        let messages: Value =
            serde_json::from_str(include_str!("../../src/alertMessages.json")).map_err(|_| OFF)?;
        let text = messages[kind.map_or("test", Event::key)]
            .as_str()
            .ok_or(OFF)?;
        let (url, payload) = match self {
            Self::Telegram { secret, chat } => (
                format!("https://api.telegram.org/bot{secret}/sendMessage"),
                json!({"chat_id":chat,"text":text,"protect_content":true}),
            ),
            Self::Discord { secret } => (
                format!("{secret}?wait=true"),
                json!({"content":text,"allowed_mentions":{"parse":[]}}),
            ),
        };
        // curl --config reads quoted options on stdin, including the token and target.
        let data = serde_json::to_string(&payload.to_string()).map_err(|_| OFF)?;
        Ok(format!("url = \"{url}\"\ndata = {data}\n"))
    }

    fn confirmed(&self, output: &[u8]) -> bool {
        let Some(body) = output.strip_suffix(b"\n200") else {
            return false;
        };
        if body.len() > MAX_RESPONSE {
            return false;
        }
        let Ok(receipt) = serde_json::from_slice::<Value>(body) else {
            return false;
        };
        match self {
            Self::Telegram { chat, .. } => {
                let result = &receipt["result"];
                receipt["ok"] == true
                    && result["message_id"].as_u64().is_some_and(|n| n > 0)
                    && result["chat"]["type"] == "private"
                    && result["chat"]["id"]
                        .as_u64()
                        .is_some_and(|id| id.to_string() == *chat)
            }
            Self::Discord { secret } => {
                let webhook = secret.split('/').nth(5);
                receipt["id"]
                    .as_str()
                    .is_some_and(|id| digits(id) && (17..=20).contains(&id.len()))
                    && webhook.is_some()
                    && receipt["webhook_id"].as_str() == webhook
            }
        }
    }

    fn send(&self, kind: Option<Event>) -> Result<(), &'static str> {
        let input = self.config(kind)?;
        let mut child = curl_command()?.spawn().map_err(|_| UNKNOWN)?;
        let written = child
            .stdin
            .take()
            .ok_or(UNKNOWN)?
            .write_all(input.as_bytes());
        let output = child.wait_with_output().map_err(|_| UNKNOWN)?;
        if written.is_ok() && output.status.success() && self.confirmed(&output.stdout) {
            Ok(())
        } else {
            Err(UNKNOWN)
        }
    }
}

fn curl_command() -> Result<Command, &'static str> {
    let mut cmd = Command::new(crate::runtime::curl().ok_or(OFF)?);
    cmd.env_clear()
        .args([
            "--disable",
            "--silent",
            "--proto",
            "=https",
            "--connect-timeout",
            "4",
            "--max-time",
            "8",
            "--max-filesize",
            "65536",
            "--header",
            "Content-Type: application/json",
            "--write-out",
            "\\n%{response_code}",
            "--config",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    Ok(cmd)
}

impl Alerts {
    fn enable(&self, ticket: &str, events: Vec<Event>) -> Result<(), &'static str> {
        let mut guard = self.0.lock().map_err(|_| OFF)?;
        let session = guard
            .as_mut()
            .filter(|s| s.ticket == ticket && s.enabled.is_empty())
            .ok_or(OFF)?;
        if events.is_empty() {
            return Err(OFF);
        }
        let mut enabled = HashMap::new();
        for event in events {
            if enabled.insert(event, None).is_some() {
                return Err(OFF);
            }
        }
        session.enabled = enabled;
        Ok(())
    }

    fn reserve(
        &self,
        ticket: &str,
        event: Event,
        now: Instant,
    ) -> Result<Option<Arc<Destination>>, &'static str> {
        let mut guard = self.0.lock().map_err(|_| OFF)?;
        let session = guard.as_mut().filter(|s| s.ticket == ticket).ok_or(OFF)?;
        let last = session.enabled.get_mut(&event).ok_or(OFF)?;
        if last.is_some_and(|t| now.saturating_duration_since(t) < LIMIT) {
            return Ok(None);
        }
        *last = Some(now);
        Ok(Some(session.destination.clone()))
    }
}

#[tauri::command]
pub async fn alert_test(
    state: State<'_, Alerts>,
    destination: Destination,
) -> Result<String, &'static str> {
    let destination = tauri::async_runtime::spawn_blocking(move || {
        destination.send(None)?;
        Ok::<_, &'static str>(destination)
    })
    .await
    .map_err(|_| UNKNOWN)??;
    let ticket = uuid::Uuid::new_v4().to_string();
    *state.0.lock().map_err(|_| OFF)? = Some(Session {
        destination: Arc::new(destination),
        ticket: ticket.clone(),
        enabled: HashMap::new(),
    });
    Ok(ticket)
}

#[tauri::command]
pub fn alert_enable(
    state: State<'_, Alerts>,
    ticket: String,
    events: Vec<Event>,
) -> Result<(), &'static str> {
    state.enable(&ticket, events)
}

#[tauri::command]
pub fn alert_disconnect(state: State<'_, Alerts>) -> Result<(), &'static str> {
    *state.0.lock().map_err(|_| OFF)? = None;
    Ok(())
}

#[tauri::command]
pub async fn alert_send(
    state: State<'_, Alerts>,
    ticket: String,
    event: Event,
) -> Result<bool, &'static str> {
    let Some(dest) = state.reserve(&ticket, event, Instant::now())? else {
        return Ok(false);
    };
    let result = tauri::async_runtime::spawn_blocking(move || dest.send(Some(event))).await;
    if !matches!(result, Ok(Ok(()))) {
        let mut guard = state.0.lock().map_err(|_| OFF)?;
        if guard.as_ref().is_some_and(|s| s.ticket == ticket) {
            *guard = None;
        }
        return Err(UNKNOWN);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn telegram(chat: &str) -> Destination {
        Destination::Telegram {
            secret: format!("111111:{}", "X".repeat(35)),
            chat: chat.into(),
        }
    }
    fn discord(suffix: &str) -> Destination {
        Destination::Discord {
            secret: format!(
                "https://discord.com/api/webhooks/111111111111111111/{}{suffix}",
                "Z".repeat(68)
            ),
        }
    }

    #[test]
    fn no_groups_arbitrary_hosts_injection_or_free_text() {
        for id in ["", "-10012345", "042", "@name", "1\n", "4503599627370496"] {
            assert_eq!(telegram(id).config(None), Err(INVALID));
        }
        for suffix in [
            "\n",
            "\"",
            "?wait=false",
            "/next",
            "#fragment",
            "@example.org",
            "%0a",
        ] {
            assert_eq!(discord(suffix).config(None), Err(INVALID));
        }
        let wrong = Destination::Discord {
            secret: "https://discord.com.other.invalid/api/webhooks/111111111111111111/xxxxx"
                .into(),
        };
        assert!(!wrong.valid());
        assert!(serde_json::from_str::<Event>(r#""custom message""#).is_err());
        assert!(serde_json::from_str::<Destination>(
            r#"{"provider":"telegram","secret":"","chat":"","text":"extra"}"#
        )
        .is_err());
    }

    fn body(dest: Destination, kind: Option<Event>) -> Value {
        let input = dest.config(kind).unwrap();
        assert_eq!(input.lines().count(), 2);
        let data = input
            .lines()
            .nth(1)
            .unwrap()
            .strip_prefix("data = ")
            .unwrap();
        serde_json::from_str(&serde_json::from_str::<String>(data).unwrap()).unwrap()
    }

    #[test]
    fn fixed_bodies_and_sensitive_options_only_in_stdin() {
        let sample = body(telegram("12345"), None);
        assert_eq!(sample["chat_id"], "12345");
        assert_eq!(sample["protect_content"], true);
        assert!(sample["text"].as_str().unwrap().contains("Test alert"));
        let reply = body(discord(""), Some(Event::Reply));
        assert_eq!(reply["allowed_mentions"], json!({"parse":[]}));
        assert!(reply["content"].as_str().unwrap().contains("new reply"));
        assert!(discord("").config(None).unwrap().contains("?wait=true"));
        if crate::runtime::curl().is_some() {
            let cmd = curl_command().unwrap();
            let args = cmd
                .get_args()
                .map(|s| s.to_str().unwrap())
                .collect::<Vec<_>>();
            assert_eq!(args[0], "--disable");
            assert!(args.ends_with(&["--config", "-"]));
            assert!(!args
                .iter()
                .any(|s| s.contains("://") || s.contains("location") || s.contains("retry")));
        }
    }

    #[test]
    fn require_matching_private_receipts_and_http_200() {
        let good="{\"ok\":true,\"result\":{\"message_id\":5,\"chat\":{\"type\":\"private\",\"id\":12345}}}\n200";
        let bot = telegram("12345");
        assert!(bot.confirmed(good.as_bytes()));
        for bad in [
            good.replace("private", "group"),
            good.replace("12345", "12346"),
            good.replace("true", "false"),
            good.replace("200", "302"),
            good.replace(":5,", ":0,"),
            "{}\n200".into(),
        ] {
            assert!(!bot.confirmed(bad.as_bytes()));
        }
        let hook = "{\"id\":\"222222222222222222\",\"webhook_id\":\"111111111111111111\"}\n200";
        assert!(discord("").confirmed(hook.as_bytes()));
        assert!(!discord("").confirmed(hook.replace('1', "3").as_bytes()));
        assert!(!discord("").confirmed(b"\n204"));
        assert!(!discord("").confirmed(format!("{}{hook}", " ".repeat(MAX_RESPONSE)).as_bytes()));
    }

    #[test]
    fn test_alone_grants_nothing_and_categories_have_independent_limits() {
        let store = Alerts(Mutex::new(Some(Session {
            destination: Arc::new(telegram("12345")),
            ticket: "one".into(),
            enabled: HashMap::new(),
        })));
        let now = Instant::now();
        assert!(store.reserve("one", Event::Question, now).is_err());
        assert!(store.enable("old", vec![Event::Question]).is_err());
        assert!(store.enable("one", vec![]).is_err());
        assert!(store.enable("one", vec![Event::Due, Event::Due]).is_err());
        assert!(store.reserve("one", Event::Due, now).is_err());
        store
            .enable("one", vec![Event::Question, Event::Error])
            .unwrap();
        assert!(store.enable("one", vec![Event::Reply]).is_err());
        assert!(store.reserve("one", Event::Reply, now).is_err());
        assert!(store.reserve("one", Event::Due, now).is_err());
        assert!(store.reserve("one", Event::Ready, now).is_err());
        assert!(store.reserve("one", Event::Accepted, now).is_err());
        assert!(store.reserve("old", Event::Question, now).is_err());
        assert!(store
            .reserve("one", Event::Question, now)
            .unwrap()
            .is_some());
        assert!(store
            .reserve("one", Event::Question, now)
            .unwrap()
            .is_none());
        assert!(store.reserve("one", Event::Error, now).unwrap().is_some());
        assert!(store
            .reserve("one", Event::Question, now + LIMIT)
            .unwrap()
            .is_some());
        *store.0.lock().unwrap() = None;
        assert!(store
            .reserve("one", Event::Question, now + LIMIT + LIMIT)
            .is_err());
    }

    #[test]
    fn playbook_reminders_and_reviews_send_distinct_fixed_statuses() {
        let store = Alerts(Mutex::new(Some(Session {
            destination: Arc::new(telegram("12345")),
            ticket: "one".into(),
            enabled: HashMap::new(),
        })));
        let events: Vec<Event> =
            serde_json::from_str(r#"["question","reply","error","due","ready","accepted"]"#)
                .unwrap();
        store.enable("one", events).unwrap();
        let now = Instant::now();
        for (event, text) in [
            (
                Event::Due,
                "Agent Canvas • A playbook is due. Check Canvas for the next step.",
            ),
            (
                Event::Ready,
                "Agent Canvas • A playbook result is ready for your review in Canvas.",
            ),
            (
                Event::Accepted,
                "Agent Canvas • You reviewed and accepted a completed playbook result.",
            ),
        ] {
            assert_eq!(body(telegram("12345"), Some(event))["text"], text);
            assert_eq!(body(discord(""), Some(event))["content"], text);
            assert!(store.reserve("one", event, now).unwrap().is_some());
            assert!(store.reserve("one", event, now).unwrap().is_none());
            assert!(store.reserve("one", event, now + LIMIT).unwrap().is_some());
        }
    }
}
