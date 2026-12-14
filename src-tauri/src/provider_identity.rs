//! Compare the identity reported by a provider across a review and dispatch.
//! Only named Auto approvals can compare across launches. Never read credential files.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

// Never serialize this unsalted intermediate or include it in debug output.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Signals([u8; 32]);

impl std::fmt::Debug for Signals {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Signals(..)")
    }
}

impl Signals {
    pub(crate) fn marker(self) -> String {
        static NONCE: OnceLock<uuid::Uuid> = OnceLock::new();
        let mut hash = Sha256::new();
        hash.update(b"canvas-session-v2");
        hash.update(NONCE.get_or_init(uuid::Uuid::new_v4).as_bytes());
        hash.update(self.0);
        crate::agent_files::hex(&hash.finalize())
    }

    // Salted equality check, never an authentication token. The fixed-width
    // profile and method scope it to one named authorization on this install.
    pub(super) fn approval(self, salt: &[u8; 16], profile: &str, method: u8) -> String {
        let mut hash = Sha256::new();
        hash.update(b"canvas-auto-review-v1");
        hash.update(salt);
        hash.update(profile.as_bytes());
        hash.update([method]);
        hash.update(self.0);
        crate::agent_files::hex(&hash.finalize())
    }
}

fn signals(provider: &str, values: &[Option<&str>]) -> Signals {
    // Frame every field, including absent values.
    let mut hash = Sha256::new();
    hash.update(b"canvas-signals-v1");
    for part in std::iter::once(Some(provider)).chain(values.iter().copied()) {
        let bytes = part.unwrap_or_default().as_bytes();
        hash.update((bytes.len() as u32).to_be_bytes());
        hash.update(bytes);
    }
    Signals(hash.finalize().into())
}

fn field(value: &Value) -> Result<Option<&str>, ()> {
    if value.is_null() {
        return Ok(None);
    }
    value
        .as_str()
        .filter(|s| {
            !s.is_empty() && s.len() <= 512 && s.trim() == *s && !s.chars().any(char::is_control)
        })
        .map(Some)
        .ok_or(())
}

fn email(value: &Value) -> Result<Option<&str>, ()> {
    let address = field(value)?;
    if let Some(s) = address {
        let (user, domain) = s.split_once('@').ok_or(())?;
        if user.is_empty()
            || domain.is_empty()
            || domain.contains('@')
            || s.chars().any(char::is_whitespace)
        {
            return Err(());
        }
    }
    Ok(address)
}

// None means a catalog without a ChatGPT login. Some(None) means a ChatGPT
// account with no comparable fields. Preserve that distinction at dispatch.
pub(crate) fn codex_signals(row: &Value) -> Result<Option<Option<Signals>>, ()> {
    let account = &row["account"];
    let required = row["requiresOpenaiAuth"].as_bool().ok_or(())?;
    if account.is_null()
        || matches!(
            account["type"].as_str(),
            Some("apiKey" | "amazonBedrock" | "gcp")
        )
    {
        return Ok(None);
    }
    if !required || account["type"] != "chatgpt" {
        return Err(());
    }
    let user = field(&row["userId"])?;
    let address = email(&account["email"])?;
    let workspace = field(&account["workspaceName"])?;
    let routing = &row["workspaceRouting"];
    if !routing.is_null() && (!routing.is_object() || routing["chatgptAccountId"].is_null()) {
        return Err(());
    }
    let org = field(&routing["chatgptAccountId"])?;
    let origin = field(&routing["backendOrigin"])?;
    Ok(Some((user.is_some() || address.is_some()).then(|| {
        signals("codex", &[user, address, workspace, org, origin])
    })))
}

pub(super) fn claude_signals(row: &Value) -> Result<Option<Signals>, ()> {
    let address = email(&row["email"])?;
    let user = field(&row["userId"])?;
    let org = field(&row["orgId"])?;
    let provider = field(&row["apiProvider"])?;
    Ok((address.is_some() || user.is_some())
        .then(|| signals("claude", &[user, address, org, provider])))
}

#[cfg(test)]
pub(crate) fn codex(row: &Value) -> Result<Option<Option<String>>, ()> {
    Ok(codex_signals(row)?.map(|item| item.map(Signals::marker)))
}

#[cfg(test)]
fn claude(row: &Value) -> Result<Option<String>, ()> {
    Ok(claude_signals(row)?.map(Signals::marker))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn stable_only_for_the_same_reported_user_workspace_and_provider() {
        let row = json!({"requiresOpenaiAuth":true,"userId":"subject",
            "account":{"type":"chatgpt","email":"synthetic@example.invalid","workspaceName":"Studio","planType":"plus"}});
        let stamp = codex(&row).unwrap().unwrap().unwrap();
        assert_eq!(stamp.len(), 64);
        assert!(stamp
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        let mut other = row.clone();
        other["account"]["planType"] = json!("pro");
        assert_eq!(codex(&other).unwrap().unwrap().unwrap(), stamp);
        for (path, value) in [
            ("/account/email", json!("new@example.invalid")),
            ("/account/workspaceName", json!("Team")),
            ("/userId", json!("second")),
            ("/userId", Value::Null),
        ] {
            let mut other = row.clone();
            *other.pointer_mut(path).unwrap() = value;
            assert_ne!(codex(&other).unwrap().unwrap().unwrap(), stamp);
        }
        other["workspaceRouting"] = json!({"chatgptAccountId":"one"});
        let before = codex(&other).unwrap();
        other["workspaceRouting"]["chatgptAccountId"] = json!("two");
        assert_ne!(codex(&other).unwrap(), before);
        let mut legacy = row.clone();
        legacy.as_object_mut().unwrap().remove("userId");
        let legacy_id = codex(&legacy).unwrap().unwrap().unwrap();
        let mut claude_row = json!({"email":"synthetic@example.invalid","orgId":"Studio"});
        let claude_id = claude(&claude_row).unwrap().unwrap();
        assert_ne!(claude_id, legacy_id);
        claude_row["orgId"] = json!("another");
        assert_ne!(claude(&claude_row).unwrap().unwrap(), claude_id);
    }

    #[test]
    fn missing_identity_is_distinct_from_corrupt_or_unsupported_data() {
        let mut row = json!({"requiresOpenaiAuth":true,"account":{"type":"chatgpt","email":null}});
        assert_eq!(codex(&row), Ok(Some(None)));
        assert_eq!(claude(&json!({"orgId":"fixture"})), Ok(None));
        row["userId"] = json!("uid");
        assert!(codex(&row).unwrap().unwrap().is_some());
        for invalid in [
            json!(""),
            json!(true),
            json!("new\nline"),
            json!("x".repeat(513)),
        ] {
            row["userId"] = invalid.clone();
            assert!(codex(&row).is_err());
            assert!(claude(&json!({"email":"a@example.invalid","orgId":invalid})).is_err());
        }
        assert!(claude(&json!({"email":"no-domain@"})).is_err());
        assert_eq!(
            codex(&json!({"requiresOpenaiAuth":false,"account":null})),
            Ok(None)
        );
        assert_eq!(
            codex(&json!({"requiresOpenaiAuth":true,"account":{"type":"apiKey"}})),
            Ok(None)
        );
        assert!(codex(&json!({"account":{"type":"chatgpt"}})).is_err());
    }
}
