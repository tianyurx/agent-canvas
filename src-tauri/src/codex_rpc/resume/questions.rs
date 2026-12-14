//! Server callbacks for one verified, in-progress Codex turn. The app server's
//! request IDs never go to the WebView. A response is not a new turn.
use super::{Transport, UNAVAILABLE};
use crate::questions::{Choice, Field, Pending, Prompt, Route, Submission};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Question {
    id: String,
    header: String,
    question: String,
    is_other: bool,
    is_secret: bool,
    options: Option<Vec<OptionText>>,
}
#[derive(Deserialize)]
struct OptionText {
    label: String,
    description: String,
}
struct Request {
    id: Value,
    fields: Vec<Question>,
    pending: Pending,
}

#[derive(Default)]
pub(super) struct Requests {
    seen: HashSet<String>,
    items: HashSet<String>,
    open: HashMap<String, Request>,
}

fn key(id: &Value) -> Result<String, String> {
    if !(id.is_i64() || id.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 256)) {
        return Err(UNAVAILABLE.into());
    }
    Ok(id.to_string())
}

impl Requests {
    pub(super) fn begin(
        &mut self,
        row: &Value,
        route: &Route,
        sid: &str,
        turn: &str,
    ) -> Result<(), String> {
        let id = key(&row["id"])?;
        let params = &row["params"];
        let item = params["itemId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 256)
            .ok_or(UNAVAILABLE)?;
        if row["method"] != "item/tool/requestUserInput"
            || params["threadId"] != sid
            || params["turnId"] != turn
            || row.get("error").is_some()
            || row.get("result").is_some()
            || self.seen.len() >= 64
            || !self.seen.insert(id.clone())
            || !self.items.insert(item.into())
        {
            return Err(UNAVAILABLE.into());
        }
        let fields: Vec<Question> =
            serde_json::from_value(params["questions"].clone()).map_err(|_| UNAVAILABLE)?;
        let mut visited = HashSet::new();
        let mut prompts = Vec::new();
        for q in &fields {
            if q.is_secret
                || q.id.trim().is_empty()
                || q.id.len() > 256
                || !visited.insert(&q.id)
                || q.question.trim().is_empty()
                || q.header.len() > 256
            {
                return Err(UNAVAILABLE.into());
            }
            let options: Vec<Choice> = q
                .options
                .iter()
                .flatten()
                .map(|o| Choice {
                    label: o.label.clone(),
                    description: o.description.clone(),
                    grant: false,
                })
                .collect();
            prompts.push(Field {
                question: if q.header.is_empty() {
                    q.question.clone()
                } else {
                    format!("{} · {}", q.header, q.question)
                },
                multi: false,
                free: q.is_other || options.is_empty(),
                options,
            });
        }
        let pending = route.open(Prompt{
            title: "Codex needs your input".into(),
            detail:format!("Continue in Codex · Turn …{}\nThe response goes to this Codex thread. Do not enter passwords, tokens or verification codes.",turn.get(turn.len().saturating_sub(8)..).unwrap_or("")),
            fields:prompts, permission:false,
        })?;
        self.open.insert(
            id,
            Request {
                id: row["id"].clone(),
                fields,
                pending,
            },
        );
        Ok(())
    }
    pub(super) fn withdraw(&mut self, id: &Value) {
        if let Ok(name) = key(id) {
            self.open.remove(&name);
        }
    }
    pub(super) fn flush(&mut self, io: &Transport) -> Result<(), String> {
        let mut sent = Vec::new();
        for (key, request) in &self.open {
            if let Some(submission) = request.pending.try_answer()? {
                let result = reply(request, &submission)?;
                (io.outgoing)(result, Some(submission))?;
                sent.push(key.clone());
            }
        }
        for key in sent {
            self.open.remove(&key);
        }
        Ok(())
    }
}

fn reply(request: &Request, submission: &Submission) -> Result<Value, String> {
    let mut answers = serde_json::Map::new();
    if !submission.answer.cancel {
        for (q, response) in request.fields.iter().zip(&submission.answer.fields) {
            let text = if let Some(&index) = response.picks.first() {
                &q.options
                    .as_ref()
                    .and_then(|o| o.get(index))
                    .ok_or(UNAVAILABLE)?
                    .label
            } else {
                &response.text
            };
            answers.insert(q.id.clone(), json!({"answers":[text]}));
        }
    }
    Ok(json!({"id":request.id,"result":{"answers":answers}}))
}
