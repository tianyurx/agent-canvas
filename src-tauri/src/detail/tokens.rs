//! Numeric-only usage for the inspector and the on-demand cross-provider view.
//! The caller can choose indexed session keys, never paths or arbitrary commands.
use super::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Default, Serialize)]
pub struct Meter {
    // Only an explicit cumulative provider counter is a session total.
    pub total: Option<u64>,
    pub input: Option<u64>,
    pub cached: Option<u64>,
    pub output: Option<u64>,
}

#[derive(Default)]
pub(super) struct Counter {
    cumulative: Option<Meter>,
    // Claude repeats a request's usage on multiple response blocks.
    requests: HashMap<String, (u64, u64)>,
    input: Option<u64>,
    cache: Option<u64>,
    incomplete: bool,
}

fn plus(sum: &mut Option<u64>, n: u64) {
    *sum = Some(sum.unwrap_or(0).saturating_add(n));
}

impl Counter {
    // Detail pages are processed newest first. Cached reads are already part
    // of Codex input and reasoning is already included in its output.
    pub(super) fn codex(&mut self, v: &Value) {
        if self.cumulative.is_none() {
            if let Some(total) = v["total_tokens"].as_u64() {
                let input = v["input_tokens"].as_u64();
                self.cumulative = Some(Meter {
                    total: Some(total),
                    input,
                    cached: v["cached_input_tokens"]
                        .as_u64()
                        .filter(|c| Some(*c) <= input),
                    output: v["output_tokens"].as_u64(),
                });
            }
        }
    }
    pub(super) fn turn(&mut self, v: &Value) {
        if let Some(n) = v["input_tokens"].as_u64() {
            plus(&mut self.input, n);
            if let Some(c) = v["cached_input_tokens"].as_u64().filter(|c| *c <= n) {
                plus(&mut self.cache, c);
            }
        } else {
            self.incomplete = true
        }
    }
    pub(super) fn claude(&mut self, row: &Value) {
        let msg = &row["message"];
        let v = &msg["usage"];
        if !v.is_object() {
            return;
        }
        let Some(n) = v["input_tokens"].as_u64() else {
            self.incomplete = true;
            return;
        };
        let read = v["cache_read_input_tokens"].as_u64().unwrap_or(0);
        let write = v["cache_creation_input_tokens"].as_u64().unwrap_or(0);
        let input = n.saturating_add(read).saturating_add(write);
        if let Some(id) = row["requestId"].as_str().or(msg["id"].as_str()) {
            let pair = self.requests.entry(id.to_owned()).or_default();
            pair.0 = pair.0.max(input);
            pair.1 = pair.1.max(read);
        } else {
            plus(&mut self.input, input);
            plus(&mut self.cache, read);
        }
    }
    pub(super) fn finish(mut self, output: Option<u64>) -> Option<Meter> {
        if self.cumulative.is_some() {
            return self.cumulative;
        }
        for (input, read) in self.requests.into_values() {
            plus(&mut self.input, input);
            plus(&mut self.cache, read);
        }
        if self.incomplete {
            self.input = None;
            self.cache = None
        }
        (self.input.is_some() || output.is_some()).then_some(Meter {
            total: None,
            input: self.input,
            cached: self.cache,
            output,
        })
    }
}

pub(crate) fn samples(
    engine: &Engine,
    ids: Vec<String>,
) -> Result<BTreeMap<String, Meter>, String> {
    if ids.len() > 6 {
        return Err("Too many usage samples.".into());
    }
    let mut rows = BTreeMap::new();
    for id in ids {
        if !["l:codex:", "l:claude:", "l:antigravity:", "s:"]
            .iter()
            .any(|p| id.starts_with(p))
            || rows.contains_key(&id)
        {
            continue;
        }
        if let Ok(page) = engine.detail(&id, None) {
            if page.warning.is_none() {
                if let Some(meter) = page.meter {
                    rows.insert(id, meter);
                }
            }
        }
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detail::Page;
    use serde_json::json;

    #[test]
    fn newest_cumulative_count_includes_cache_once() {
        let mut counter = Counter::default();
        counter.codex(&Value::Null);
        counter.codex(&json!({"input_tokens":710,"cached_input_tokens":600,"output_tokens":20,"total_tokens":730}));
        counter.codex(&json!({"total_tokens":710}));
        let m = counter.finish(Some(20)).unwrap();
        assert_eq!(
            (m.total, m.input, m.cached, m.output),
            (Some(730), Some(710), Some(600), Some(20))
        );
    }
    #[test]
    fn repeated_claude_blocks_and_partial_counters() {
        let mut page = Page::default();
        for n in [12, 4] {
            page.claude_usage(
                &json!({"requestId":"same","message":{"usage":{"output_tokens":n,"input_tokens":7,
                "cache_read_input_tokens":42,"cache_creation_input_tokens":3}}}),
            )
        }
        let m = page.finish(Some(34), "claude").meter.unwrap();
        assert_eq!(
            (m.total, m.input, m.cached, m.output),
            (None, Some(52), Some(42), Some(12))
        );
        let output_only = Counter::default().finish(Some(93)).unwrap();
        assert_eq!(
            (output_only.total, output_only.input, output_only.output),
            (None, None, Some(93))
        );
        assert!(Counter::default().finish(None).is_none());
    }
    #[test]
    fn samples_require_indexed_sources_and_bounded_batches() {
        let engine = Engine::new();
        assert!(
            samples(&engine, vec!["unindexed".into(), "l:codex:missing".into()])
                .unwrap()
                .is_empty()
        );
        assert!(samples(&engine, vec!["missing".into(); 7]).is_err());
    }
}
