//! Keep only a short, filtered assignment from a parent tool call. No transcript fallback.
use super::{valid_id, Agent, HashMap, PathBuf, ToolIndex, Value};

#[derive(Default)]
pub(super) struct Assignments {
    pending: HashMap<String, Option<String>>,
    children: HashMap<String, Option<String>>,
}

fn excerpt(text: &str) -> Option<String> {
    let text = text.trim().lines().next()?.trim();
    let clause = text.split(['。', '！', '？', ';', '；']).next()?.trim();
    let lower = clause.to_ascii_lowercase();
    if clause.chars().count() < 3
        || clause.contains(['/', '\\', '@', '=', '<', '>', '`', '{', '}', '|'])
        || clause
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        || [
            "password",
            "secret",
            "token",
            "bearer",
            "api_key",
            "api-key",
            "apikey",
            "private key",
            "sk-",
            "ghp_",
            "密码",
            "密钥",
            "令牌",
        ]
        .iter()
        .any(|s| lower.contains(s))
        || clause
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|s| s.len() > 24 || (s.len() >= 7 && s.bytes().all(|b| b.is_ascii_digit())))
    {
        return None;
    }
    Some(clause.chars().take(120).collect())
}

fn insert(map: &mut HashMap<String, Option<String>>, id: &str, task: String) {
    if !valid_id(id) || map.len() >= 1024 {
        return;
    }
    let saved = map
        .entry(id.to_string())
        .or_insert_with(|| Some(task.clone()));
    if saved.as_ref() != Some(&task) {
        *saved = None;
    }
}

impl Assignments {
    fn begin(&mut self, id: &Value, text: Option<&str>) {
        if let (Some(call), Some(label)) = (id.as_str(), text.and_then(excerpt)) {
            insert(&mut self.pending, call, label)
        }
    }
    fn finish(&mut self, call: &Value, child: &Value) {
        let (Some(call), Some(child)) = (call.as_str(), child.as_str()) else {
            return;
        };
        if let Some(Some(label)) = self.pending.remove(call) {
            insert(&mut self.children, child, label)
        }
    }
    pub(super) fn observe(&mut self, row: &Value) {
        let p = &row["payload"];
        match (row["type"].as_str(), p["type"].as_str()) {
            (Some("response_item"), Some("function_call")) if p["name"] == "spawn_agent" => {
                let parsed;
                let input = if let Some(s) = p["arguments"].as_str() {
                    let Ok(v) = serde_json::from_str::<Value>(s) else {
                        return;
                    };
                    parsed = v;
                    &parsed
                } else {
                    &p["arguments"]
                };
                self.begin(
                    &p["call_id"],
                    input["description"]
                        .as_str()
                        .or_else(|| input["message"].as_str())
                        .or_else(|| input["items"][0]["text"].as_str())
                        .or_else(|| input["task_name"].as_str()),
                )
            }
            (Some("response_item"), Some("function_call_output")) if !self.pending.is_empty() => {
                let output = &p["output"];
                if let Some(s) = output.as_str() {
                    if let Ok(v) = serde_json::from_str::<Value>(s) {
                        self.finish(&p["call_id"], &v["agent_id"])
                    }
                } else {
                    self.finish(&p["call_id"], &output["agent_id"])
                }
            }
            (Some("event_msg"), Some("collab_agent_spawn_end")) => {
                if let Some(id) = p["new_thread_id"].as_str() {
                    if let Some(prompt) = p["prompt"].as_str().and_then(excerpt) {
                        insert(&mut self.children, id, prompt)
                    }
                }
            }
            (Some("assistant"), _) => {
                if let Some(parts) = row["message"]["content"].as_array() {
                    for part in parts {
                        if part["type"] == "tool_use"
                            && matches!(part["name"].as_str(), Some("Agent" | "Task"))
                        {
                            self.begin(&part["id"], part["input"]["description"].as_str())
                        }
                    }
                }
            }
            (Some("user"), _) if row["toolUseResult"]["agentId"].is_string() => {
                if let Some([part]) = row["message"]["content"].as_array().map(Vec::as_slice) {
                    if part["type"] == "tool_result" && part["is_error"] != true {
                        self.finish(&part["tool_use_id"], &row["toolUseResult"]["agentId"])
                    }
                }
            }
            _ => (),
        }
    }
    pub(super) fn pending(&self) -> bool {
        !self.pending.is_empty()
    }
}

