//! Workflow drafts shared by the desktop window and the local MCP server.
//! Files are data only. Nothing here can start an agent, carry an account or
//! grant permission. A saved revision is immutable, so two editors can never
//! silently overwrite each other.
use rmcp::schemars::JsonSchema;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs, io,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) const FORMAT: &str = "canvas.workflow.v1";
pub(crate) const RUN_ROLES: usize = 4;
/// A chat does the roles itself, one after another, so it can take a larger team.
pub(crate) const CHAT_ROLES: usize = 12;
const MAX_STEPS: usize = 40;
const STEP_TEXT: usize = 2000;
pub(crate) const RUN_INSTRUCTION: usize = 1200;
pub(crate) const INPUT_TEXT: usize = 5000;
const MAX_ROLES: usize = 48;
const MAX_INSTRUCTION: usize = 8000;
const MAX_FILE: u64 = 2 * 1024 * 1024;
const MAX_WORKFLOWS: usize = 200;
const MAX_ENTRIES: usize = 1000;
const KINDS: [&str; 7] = [
    "code", "debug", "review", "design", "writing", "analysis", "general",
];
const FIELDS: [&str; 9] = [
    "setup",
    "title",
    "instruction",
    "kind",
    "after",
    "reportsTo",
    "acceptance",
    "output",
    "skills",
];
const STATES: [&str; 8] = [
    "requested",
    "running",
    "waiting",
    "review",
    "done",
    "stopped",
    "interrupted",
    "declined",
];
const ROLE_STATES: [&str; 8] = [
    "failed",
    "queued",
    "running",
    "held",
    "replied",
    "notSent",
    "stopped",
    "unconfirmed",
];
const SETTINGS: [&str; 5] = ["model", "effort", "tools", "skills", "memory"];
type Res<T> = Result<T, String>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Source {
    pub kind: String,
    pub label: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub fingerprint: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Role {
    pub id: String,
    pub title: String,
    pub instruction: String,
    pub kind: String,
    pub after: Vec<String>,
    pub reports_to: Option<String>,
    pub acceptance: String,
    pub output: String,
    pub skills: Vec<String>,
    /// Field name to source, inferred, user or missing.
    pub marks: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup: Option<Setup>,
}

/// How the person wants a role to work. It is kept even where an executor cannot honour it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct Setup {
    /// codex, claude or another client name. Empty for any.
    pub provider: String,
    /// Exact model name, only if the person asked for one.
    pub model: String,
    /// Reasoning effort, such as low, medium or high.
    pub effort: String,
    /// Tools or MCP servers the role should use.
    pub tools: Vec<String>,
    /// What the role should remember in every run, up to 4000 characters.
    pub memory: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    /// Short stable ID, such as "evidence".
    pub id: String,
    /// What the user replaces for each run.
    pub label: String,
    /// One line on what to supply.
    #[serde(default)]
    pub hint: String,
    #[serde(default)]
    pub required: bool,
    /// Role IDs that receive this text.
    pub roles: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Timing {
    /// daily, weekdays or weekly.
    pub cadence: String,
    /// 0 is Sunday. Used by weekly schedules.
    #[serde(default)]
    pub day: u8,
    /// 24-hour local time, HH:MM.
    pub time: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workflow {
    pub format: String,
    pub title: String,
    pub language: String,
    pub goal: String,
    pub description: String,
    pub source: Source,
    pub roles: Vec<Role>,
    pub inputs: Vec<Input>,
    /// Open questions. They never block saving.
    pub gaps: Vec<String>,
    /// Source content that was not carried over.
    pub skipped: Vec<String>,
    /// A proposal only. Schedules are authorized in Canvas.
    pub schedule: Option<Timing>,
    /// Calculations Canvas performs itself, such as commerce.daily.v1.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rules: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub code: &'static str,
    pub role: Option<String>,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Revision {
    pub id: String,
    pub revision: u64,
    pub saved_at: u64,
    pub by: String,
    pub note: String,
    pub workflow: Workflow,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct RunRole {
    pub id: String,
    pub title: String,
    pub state: String,
    pub text: String,
    pub provider: String,
    pub model: String,
    pub effort: String,
    pub seconds: Option<f64>,
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub cost_usd: Option<f64>,
    pub estimate: bool,
    pub rating: String,
    /// Settings of the role the executor says it honoured. Anything else is shown as not applied.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub applied: Vec<String>,
    /// What the executor said about its thinking while it worked.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<Step>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Step {
    pub at: u64,
    pub text: String,
}

/// One step as the chat reports it.
#[derive(Default)]
pub struct Report {
    pub role: String,
    pub state: String,
    pub thinking: String,
    pub result: String,
    pub model: String,
    pub effort: String,
    pub applied: Vec<String>,
}

/// What a person can change about a run that a chat performs.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Control {
    Stop,
    Rate { role: String, rating: String },
    Derive { values: BTreeMap<String, String> },
    Refuse { note: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Run {
    pub id: String,
    pub workflow: String,
    pub revision: u64,
    pub requested_at: u64,
    pub updated_at: u64,
    /// chat, canvas or schedule.
    pub by: String,
    pub state: String,
    pub inputs: BTreeMap<String, String>,
    /// Values Canvas calculated from the inputs. The request itself never changes.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub derived: BTreeMap<String, String>,
    /// The person chose to return results to the chat that asked.
    pub share: bool,
    /// Hash of the receipt only the asking chat holds. Set once, by the request.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub receipt: String,
    /// "chat" when the chat performs the roles itself. Empty when Canvas dispatches them.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub executor: String,
    /// The chat program that performs the run.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub host: String,
    #[serde(default)]
    pub task: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub roles: Vec<RunRole>,
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub(crate) fn slug(id: &str) -> bool {
    (1..=48).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
}
fn role_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && id.as_bytes()[0].is_ascii_alphanumeric()
}
fn hidden(c: char, multiline: bool) -> bool {
    (c.is_control() && !(multiline && matches!(c, '\n' | '\t')))
        || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}
// UTF-16 units, the same count the editor uses.
pub(crate) fn units(s: &str) -> usize {
    s.encode_utf16().count()
}
fn text(name: &str, s: &str, max: usize, required: bool, multiline: bool) -> Res<()> {
    if required && s.trim().is_empty() {
        return Err(format!("{name} is empty."));
    }
    let size = units(s);
    if size > max {
        return Err(format!(
            "{name} has {size} characters. The limit is {max}. Nothing was shortened or saved."
        ));
    }
    if s.chars().any(|c| hidden(c, multiline)) {
        return Err(format!("{name} contains hidden control characters."));
    }
    Ok(())
}
fn unique(name: &str, ids: &[String]) -> Res<()> {
    let mut seen = HashSet::new();
    match ids.iter().find(|id| !seen.insert(id.as_str())) {
        Some(id) => Err(format!("{name} lists {id} more than once.")),
        None => Ok(()),
    }
}
fn same_text(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches(['.', '。'])
        .to_lowercase()
}

fn cycle(roles: &[Role], next: impl Fn(&Role) -> Vec<&str>) -> bool {
    let mut left: HashMap<&str, Vec<&str>> =
        roles.iter().map(|r| (r.id.as_str(), next(r))).collect();
    loop {
        let ready: Vec<&str> = left
            .iter()
            .filter(|(_, deps)| deps.iter().all(|d| !left.contains_key(d)))
            .map(|(id, _)| *id)
            .collect();
        if ready.is_empty() {
            return !left.is_empty();
        }
        for id in ready {
            left.remove(id);
        }
    }
}

impl Workflow {
    pub fn validate(&self) -> Res<()> {
        if self.format != FORMAT {
            return Err(format!("format must be {FORMAT}."));
        }
        text("title", &self.title, 80, true, false)?;
        text("goal", &self.goal, 500, true, true)?;
        text("description", &self.description, 400, false, true)?;
        if !matches!(self.language.as_str(), "en" | "zh-CN") {
            return Err("language must be en or zh-CN.".into());
        }
        let s = &self.source;
        if !matches!(
            s.kind.as_str(),
            "chat" | "agent-companies" | "text" | "template" | "agents" | "manual"
        ) {
            return Err("Unknown workflow source.".into());
        }
        for (name, value, max) in [
            ("source label", &s.label, 120),
            ("source version", &s.version, 80),
            ("source license", &s.license, 80),
            ("source fingerprint", &s.fingerprint, 80),
            ("source location", &s.location, 400),
            ("source note", &s.note, 400),
        ] {
            text(name, value, max, false, false)?;
        }
        if self.roles.is_empty() || self.roles.len() > MAX_ROLES {
            return Err(format!("A workflow has 1 to {MAX_ROLES} roles."));
        }
        let mut ids = HashSet::new();
        for r in &self.roles {
            if !role_id(&r.id) || !ids.insert(r.id.as_str()) {
                return Err(format!(
                    "Role ID {:?} is invalid or repeated. Use letters, digits, - and _.",
                    r.id
                ));
            }
        }
        for r in &self.roles {
            let at = |field: &str| format!("{} of role {}", field, r.id);
            text(&at("title"), &r.title, 80, true, false)?;
            text(
                &at("instruction"),
                &r.instruction,
                MAX_INSTRUCTION,
                true,
                true,
            )?;
            text(&at("acceptance"), &r.acceptance, 1200, false, true)?;
            text(&at("output"), &r.output, 400, false, true)?;
            if !KINDS.contains(&r.kind.as_str()) {
                return Err(format!(
                    "{} must be one of {}.",
                    at("kind"),
                    KINDS.join(", ")
                ));
            }
            unique(&at("after"), &r.after)?;
            if let Some(id) = r
                .after
                .iter()
                .chain(&r.reports_to)
                .find(|id| **id == r.id || !ids.contains(id.as_str()))
            {
                return Err(format!(
                    "Role {} refers to {id}, which is not another role here.",
                    r.id
                ));
            }
            if r.skills.len() > 24 {
                return Err(format!("{} has more than 24 entries.", at("skills")));
            }
            for skill in &r.skills {
                text(&at("skills"), skill, 120, true, false)?;
            }
            if let Some(s) = &r.setup {
                let plain = |v: &str, max: usize, extra: &str| {
                    v.len() <= max
                        && v.chars()
                            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
                };
                let start = |v: &str| v.is_empty() || v.as_bytes()[0].is_ascii_alphanumeric();
                if !plain(&s.provider, 40, "-")
                    || s.provider.chars().any(|c| c.is_ascii_uppercase())
                    || !plain(&s.model, 128, "._:/@+-")
                    || !start(&s.model)
                    || !plain(&s.effort, 24, "_-")
                    || s.effort.chars().any(|c| c.is_ascii_uppercase())
                    || s.tools.len() > 24
                {
                    return Err(format!("{} is not valid.", at("setup")));
                }
                for tool in &s.tools {
                    text(&at("setup.tools"), tool, 120, true, false)?;
                }
                text(&at("setup.memory"), &s.memory, 4000, false, true)?;
            }
            if r.marks.iter().any(|(k, v)| {
                !FIELDS.contains(&k.as_str())
                    || !matches!(v.as_str(), "source" | "inferred" | "user" | "missing")
            }) {
                return Err(format!("Invalid provenance marks in role {}.", r.id));
            }
        }
        if cycle(&self.roles, |r| {
            r.after.iter().map(String::as_str).collect()
        }) {
            return Err("The run order (after) contains a loop.".into());
        }
        if cycle(&self.roles, |r| {
            r.reports_to.iter().map(String::as_str).collect()
        }) {
            return Err("The reporting lines (reportsTo) contain a loop.".into());
        }
        if self.inputs.len() > 12 || self.gaps.len() > 60 || self.skipped.len() > 200 {
            return Err("Limits: 12 inputs, 60 gaps and 200 skipped items.".into());
        }
        let mut inputs = HashSet::new();
        for i in &self.inputs {
            if !role_id(&i.id) || !inputs.insert(i.id.as_str()) {
                return Err(format!("Input ID {:?} is invalid or repeated.", i.id));
            }
            text("input label", &i.label, 80, true, false)?;
            text("input hint", &i.hint, 240, false, false)?;
            unique("input roles", &i.roles)?;
            if i.roles.is_empty() || i.roles.iter().any(|r| !ids.contains(r.as_str())) {
                return Err(format!(
                    "Input {} must name at least one existing role.",
                    i.id
                ));
            }
        }
        for line in self.gaps.iter().chain(&self.skipped) {
            text("gap or skipped item", line, 300, true, false)?;
        }
        if self.rules.len() > 4
            || self
                .rules
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                != self.rules.len()
            || !self.rules.iter().all(|r| {
                r.len() <= 48
                    && r.split('.').count() > 1
                    && r.split('.').all(|p| {
                        !p.is_empty()
                            && p.bytes()
                                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                    })
            })
        {
            return Err("rules must be up to 4 different names such as commerce.daily.v1.".into());
        }
        if let Some(t) = &self.schedule {
            let b = t.time.as_bytes();
            let valid = b.len() == 5
                && b[2] == b':'
                && t.time[..2].parse::<u8>().is_ok_and(|h| h < 24)
                && t.time[3..].parse::<u8>().is_ok_and(|m| m < 60)
                && b.iter()
                    .enumerate()
                    .all(|(i, c)| i == 2 || c.is_ascii_digit());
            if !valid || t.day > 6 || !matches!(t.cadence.as_str(), "daily" | "weekdays" | "weekly")
            {
                return Err(
                    "schedule needs cadence daily, weekdays or weekly, day 0-6 and time HH:MM."
                        .into(),
                );
            }
        }
        Ok(())
    }

    /// Reasons this draft cannot run yet. The draft itself is always complete.
    pub fn issues(&self) -> Vec<Issue> {
        self.issues_for(false)
    }
    pub fn issues_for(&self, chat: bool) -> Vec<Issue> {
        let limit = if chat { CHAT_ROLES } else { RUN_ROLES };
        let mut out = vec![];
        let mut add = |code, role: Option<&Role>, message: String| {
            out.push(Issue {
                code,
                role: role.map(|r| r.id.clone()),
                message,
            })
        };
        if self.roles.len() > limit {
            let message = if chat {
                format!(
                    "{} roles are saved and shown in full. A run in a chat supports up to {CHAT_ROLES}. Combine roles or save a smaller copy to run it.",
                    self.roles.len()
                )
            } else if self.roles.len() <= CHAT_ROLES {
                format!(
                    "{} roles are saved and shown in full. A run started in the Canvas app supports up to {RUN_ROLES}. A chat can still run all {} with canvas_workflow_run_here.",
                    self.roles.len(),
                    self.roles.len()
                )
            } else {
                format!(
                    "{} roles are saved and shown in full. A run supports up to {RUN_ROLES} in the Canvas app and {CHAT_ROLES} in a chat. Combine roles or save a smaller copy to run it.",
                    self.roles.len()
                )
            };
            add("too-many-roles", None, message);
        }
        let mut seen = HashSet::new();
        for r in &self.roles {
            let size = units(&r.instruction);
            if !chat && size > RUN_INSTRUCTION {
                add("long-instruction", Some(r), format!(
                    "The instruction has {size} characters. A run supports {RUN_INSTRUCTION} for each role."
                ));
            }
            if r.acceptance.trim().is_empty() {
                add(
                    "missing-acceptance",
                    Some(r),
                    "Add an acceptance check.".into(),
                );
            } else if !chat && units(&r.acceptance) > 240 {
                add(
                    "long-acceptance",
                    Some(r),
                    "Shorten the acceptance check to 240 characters.".into(),
                );
            }
            if !seen.insert(same_text(&r.instruction)) {
                add(
                    "same-instruction",
                    Some(r),
                    "Give each role a different instruction.".into(),
                );
            }
            if r.marks.get("after").is_some_and(|m| m == "missing") {
                add(
                    "confirm-order",
                    Some(r),
                    "The source does not state when this role runs. Confirm its order.".into(),
                );
            }
        }
        out
    }

    pub fn check_inputs(&self, values: &BTreeMap<String, String>) -> Res<()> {
        for (id, value) in values {
            let input = self.inputs.iter().find(|i| i.id == *id).ok_or_else(|| {
                // Name the inputs there are, so the caller can correct the call without a lookup.
                let names: Vec<String> = self
                    .inputs
                    .iter()
                    .map(|i| format!("{}{}", i.id, if i.required { " (required)" } else { "" }))
                    .collect();
                if names.is_empty() {
                    format!("This workflow has no input named {id}. It takes no inputs.")
                } else {
                    format!(
                        "This workflow has no input named {id}. Its inputs: {}.",
                        names.join(", ")
                    )
                }
            })?;
            text(
                &format!("input {}", input.id),
                value,
                INPUT_TEXT,
                false,
                true,
            )?;
        }
        if let Some(i) = self
            .inputs
            .iter()
            .find(|i| i.required && values.get(&i.id).is_none_or(|v| v.trim().is_empty()))
        {
            return Err(format!("Supply the required input {} ({}).", i.id, i.label));
        }
        for r in &self.roles {
            let total: usize = self
                .inputs
                .iter()
                .filter(|i| i.roles.contains(&r.id))
                .filter_map(|i| values.get(&i.id))
                .map(|v| units(v))
                .sum();
            if total > INPUT_TEXT {
                return Err(format!("Role {} receives {total} characters of input. The limit is {INPUT_TEXT}. Shorten the excerpts.", r.id));
            }
        }
        Ok(())
    }
}

impl Run {
    fn validate(&self) -> Res<()> {
        if !slug(&self.id)
            || !slug(&self.workflow)
            || self.revision == 0
            || !matches!(self.by.as_str(), "chat" | "canvas" | "schedule")
            || !STATES.contains(&self.state.as_str())
            || self.task.len() > 80
            || self.roles.len() > self.limit()
            || !matches!(self.executor.as_str(), "" | "chat")
            || units(&self.host) > 60
            || self.inputs.len() > 12
            || self.derived.len() > 12
            || self.receipt.len() > 64
        {
            return Err("Invalid run record.".into());
        }
        text("run note", &self.note, 400, false, true)?;
        for r in &self.roles {
            if !role_id(&r.id)
                || !ROLE_STATES.contains(&r.state.as_str())
                || !matches!(r.rating.as_str(), "" | "accepted" | "rework")
                || [r.seconds, r.cost_usd]
                    .iter()
                    .flatten()
                    .any(|n| !n.is_finite() || *n < 0.0)
                || [&r.provider, &r.model, &r.effort]
                    .iter()
                    .any(|s| units(s) > 160)
            {
                return Err("Invalid run result.".into());
            }
            text("role title", &r.title, 80, true, false)?;
            if r.applied.len() > SETTINGS.len()
                || r.applied.iter().any(|a| !SETTINGS.contains(&a.as_str()))
            {
                return Err(format!("applied may name {}.", SETTINGS.join(", ")));
            }
            if r.steps.len() > MAX_STEPS || r.steps.iter().any(|s| units(&s.text) > STEP_TEXT) {
                return Err("The thinking notes of a role are too long to keep.".into());
            }
            if units(&r.text) > 60_000 {
                return Err("A role result is too long to keep.".into());
            }
        }
        Ok(())
    }
    pub fn by_chat(&self) -> bool {
        self.executor == "chat"
    }
    fn limit(&self) -> usize {
        if self.by_chat() {
            CHAT_ROLES
        } else {
            RUN_ROLES
        }
    }
    pub fn values(&self) -> BTreeMap<String, String> {
        let mut all = self.inputs.clone();
        all.extend(self.derived.clone());
        all
    }
    fn finished(&self) -> bool {
        matches!(self.state.as_str(), "done" | "stopped" | "declined")
    }
}

pub(crate) struct Store {
    root: PathBuf,
}

const CLIENTS: &str = "Clients";
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Client {
    pub id: String,
    pub name: String,
}
fn real_folder(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_dir())
}
fn read_client(data: &Path, id: &str) -> Res<Client> {
    let missing = || "This client is not on this computer.".to_string();
    let home = data.join(CLIENTS);
    let root = home.join(id);
    if !slug(id) || !real_folder(&home) || !real_folder(&root) {
        return Err(missing());
    }
    let found: Client = Store { root: root.clone() }.parse(&root.join("client.json"))?;
    if found.id != id {
        return Err(missing());
    }
    Ok(found)
}
pub(crate) fn clients(data: &Path) -> Vec<Client> {
    let Ok(entries) = fs::read_dir(data.join(CLIENTS)) else {
        return vec![];
    };
    let mut all: Vec<Client> = entries
        .flatten()
        .filter_map(|e| read_client(data, e.file_name().to_str()?).ok())
        .collect();
    all.sort_by_key(|c| c.name.to_lowercase());
    all
}
pub(crate) fn add_client(data: &Path, name: &str) -> Res<Client> {
    let name = name.trim();
    text("name", name, 80, true, false)?;
    if clients(data)
        .iter()
        .any(|c| c.name.to_lowercase() == name.to_lowercase())
    {
        return Err("A client with this name already exists.".into());
    }
    let client = Client {
        id: format!("c-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
        name: name.into(),
    };
    let root = data.join(CLIENTS);
    let at = root.join(&client.id);
    Store { root }.write(&at.join("client.json"), &client, false)?;
    Ok(client)
}

const STORAGE: &str =
    "Cannot use the workflow library on this device. Check the Canvas data folder.";
fn storage(_: io::Error) -> String {
    STORAGE.into()
}

impl Store {
    pub fn new(data: &Path) -> Self {
        Self {
            root: data.join("Workflows"),
        }
    }
    /// A client has its own folder with its own workflows, material, runs and page key.
    /// An empty ID is the person's own library.
    pub fn open(data: &Path, client: &str) -> Res<Self> {
        if client.is_empty() {
            return Ok(Self::new(data));
        }
        read_client(data, client)?;
        Ok(Self::new(&data.join(CLIENTS).join(client)))
    }
    fn folder(&self, path: &Path) -> Res<()> {
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(path).map_err(storage)?;
        // Never follow a link out of the library.
        let mut at = path;
        loop {
            if !at.symlink_metadata().map_err(storage)?.is_dir() {
                return Err(STORAGE.into());
            }
            if at == self.root {
                return Ok(());
            }
            at = at.parent().ok_or(STORAGE)?;
        }
    }
    fn home(&self, id: &str) -> Res<PathBuf> {
        if !slug(id) {
            return Err(
                "Workflow IDs use lowercase letters, digits and hyphens, up to 48 characters."
                    .into(),
            );
        }
        Ok(self.root.join(id))
    }
    fn parse<T: DeserializeOwned>(&self, path: &Path) -> Res<T> {
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = options.open(path).map_err(storage)?;
        let meta = file.metadata().map_err(storage)?;
        if !meta.is_file() || meta.len() > MAX_FILE {
            return Err(STORAGE.into());
        }
        let mut data = String::new();
        file.take(MAX_FILE + 1)
            .read_to_string(&mut data)
            .map_err(storage)?;
        serde_json::from_str(&data).map_err(|_| {
            "A saved workflow file is damaged or comes from a newer Canvas version.".into()
        })
    }
    /// Returns false if the file exists and replacing was not requested.
    fn write<T: Serialize>(&self, path: &Path, value: &T, replace: bool) -> Res<bool> {
        let dir = path.parent().ok_or(STORAGE)?;
        self.folder(dir)?;
        let data = serde_json::to_vec_pretty(value).map_err(|_| STORAGE)?;
        if data.len() as u64 > MAX_FILE {
            return Err("This record is too large to save.".into());
        }
        let temp = dir.join(format!(".{}.tmp", uuid::Uuid::new_v4().simple()));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let result = (|| {
            let mut file = options.open(&temp)?;
            file.write_all(&data)?;
            file.sync_all()?;
            if replace {
                fs::rename(&temp, path)
            } else {
                // A hard link appears complete or not at all, and never replaces.
                fs::hard_link(&temp, path)
            }
        })();
        let _ = fs::remove_file(&temp);
        match result {
            Ok(()) => {
                self.touch();
                Ok(true)
            }
            Err(e) if !replace && e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
            Err(e) => Err(storage(e)),
        }
    }
    fn touch(&self) {
        let _ = fs::write(self.root.join(".changed"), uuid::Uuid::new_v4().to_string());
    }
    /// Changes whenever any window or chat writes to the library.
    pub fn stamp(&self) -> String {
        fs::read_to_string(self.root.join(".changed")).unwrap_or_default()
    }
    fn revisions(&self, id: &str) -> Res<Vec<u64>> {
        let dir = self.home(id)?;
        let Ok(entries) = fs::read_dir(dir) else {
            return Ok(vec![]);
        };
        let mut list: Vec<u64> = entries
            .flatten()
            .take(MAX_ENTRIES * 2)
            .filter_map(|e| {
                e.file_name()
                    .to_str()?
                    .strip_prefix('r')?
                    .strip_suffix(".json")?
                    .parse()
                    .ok()
            })
            .collect();
        list.sort_unstable();
        Ok(list)
    }
    pub fn read(&self, id: &str, revision: Option<u64>) -> Res<Revision> {
        let all = self.revisions(id)?;
        let n = match revision {
            Some(n) if all.contains(&n) => n,
            Some(n) => return Err(format!("{id} has no revision {n}.")),
            None => *all
                .last()
                .ok_or_else(|| format!("There is no workflow named {id}."))?,
        };
        let row: Revision = self.parse(&self.home(id)?.join(format!("r{n}.json")))?;
        if row.id != id || row.revision != n {
            return Err(STORAGE.into());
        }
        row.workflow.validate()?;
        Ok(row)
    }
    pub fn history(&self, id: &str) -> Res<Vec<Revision>> {
        let mut rows = vec![];
        for n in self.revisions(id)?.into_iter().rev().take(50) {
            rows.push(self.read(id, Some(n))?);
        }
        Ok(rows)
    }
    pub fn ids(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return vec![];
        };
        let mut ids: Vec<String> = entries
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|id| slug(id))
            .take(MAX_WORKFLOWS * 2)
            .collect();
        ids.sort();
        ids
    }
    /// Latest revisions, newest first, and the IDs that could not be read.
    pub fn list(&self) -> (Vec<Revision>, Vec<String>) {
        let (mut rows, mut damaged) = (vec![], vec![]);
        for id in self.ids() {
            match self.read(&id, None) {
                Ok(row) => rows.push(row),
                Err(_) => damaged.push(id),
            }
        }
        rows.sort_by(|a, b| b.saved_at.cmp(&a.saved_at).then(a.id.cmp(&b.id)));
        (rows, damaged)
    }
    /// The base revision must still be the latest. An identical repeat returns
    /// the existing revision, so a client may safely retry after a timeout.
    pub fn save(
        &self,
        id: &str,
        base: u64,
        by: &str,
        note: &str,
        workflow: &Workflow,
    ) -> Res<(Revision, bool)> {
        workflow.validate()?;
        text("note", note, 200, false, false)?;
        let dir = self.home(id)?;
        let latest = self.revisions(id)?.last().copied().unwrap_or(0);
        if latest > 0 {
            let current = self.read(id, None)?;
            if current.workflow == *workflow && (base == latest || base + 1 == latest) {
                return Ok((current, false));
            }
        } else if self.ids().len() >= MAX_WORKFLOWS {
            return Err(format!(
                "The library holds up to {MAX_WORKFLOWS} workflows. Remove one in Canvas first."
            ));
        }
        let conflict = || {
            if base == 0 {
                format!("{id} already exists. Read it and pass baseRevision to update it, or choose another id.")
            } else {
                format!("{id} changed after revision {base}. Read the latest revision, keep those edits and save again.")
            }
        };
        if base != latest {
            return Err(conflict());
        }
        if latest as usize >= MAX_ENTRIES {
            return Err("This workflow has too many revisions. Save it as a new workflow.".into());
        }
        let row = Revision {
            id: id.into(),
            revision: latest + 1,
            saved_at: now(),
            by: by.into(),
            note: note.trim().into(),
            workflow: workflow.clone(),
        };
        if self.write(&dir.join(format!("r{}.json", row.revision)), &row, false)? {
            Ok((row, true))
        } else {
            Err(conflict())
        }
    }
    /// Hidden from the library but kept on disk.
    pub fn remove(&self, id: &str) -> Res<()> {
        let dir = self.home(id)?;
        self.folder(&dir)?;
        let bin = self.root.join(".removed");
        self.folder(&bin)?;
        fs::rename(dir, bin.join(format!("{id}-{}", now()))).map_err(storage)?;
        self.touch();
        Ok(())
    }
    fn run_path(&self, workflow: &str, id: &str) -> Res<PathBuf> {
        if !slug(id) {
            return Err(
                "Run IDs use lowercase letters, digits and hyphens, up to 48 characters.".into(),
            );
        }
        Ok(self.home(workflow)?.join("runs").join(format!("{id}.json")))
    }
    /// What the chat's own program recorded about a run, beside the run itself.
    pub(crate) fn activity_path(&self, workflow: &str, id: &str) -> Res<PathBuf> {
        Ok(self.run_path(workflow, id)?.with_extension("activity"))
    }
    pub fn activity(
        &self,
        workflow: &str,
        id: &str,
    ) -> Res<crate::workflow_hooks::Activity> {
        Ok(crate::workflow_hooks::activity(
            &self.activity_path(workflow, id)?,
        ))
    }
    pub fn run(&self, workflow: &str, id: &str) -> Res<Run> {
        let path = self.run_path(workflow, id)?;
        if !path.exists() {
            return Err(format!("{workflow} has no run named {id}."));
        }
        let run: Run = self.parse(&path)?;
        run.validate()?;
        if run.id != id || run.workflow != workflow {
            return Err(STORAGE.into());
        }
        Ok(run)
    }
    pub fn runs(&self, workflow: &str) -> Res<Vec<Run>> {
        let Ok(entries) = fs::read_dir(self.home(workflow)?.join("runs")) else {
            return Ok(vec![]);
        };
        // Directory order is arbitrary, so limit after sorting by time.
        // Unfinished work is always kept.
        let mut recent = BTreeMap::new();
        let mut rows = vec![];
        for entry in entries {
            let name = entry.map_err(storage)?.file_name();
            let Some(id) = name.to_str().and_then(|n| n.strip_suffix(".json")) else {
                continue;
            };
            let Ok(run) = self.run(workflow, id) else {
                continue;
            };
            if run.finished() {
                recent.insert((std::cmp::Reverse(run.requested_at), run.id.clone()), run);
                if recent.len() > MAX_ENTRIES {
                    recent.pop_last();
                }
            } else {
                rows.push(run);
            }
        }
        rows.extend(recent.into_values());
        rows.sort_by(|a, b| b.requested_at.cmp(&a.requested_at).then(a.id.cmp(&b.id)));
        Ok(rows)
    }
    /// Records a request. Only a person reviewing it in Canvas can start work.
    pub fn request(&self, mut run: Run) -> Res<(Run, bool)> {
        // Sharing is a choice about one round, made after the request exists.
        run.share = false;
        run.validate()?;
        let saved = self.read(&run.workflow, Some(run.revision))?;
        Self::prepare(&saved.workflow, &mut run)?;
        let path = self.run_path(&run.workflow, &run.id)?;
        if self.write(&path, &run, false)? {
            return Ok((run, true));
        }
        let old = self.run(&run.workflow, &run.id)?;
        if old.revision == run.revision
            && old.inputs == run.inputs
            && old.by == run.by
            && old.executor == run.executor
        {
            Ok((old, false))
        } else {
            Err("This requestId was used for a different run. Use a new one.".into())
        }
    }
    /// What `request` checks before it writes, for a workflow that is not saved yet.
    /// A run that would be refused must not leave a copy of its template behind.
    pub fn check_request(workflow: &Workflow, run: &Run) -> Res<()> {
        let mut run = run.clone();
        run.validate()?;
        Self::prepare(workflow, &mut run)
    }
    /// Checks a run against its workflow and fills in its roles, figures and first state.
    fn prepare(workflow: &Workflow, run: &mut Run) -> Res<()> {
        let blocked = workflow.issues_for(run.by_chat());
        if let Some(issue) = blocked.first() {
            return Err(format!(
                "This revision cannot run yet. {}{}",
                issue
                    .role
                    .as_ref()
                    .map_or(String::new(), |r| format!("Role {r}: ")),
                issue.message
            ));
        }
        workflow.check_inputs(&run.inputs)?;
        workflow.check_inputs(&run.values())?;
        if run.by_chat() {
            run.roles = order(workflow)
                .into_iter()
                .map(|r| RunRole {
                    id: r.id.clone(),
                    title: r.title.clone(),
                    state: "queued".into(),
                    ..Default::default()
                })
                .collect();
            // Canvas calculates the figures itself, from the tables only. A figures value sent by
            // a chat is dropped. A run that a person prepares in the window brings its own.
            let mut waits = run.by == "canvas";
            if !waits {
                if let Some(figures) = crate::daily_report::derive(workflow, &run.inputs)? {
                    run.inputs.remove("figures");
                    run.derived = BTreeMap::from([("figures".to_string(), figures)]);
                    workflow.check_inputs(&run.values())?;
                }
            }
            waits |= !workflow.rules.is_empty() && run.derived.is_empty();
            run.state = if waits { "requested" } else { "running" }.into();
        }
        Ok(())
    }
    /// Only the desktop window records progress. Request fields never change.
    pub fn progress(&self, mut run: Run) -> Res<Run> {
        let old = self.run(&run.workflow, &run.id)?;
        if old.by_chat() || run.by_chat() {
            return Err("A chat performs this run. Only its reports change it.".into());
        }
        if old.revision != run.revision
            || old.inputs != run.inputs
            || old.by != run.by
            || old.requested_at != run.requested_at
        {
            return Err("The run request changed. Reopen the workflow.".into());
        }
        if old.finished()
            && old.state != run.state
            && !(old.state == "done" && run.state == "review")
        {
            return Err("This run already ended.".into());
        }
        if run.derived != old.derived {
            if !old.derived.is_empty() || old.state != "requested" {
                return Err("The calculated values of this run cannot change.".into());
            }
            self.read(&run.workflow, Some(run.revision))?
                .workflow
                .check_inputs(&run.values())?;
        }
        // Only the chat that asked can receive results.
        run.receipt = old.receipt;
        run.share &= run.by == "chat" && !run.receipt.is_empty();
        run.updated_at = now();
        run.validate()?;
        self.write(&self.run_path(&run.workflow, &run.id)?, &run, true)?;
        Ok(run)
    }
    /// Reports, controls and claims come from separate processes. One at a time.
    fn change(&self, workflow: &str, id: &str, work: impl FnOnce(&mut Run) -> Res<()>) -> Res<Run> {
        self.folder(&self.root)?;
        let mut options = fs::OpenOptions::new();
        options.create(true).truncate(false).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let file = options.open(self.root.join(".lock")).map_err(storage)?;
        file.lock().map_err(storage)?;
        let mut run = self.run(workflow, id)?;
        if !run.by_chat() {
            return Err("Canvas dispatches this run. A chat cannot change it.".into());
        }
        work(&mut run)?;
        run.updated_at = now();
        run.validate()?;
        self.write(&self.run_path(workflow, id)?, &run, true)?;
        Ok(run)
    }
    /// A chat takes over a run the person prepared in Canvas. Only once.
    pub fn claim(&self, workflow: &str, id: &str, receipt: &str, host: &str) -> Res<Run> {
        self.change(workflow, id, |run| {
            if run.by != "canvas" || run.state != "requested" || !run.receipt.is_empty() {
                return Err("This run is not waiting for a chat.".into());
            }
            run.receipt = receipt.into();
            run.host = host.into();
            run.state = "running".into();
            Ok(())
        })
    }
    /// One observable step of one role, sent by the chat that performs it.
    pub fn report(&self, workflow: &str, id: &str, receipt: &str, step: Report) -> Res<Run> {
        let Report {
            role,
            state,
            thinking,
            result,
            model,
            effort,
            applied,
        } = step;
        self.change(workflow, id, |run| {
            if run.receipt.is_empty() || run.receipt != receipt {
                return Err("Only the chat that started this run can report on it.".into());
            }
            match run.state.as_str() {
                "running" => {}
                "requested" => return Err("Canvas has not prepared this run yet. Check canvas_workflow_status.".into()),
                "stopped" => return Err("The person stopped this run. Do not continue it.".into()),
                _ => return Err("This run already ended.".into()),
            }
            let plan = self.read(workflow, Some(run.revision))?.workflow;
            if !ready(&plan, run).contains(&role) {
                return Err(format!("{role} is not next. Finish the roles it waits for first, and report each role once."));
            }
            let at = now();
            let r = run.roles.iter_mut().find(|r| r.id == role).ok_or(STORAGE)?;
            text("thinking", &thinking, STEP_TEXT, state == "working", true)?;
            text("result", &result, 60_000, state == "done", true)?;
            if !thinking.trim().is_empty() {
                if r.steps.len() == MAX_STEPS {
                    return Err(format!("A role keeps up to {MAX_STEPS} thinking notes. Report its result."));
                }
                r.steps.push(Step { at, text: thinking });
            }
            if !model.is_empty() {
                r.model = model;
            }
            if !effort.is_empty() {
                r.effort = effort;
            }
            if !applied.is_empty() {
                r.applied = applied;
            }
            r.state = match state.as_str() {
                "working" => "running",
                "done" => "replied",
                "failed" => "failed",
                _ => return Err("state must be working, done or failed.".into()),
            }
            .into();
            if state != "working" {
                r.text = result;
                r.seconds = r.steps.first().map(|s| at.saturating_sub(s.at) as f64 / 1000.0);
                // Recorded by the program itself, so it replaces what the chat says.
                if let Some(f) = self.activity(workflow, id)?.roles.get(&r.id) {
                    (r.input, r.output) = (f.input, f.output);
                    if let [model] = &f.models[..] {
                        r.model = model.clone();
                    }
                }
            }
            if run.roles.iter().all(|r| r.state == "replied") {
                run.state = "review".into();
            } else if ready(&plan, run).is_empty() {
                for r in run.roles.iter_mut().filter(|r| r.state == "queued") {
                    r.state = "notSent".into();
                }
                run.state = "interrupted".into();
                run.note = "A role could not finish, so the roles after it did not start. / 有角色未能完成，后续角色没有开始。".into();
            }
            Ok(())
        })
    }
    pub fn control(&self, workflow: &str, id: &str, control: Control) -> Res<Run> {
        self.change(workflow, id, |run| {
            let waiting = run.state == "requested";
            match control {
                Control::Stop if waiting || run.state == "running" => {
                    run.state = "stopped".into();
                    for r in &mut run.roles {
                        if matches!(r.state.as_str(), "queued" | "running") {
                            r.state = "stopped".into();
                        }
                    }
                }
                Control::Rate { role, rating }
                    if matches!(run.state.as_str(), "review" | "done") =>
                {
                    run.roles
                        .iter_mut()
                        .find(|r| r.id == role)
                        .ok_or("This run has no such role.")?
                        .rating = rating;
                    let done = run.roles.iter().all(|r| r.rating == "accepted");
                    run.state = if done { "done" } else { "review" }.into();
                }
                Control::Derive { values }
                    if waiting && run.by == "chat" && run.derived.is_empty() =>
                {
                    run.derived = values;
                    self.read(workflow, Some(run.revision))?
                        .workflow
                        .check_inputs(&run.values())?;
                    run.state = "running".into();
                }
                Control::Refuse { note } if waiting && run.by == "chat" => {
                    run.note = note;
                    run.state = "declined".into();
                }
                _ => return Err("This run changed meanwhile. Look at it again.".into()),
            }
            Ok(())
        })
    }
    /// Shared by the window and the local web page. None means nothing changed.
    pub fn library(&self, stamp: &str) -> Res<Option<Library>> {
        let current = self.stamp();
        if !stamp.is_empty() && stamp == current {
            return Ok(None);
        }
        let (workflows, damaged) = self.list();
        let mut active = vec![];
        for row in &workflows {
            active.extend(
                self.runs(&row.id)?
                    .into_iter()
                    .filter(|r| matches!(r.state.as_str(), "requested" | "running" | "waiting")),
            );
        }
        Ok(Some(Library {
            stamp: current,
            workflows,
            damaged,
            active,
            focus: None,
        }))
    }
    /// Text only this user's processes can read, created on first use.
    pub fn private(&self, name: &str, value: impl FnOnce() -> String) -> Res<String> {
        let path = self.root.join(name);
        if !path.exists() {
            self.write(&path, &value(), false)?;
        }
        self.parse(&path)
    }
    pub fn flag(&self, name: &str) -> bool {
        self.parse(&self.root.join(name)).unwrap_or(false)
    }
    pub fn set_flag(&self, name: &str, on: bool) -> Res<()> {
        self.write(&self.root.join(name), &on, true).map(|_| ())
    }
    pub fn focus(&self, id: &str) -> Res<()> {
        self.read(id, None)?;
        self.write(&self.root.join(".focus"), &id, true).map(|_| ())
    }
    pub fn take_focus(&self) -> Option<String> {
        let path = self.root.join(".focus");
        let id: String = self.parse(&path).ok()?;
        let _ = fs::remove_file(path);
        slug(&id).then_some(id)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Library {
    stamp: String,
    workflows: Vec<Revision>,
    damaged: Vec<String>,
    active: Vec<Run>,
    focus: Option<String>,
}

/// Roles in the order they can run, keeping the source order inside each wave.
pub(crate) fn order(w: &Workflow) -> Vec<&Role> {
    let (mut done, mut out) = (HashSet::new(), vec![]);
    while out.len() < w.roles.len() {
        let next: Vec<&Role> = w
            .roles
            .iter()
            .filter(|r| !done.contains(&r.id) && r.after.iter().all(|a| done.contains(a)))
            .collect();
        if next.is_empty() {
            break;
        }
        done.extend(next.iter().map(|r| r.id.clone()));
        out.extend(next);
    }
    out
}
/// Roles the chat can work on now.
pub(crate) fn ready(w: &Workflow, run: &Run) -> Vec<String> {
    let state = |id: &str| {
        run.roles
            .iter()
            .find(|r| r.id == id)
            .map_or("", |r| r.state.as_str())
    };
    order(w)
        .into_iter()
        .filter(|r| matches!(state(&r.id), "queued" | "running"))
        .filter(|r| r.after.iter().all(|a| state(a) == "replied"))
        .map(|r| r.id.clone())
        .collect()
}

/// The folder Tauri reports as app_local_data_dir, without starting a window.
pub(crate) fn data_dir(identifier: &str) -> Option<PathBuf> {
    let var = |name| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    let base = if cfg!(target_os = "macos") {
        var("HOME")?.join("Library/Application Support")
    } else if cfg!(windows) {
        var("LOCALAPPDATA")?
    } else {
        var("XDG_DATA_HOME").or_else(|| Some(var("HOME")?.join(".local/share")))?
    };
    Some(base.join(identifier))
}

mod commands {
    use super::*;
    use tauri::{AppHandle, Manager};
    fn data(app: &AppHandle) -> Res<PathBuf> {
        app.path().app_local_data_dir().map_err(|_| STORAGE.into())
    }
    fn open(app: &AppHandle, client: Option<String>) -> Res<Store> {
        Store::open(&data(app)?, client.as_deref().unwrap_or(""))
    }
    #[tauri::command(async)]
    pub fn workflow_clients(app: AppHandle) -> Res<Vec<Client>> {
        Ok(clients(&data(&app)?))
    }
    #[tauri::command(async)]
    pub fn workflow_client_add(app: AppHandle, name: String) -> Res<Client> {
        add_client(&data(&app)?, &name)
    }
    /// None means nothing changed since the given stamp.
    #[tauri::command(async)]
    pub fn workflow_library(
        app: AppHandle,
        stamp: String,
        client: Option<String>,
    ) -> Res<Option<Library>> {
        let store = open(&app, client)?;
        let mut found = store.library(&stamp)?;
        if let Some(library) = &mut found {
            library.focus = store.take_focus();
        }
        Ok(found)
    }
    #[tauri::command(async)]
    pub fn workflow_control(
        app: AppHandle,
        workflow: String,
        id: String,
        control: Control,
        client: Option<String>,
    ) -> Res<Run> {
        open(&app, client)?.control(&workflow, &id, control)
    }
    #[tauri::command(async)]
    pub fn workflow_history(
        app: AppHandle,
        id: String,
        client: Option<String>,
    ) -> Res<(Vec<Revision>, Vec<Run>)> {
        let store = open(&app, client)?;
        Ok((store.history(&id)?, store.runs(&id)?))
    }
    #[tauri::command(async)]
    pub fn workflow_save(
        app: AppHandle,
        id: String,
        base: u64,
        note: String,
        workflow: Workflow,
        client: Option<String>,
    ) -> Res<Revision> {
        Ok(open(&app, client)?
            .save(&id, base, "canvas", &note, &workflow)?
            .0)
    }
    #[tauri::command(async)]
    pub fn workflow_remove(app: AppHandle, id: String, client: Option<String>) -> Res<()> {
        open(&app, client)?.remove(&id)
    }
    #[tauri::command(async)]
    pub fn workflow_activity(
        app: AppHandle,
        workflow: String,
        id: String,
        client: Option<String>,
    ) -> Res<crate::workflow_hooks::Activity> {
        open(&app, client)?.activity(&workflow, &id)
    }
    #[tauri::command(async)]
    pub fn workflow_request(app: AppHandle, run: Run, client: Option<String>) -> Res<Run> {
        Ok(open(&app, client)?.request(run)?.0)
    }
    #[tauri::command(async)]
    pub fn workflow_progress(app: AppHandle, run: Run, client: Option<String>) -> Res<Run> {
        open(&app, client)?.progress(run)
    }
    /// The executable a local chat client starts for the MCP connection.
    #[tauri::command]
    pub fn workflow_connection() -> Res<Connection> {
        let app = std::env::current_exe()
            .ok()
            .and_then(|p| p.to_str().map(String::from))
            .ok_or("Cannot locate this app.")?;
        // The ChatGPT app ships a Codex that is not on the Terminal's PATH.
        let codex = crate::runtime::bundled_codex().and_then(|p| p.to_str().map(String::from));
        Ok(Connection { app, codex })
    }
    #[derive(serde::Serialize)]
    pub struct Connection {
        pub app: String,
        codex: Option<String>,
    }
}
pub(crate) use commands::*;

#[cfg(test)]
#[path = "workflow_tests.rs"]
mod tests;
