// Only ACP's typed model selector is eligible. Never infer a mode, permission,
// provider or account selector from its name.
use super::*;

pub(crate) const UNAVAILABLE: &str =
    "Could not verify this model in the new ACP session. No prompt was sent. Check the client and create a new agent.";
const MISSING: &str = "No usable ACP model selector. Check sign-in or use the client default.";
pub(crate) type Pin = (String, String);

pub(crate) fn valid(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    s.len() <= 128
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:/@+-".contains(&b))
        && !["sk-", "ghp_", "github_pat_", "https:", "http:"]
            .iter()
            .any(|p| lower.starts_with(p))
}

// Qwen qualifies an option as "model(provider)". These values are sent
// as ACP JSON only. The command-line model validator remains independent.
pub(crate) fn valid_model(value: &str) -> bool {
    if value.len() > 128 {
        return false;
    }
    if let Some((name, suffix)) = value.split_once('(') {
        valid(name) && suffix.strip_suffix(')').is_some_and(valid)
    } else {
        valid(value)
    }
}

fn selector(reply: &Value) -> Option<Value> {
    let fields = reply["configOptions"].as_array()?;
    let mut candidates = fields.iter().filter(|f| f["category"] == "model");
    let field = candidates.next()?;
    let key = field["id"].as_str()?;
    if candidates.next().is_some()
        || !valid(key)
        || field["type"] != "select"
        || fields.iter().filter(|f| f["id"] == key).count() != 1
    {
        return None;
    }
    let current = field["currentValue"].as_str()?;
    let options = field["options"].as_array()?;
    let groups = options.first()?.get("options").is_some();
    let mut values = Vec::new();
    let mut seen_groups = std::collections::HashSet::new();
    for entry in options {
        let items = if groups {
            if entry.get("value").is_some() || !seen_groups.insert(entry["group"].as_str()?) {
                return None;
            }
            entry["options"].as_array()?.as_slice()
        } else {
            std::slice::from_ref(entry)
        };
        for item in items {
            let value = item["value"].as_str()?;
            if item.get("options").is_some()
                || !valid_model(value)
                || values.contains(&value)
                || values.len() >= 256
            {
                return None;
            }
            values.push(value);
        }
    }
    if !values.contains(&current) {
        return None;
    }
    Some(json!({"configId":key,"current":current,"models":values}))
}

pub(super) fn discover(
    peer: &mut Peer<impl Write, impl BufRead>,
    cwd: &str,
) -> Result<Value, String> {
    let session = new_session(peer, cwd, &AtomicBool::new(false))?;
    selector(&session).ok_or_else(|| MISSING.into())
}

pub(super) fn confirm(
    peer: &mut Peer<impl Write, impl BufRead>,
    session: &Value,
    pin: &Pin,
) -> Result<(), String> {
    let (key, model) = pin;
    let catalog = selector(session).ok_or(UNAVAILABLE)?;
    if catalog["configId"] != key.as_str()
        || !catalog["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == model.as_str())
    {
        return Err(UNAVAILABLE.into());
    }
    if catalog["current"] == model.as_str() {
        return Ok(());
    }
    peer.send(
        json!({"jsonrpc":"2.0","id":4,"method":"session/set_config_option",
        "params":{"sessionId":session["sessionId"],"configId":key,"value":model}}),
    )?;
    let updated = selector(&peer.response(4)?).ok_or(UNAVAILABLE)?;
    if updated["configId"] != key.as_str() || updated["current"] != model.as_str() {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn options(current: &str) -> Value {
        json!({"sessionId":"test","configOptions":[
          {"id":"mode","category":"mode","type":"select","currentValue":"ask"},
          {"id":"active","category":"model","type":"select","currentValue":current,
           "options":[{"value":"base(openai)"},{"value":"fixture-coder(openai)"}]}]})
    }
    fn frames(rows: Vec<(i64, Value)>) -> Cursor<Vec<u8>> {
        let mut data = Vec::new();
        for (id, result) in rows {
            writeln!(data, "{}", json!({"id":id,"jsonrpc":"2.0","result":result})).unwrap();
        }
        Cursor::new(data)
    }
    fn history(data: &[u8]) -> Vec<Value> {
        data.split(|c| *c == b'\n')
            .filter(|s| !s.is_empty())
            .map(|s| serde_json::from_slice(s).unwrap())
            .collect()
    }
    #[test]
    fn discovery_only_opens_an_empty_session_and_filters_metadata() {
        let mut catalog = options("base(openai)");
        catalog["configOptions"][1]["options"] = json!([
            {"group":"basic","options":[{"value":"base(openai)","description":"not for the UI"}]},
            {"group":"pro","options":[{"value":"coder"}]}]);
        let mut peer = Peer::new(
            Vec::new(),
            frames(vec![(1, json!({"protocolVersion":1})), (2, catalog)]),
        );
        assert_eq!(
            discover(&mut peer, "/test").unwrap(),
            json!({"configId":"active","current":"base(openai)","models":["base(openai)","coder"]})
        );
        let sent = history(&peer.input);
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[1]["method"], "session/new");
        assert_eq!(sent[1]["params"]["mcpServers"], json!([]));
    }
    #[test]
    fn reject_ambiguous_ids_non_model_fields_and_legacy_options() {
        let mut duplicate = options("base(openai)");
        duplicate["configOptions"][0]["id"] = json!("active");
        assert!(selector(&duplicate).is_none());
        assert!(selector(&options("missing")).is_none());
        for value in [
            "base(openai)",
            "sk-fixture",
            "http://example",
            "invalid\n",
            "--flag",
            "a(b)(c)",
        ] {
            let mut invalid = options("base(openai)");
            invalid["configOptions"][1]["options"][1]["value"] = json!(value);
            assert!(selector(&invalid).is_none());
        }
        let mut invalid = options("base(openai)");
        invalid["configOptions"][1]["category"] = json!("model_config");
        assert!(selector(&invalid).is_none());
        assert!(selector(&json!({"models":{"currentModelId":"base"}})).is_none());
    }
    #[test]
    fn pin_is_verified_before_the_only_prompt_and_never_silently_replaced() {
        let desired = "fixture-coder(openai)";
        for (initial, after, ok) in [
            ("base(openai)", desired, true),
            (desired, "", true),
            ("base(openai)", "base(openai)", false),
            ("missing", desired, false),
            ("base(openai)", "", false),
        ] {
            let mut rows = vec![(1, json!({"protocolVersion":1})), (2, options(initial))];
            if !after.is_empty() {
                rows.push((4, options(after)));
            }
            let mut peer = Peer::new(Vec::new(), frames(rows));
            let result = start(
                &mut peer,
                "/test",
                "private fixture",
                &AtomicBool::new(false),
                Some(&("active".into(), desired.into())),
            );
            let sent = history(&peer.input);
            if !ok {
                assert_eq!(result.unwrap_err(), UNAVAILABLE);
                assert!(!String::from_utf8(peer.input)
                    .unwrap()
                    .contains("private fixture"));
                continue;
            }
            assert_eq!(result.unwrap(), "test");
            assert_eq!(sent.last().unwrap()["method"], "session/prompt");
            if initial != desired {
                assert_eq!(sent.len(), 4);
                assert_eq!(sent[2]["method"], "session/set_config_option");
                assert_eq!(
                    sent[2]["params"],
                    json!({"configId":"active","value":desired,"sessionId":"test"})
                );
            } else {
                assert_eq!(sent.len(), 3);
            }
        }
    }
}