impl ToolIndex {
    pub fn apply_task_hints(&self, files: &HashMap<String, PathBuf>, agents: &mut [Agent]) {
        // ID equality alone is insufficient across projects, providers and nested delegations.
        let mut parents = HashMap::new();
        for a in agents.iter() {
            if let Some(log) = files.get(&a.id).and_then(|p| self.logs.get(p)) {
                if !log.assignments.children.is_empty() {
                    parents
                        .entry(a.id.clone())
                        .and_modify(|v| *v = None)
                        .or_insert(Some((
                            a.provider.clone(),
                            a.space.clone(),
                            &log.assignments.children,
                        )));
                }
            }
        }
        for child in agents
            .iter_mut()
            .filter(|a| a.kind == "child" && a.previous_title.is_none() && a.linked)
        {
            let Some(Some((provider, space, tasks))) =
                child.parent.as_ref().and_then(|id| parents.get(id))
            else {
                continue;
            };
            if provider == &child.provider && space == &child.space && !child.sid.is_empty() {
                child.task_hint = tasks.get(&child.sid).cloned().flatten();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn matches_out_of_order_by_call_and_child_ignoring_chats() {
        let mut log = super::super::Log::default();
        for (id, text) in [
            ("a", "检查登录回调。不要操作线上环境"),
            ("b", "Test layout"),
            ("c", "DB_PASSWORD=DEMO"),
        ] {
            log.parse(json!({"type":"response_item","payload":{"type":"function_call","name":"spawn_agent","call_id":id,"arguments":json!({"message":text}).to_string()}}).to_string().as_bytes());
        }
        for (call, id) in [
            ("other", "unknown"),
            ("b", "two"),
            ("a", "one"),
            ("c", "sensitive"),
        ] {
            log.parse(json!({"type":"response_item","payload":{"type":"function_call_output","call_id":call,"output":json!({"agent_id":id}).to_string()}}).to_string().as_bytes());
        }
        log.parse(br#"{"type":"user","message":{"content":"spawn_agent"}} "#);
        assert_eq!(log.assignments.children.len(), 2);
        assert_eq!(
            log.assignments.children["one"].as_deref(),
            Some("检查登录回调")
        );
        let mut index = ToolIndex::default();
        let path = PathBuf::from("dummy");
        index.logs.insert(path.clone(), log);
        let parent = Agent {
            id: "p".into(),
            provider: "codex".into(),
            ..Agent::default()
        };
        let child = Agent {
            id: "c".into(),
            kind: "child".into(),
            provider: "codex".into(),
            parent: Some("p".into()),
            sid: "two".into(),
            linked: true,
            ..Agent::default()
        };
        let mut agents = [
            parent,
            child.clone(),
            Agent {
                previous_title: Some("manual".into()),
                ..child.clone()
            },
            Agent {
                space: "other".into(),
                ..child.clone()
            },
            Agent {
                parent: None,
                ..child.clone()
            },
            Agent {
                provider: "claude".into(),
                ..child
            },
        ];
        index.apply_task_hints(&HashMap::from([("p".into(), path)]), &mut agents);
        assert_eq!(agents[1].task_hint.as_deref(), Some("Test layout"));
        assert!(agents[2..].iter().all(|a| a.task_hint.is_none()));
    }

    #[test]
    fn claude_descriptions_only_and_conflicting_or_sensitive_assignments() {
        let mut log = super::super::Log::default();
        log.parse(br#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"one","name":"Agent","input":{"description":"Check billing","prompt":"never use this"}}]}}"#);
        log.parse(br#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"one"}]},"toolUseResult":{"agentId":"child"}}"#);
        assert_eq!(
            log.assignments.children["child"].as_deref(),
            Some("Check billing")
        );
        for text in [
            "Check a@b.test",
            "Read /private/data",
            "access_token:DEMO",
            "API_KEY=DEMO",
            "电话 1234567890",
        ] {
            assert_eq!(excerpt(text), None)
        }
        for prompt in ["Check styling", "Run checks"] {
            log.parse(json!({"type":"event_msg","payload":{"type":"collab_agent_spawn_end","new_thread_id":"cid","prompt":prompt}}).to_string().as_bytes());
        }
        assert_eq!(log.assignments.children["cid"], None);
    }
}
