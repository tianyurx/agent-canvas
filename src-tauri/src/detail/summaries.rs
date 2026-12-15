//! Only provider display summaries reach the inspector. An empty row records
//! that thinking occurred without implying that its contents are available.
use super::{activity, Activity, Value, MAX_TEXT, RECORD_EVENTS};

fn row<'a>(at: i64, provider: &str, parts: impl Iterator<Item = &'a str>) -> Activity {
    let mut text = String::new();
    for part in parts
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(RECORD_EVENTS)
    {
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.extend(part.chars().take(MAX_TEXT + 1));
        if text.len() > 4 * MAX_TEXT {
            break;
        }
    }
    activity("thinking", at, &text, provider, false)
}

fn claude(value: &Value, at: i64) -> Option<Activity> {
    let message = &value["message"];
    if value["type"] != "assistant"
        || value["isMeta"] == true
        || value["isCompactSummary"] == true
        || message.get("role").is_some_and(|r| r != "assistant")
    {
        return None;
    }
    let parts = message["content"].as_array()?;
    if !parts
        .iter()
        .any(|p| matches!(p["type"].as_str(), Some("thinking" | "redacted_thinking")))
    {
        return None;
    }
    // Older clients can return raw thinking. Require a known summarized
    // Claude family. Redactions and signatures are never display fields.
    let mut model = message["model"].as_str().unwrap_or_default().split('-');
    let summarized = matches!(
        (model.next(), model.next(), model.next()),
        (
            Some("claude"),
            Some("sonnet" | "opus" | "haiku" | "fable" | "mythos"),
            Some("4" | "5")
        )
    );
    Some(row(
        at,
        "Claude",
        parts
            .iter()
            .filter(|p| {
                summarized
                    && p["type"] == "thinking"
                    && p.get("display").is_none_or(|v| v == "summarized")
            })
            .filter_map(|p| p["thinking"].as_str()),
    ))
}

pub(super) fn local(value: &Value, at: i64) -> Option<Activity> {
    let item = &value["payload"];
    match (value["type"].as_str(), item["type"].as_str()) {
        (Some("response_item"), Some("reasoning")) => Some(row(
            at,
            "Codex",
            item["summary"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|p| p["type"] == "summary_text")
                .filter_map(|p| p["text"].as_str()),
        )),
        (Some("event_msg"), Some("agent_reasoning")) => {
            Some(row(at, "Codex", item["text"].as_str().into_iter()))
        }
        (Some("assistant"), _) => claude(value, at),
        _ => None,
    }
}

pub(super) fn conductor(content: &Value, at: i64) -> Option<Activity> {
    if content["type"] != "agent" {
        return None;
    }
    let raw = &content["rawPayload"];
    if let Some(event) = raw.get("event") {
        let item = &event["item"];
        return (event["type"] == "item.completed" && item["type"] == "reasoning")
            .then(|| row(at, "Codex", item["text"].as_str().into_iter()));
    }
    claude(raw, at)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn codex_exposes_only_typed_summaries_and_never_the_encrypted_or_raw_body() {
        let v = json!({"type":"response_item","payload":{"type":"reasoning","encrypted_content":"hidden",
            "summary":[{"type":"summary_text","text":" Check release "},{"type":"reasoning_text","text":"hidden"},
                {"type":"summary_text","text":"Check screenshots"},{"text":"hidden"}],
            "content":[{"type":"reasoning_text","text":"hidden"}]}});
        let r = local(&v, 3).unwrap();
        assert_eq!(r.text, "Check release\n\nCheck screenshots");
        assert_eq!(r.kind, "thinking");
        assert!(!serde_json::to_string(&r).unwrap().contains("hidden"));
        assert!(local(&json!({"type":"event_msg","payload":{"type":"agent_reasoning_raw_content","text":"hidden"}}),4).is_none());
        assert_eq!(local(&json!({"type":"response_item","payload":{"type":"reasoning","encrypted_content":"hidden"}}),4).unwrap().text,"");
        let long = json!({"type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"读".repeat(9000)}]}});
        let r = local(&long, 4).unwrap();
        assert!(r.report.is_none());
        assert_eq!(r.text.chars().count(), MAX_TEXT + 1);
    }

    #[test]
    fn claude_summary_requires_recognized_model_and_assistant_envelope() {
        let mut a = json!({"type":"assistant","message":{"role":"assistant","model":"claude-sonnet-4-5","content":[
            {"type":"redacted_thinking","data":"hidden","thinking":"hidden"},
            {"type":"thinking","thinking":"Review the build","signature":"hidden"},
            {"type":"thinking","thinking":"hidden","display":"omitted"}]}});
        assert_eq!(local(&a, 4).unwrap().text, "Review the build");
        assert_eq!(
            conductor(&json!({"type":"agent","rawPayload":a}), 4)
                .unwrap()
                .text,
            "Review the build"
        );
        a["message"]["model"] = json!("unknown");
        assert!(local(&a, 4).unwrap().text.is_empty());
        a["message"]["role"] = json!("user");
        assert!(local(&a, 4).is_none());
        a["type"] = json!("user");
        assert!(local(&a, 4).is_none());
    }

    #[test]
    fn conductor_only_uses_completed_reasoning_items() {
        let mut v = json!({"type":"agent","rawPayload":{"event":{"type":"item.started",
            "item":{"type":"reasoning","text":"Verify samples","content":"hidden"}}}});
        assert!(conductor(&v, 4).is_none());
        v["rawPayload"]["event"]["type"] = json!("item.completed");
        assert_eq!(conductor(&v, 4).unwrap().text, "Verify samples");
        v["type"] = json!("userMessage");
        assert!(conductor(&v, 4).is_none());
    }
}
