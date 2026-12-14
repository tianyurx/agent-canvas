//! GitHub's GraphQL API via the selected local gh login. Requests are sent
//! through stdin. Neither ref names nor user text become shell arguments.
use super::{valid_branch, valid_repo, valid_sha, Branch, Client, Pull, Snapshot, Target};
use serde_json::{json, Value};
use std::collections::HashSet;

const READ: &str = "GitHub could not verify the repository and account. Refresh before continuing.";
const CHANGE: &str = "The GitHub account, branch or pull request changed. Review the latest state.";
const UNCERTAIN: &str =
    "GitHub delivery unconfirmed. Check the pull request on GitHub before trying again.";
const PAGES: usize = 5;
const PAGE_SIZE: usize = 100;

// The same fields are used in the workbench and immediately before a merge.
const PULL_FIELDS: &str = r#"
fragment PullInfo on PullRequest {
  id state number title isDraft headRefName baseRefName headRefOid baseRefOid
  isCrossRepository headRepository { id } mergeStateStatus mergeable reviewDecision
}"#;
const LIST: &str = r#"
query Inventory($owner:String!, $repo:String!, $refs:String, $pulls:String,
                $readRefs:Boolean!, $readPulls:Boolean!) {
  viewer { login }
  repository(owner:$owner, name:$repo) {
    id nameWithOwner owner { __typename } visibility defaultBranchRef { name }
    refs(refPrefix:"refs/heads/", first:100, after:$refs,
         orderBy:{field:ALPHABETICAL,direction:ASC}) @include(if:$readRefs) {
      nodes { name target { oid } }
      pageInfo { hasNextPage endCursor }
    }
    pullRequests(states:OPEN, first:100, after:$pulls,
                 orderBy:{field:CREATED_AT,direction:DESC}) @include(if:$readPulls) {
      nodes { ...PullInfo }
      pageInfo { hasNextPage endCursor }
    }
  }
}"#;
const CHECK: &str = r#"
query Review($owner:String!, $repo:String!, $head:String!, $base:String!,
             $number:Int!, $review:Boolean!) {
  viewer { login }
  repository(owner:$owner, name:$repo) {
    id nameWithOwner
    head:ref(qualifiedName:$head) { name target { oid } }
    base:ref(qualifiedName:$base) { name target { oid } }
    pullRequest(number:$number) @include(if:$review) { ...PullInfo }
  }
}"#;
const CREATE: &str = r#"
mutation Create($input:CreatePullRequestInput!) {
  createPullRequest(input:$input) {
    pullRequest {
      repository { id } headRepository { id } state number title isDraft
      headRefName baseRefName headRefOid baseRefOid
    }
  }
}"#;
const MERGE: &str = r#"
mutation Merge($input:MergePullRequestInput!) {
  mergePullRequest(input:$input) {
    pullRequest {
      id number merged repository { id } baseRefName headRefName headRefOid
      mergeCommit { oid parents(first:3) { nodes { oid } } }
    }
  }
}"#;

fn query(client: &Client, operation: &str, variables: Value) -> Result<Value, String> {
    let body =
        serde_json::to_vec(&json!({"query":operation, "variables":variables})).map_err(|_| READ)?;
    let response = client
        .api(&["graphql", "--input", "-"], Some(&body))
        .map_err(|_| READ)?;
    // Never trust partially populated results or expose provider diagnostics.
    if response.get("errors").is_some() || !response["data"].is_object() {
        return Err(READ.into());
    }
    Ok(response)
}

fn text(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 2048 && !s.chars().any(char::is_control))
        .ok_or_else(|| READ.into())
}

fn repo_parts(target: &Target) -> Result<(&str, &str), String> {
    if target.host != "github.com"
        || !valid_repo(&target.host, &target.repo)
        || target.account.is_empty()
    {
        return Err(READ.into());
    }
    target.repo.split_once('/').ok_or_else(|| READ.into())
}

fn repository<'a>(response: &'a Value, target: &Target) -> Result<&'a Value, String> {
    let root = &response["data"];
    let repo = &root["repository"];
    if !text(&root["viewer"]["login"])?.eq_ignore_ascii_case(&target.account)
        || !text(&repo["nameWithOwner"])?.eq_ignore_ascii_case(&target.repo)
    {
        return Err(READ.into());
    }
    text(&repo["id"])?;
    Ok(repo)
}

fn number(value: &Value) -> Result<u64, String> {
    value
        .as_u64()
        .filter(|n| (1..=i32::MAX as u64).contains(n))
        .ok_or_else(|| READ.into())
}

fn pull(node: &Value, repo_id: &str) -> Result<Option<Pull>, String> {
    // A fork can have the same owner-visible branch name as a local ref.
    if node["isCrossRepository"] == true || node["headRepository"].is_null() {
        return Ok(None);
    }
    if node["isCrossRepository"] != false
        || node["headRepository"]["id"] != repo_id
        || node["state"] != "OPEN"
    {
        return Err(READ.into());
    }
    let head = text(&node["headRefName"])?;
    let base = text(&node["baseRefName"])?;
    if !valid_branch(head) || !valid_branch(base) {
        return Ok(None);
    }
    let sha = text(&node["headRefOid"])?;
    let base_sha = text(&node["baseRefOid"])?;
    if !valid_sha(sha) || !valid_sha(base_sha) {
        return Err(READ.into());
    }
    let state = match (
        node["mergeable"].as_str(),
        node["mergeStateStatus"].as_str(),
    ) {
        (Some("CONFLICTING"), _) | (_, Some("DIRTY")) => "DIRTY",
        (Some("MERGEABLE"), Some("CLEAN")) => "CLEAN",
        (_, Some(status @ ("BLOCKED" | "BEHIND" | "UNSTABLE" | "HAS_HOOKS"))) => status,
        _ => "UNKNOWN",
    };
    let review = match node.get("reviewDecision") {
        Some(Value::Null) => "UNKNOWN",
        Some(v) => match v.as_str() {
            Some(status @ ("APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED")) => status,
            _ => return Err(READ.into()),
        },
        None => return Err(READ.into()),
    };
    Ok(Some(Pull {
        number: number(&node["number"])?,
        title: text(&node["title"])?.into(),
        head: head.into(),
        base: base.into(),
        sha: sha.into(),
        base_sha: base_sha.into(),
        review: review.into(),
        state: state.into(),
        draft: node["isDraft"].as_bool().ok_or(READ)?,
    }))
}

#[derive(Default)]
struct Page {
    cursor: Option<String>,
    done: bool,
}
impl Page {
    fn rows<'a>(&mut self, value: &'a Value) -> Result<&'a [Value], String> {
        if self.done {
            return Ok(&[]);
        }
        let rows = value["nodes"].as_array().ok_or(READ)?;
        if rows.len() > PAGE_SIZE {
            return Err(READ.into());
        }
        let info = &value["pageInfo"];
        self.done = !info["hasNextPage"].as_bool().ok_or(READ)?;
        if !self.done {
            let next = text(&info["endCursor"])?;
            if rows.is_empty() || self.cursor.as_deref() == Some(next) {
                return Err(READ.into());
            }
            self.cursor = Some(next.into());
        }
        Ok(rows)
    }
}

pub(super) fn read(client: &Client, target: &Target) -> Result<Snapshot, String> {
    let (owner, name) = repo_parts(target)?;
    let operation = format!("{LIST}{PULL_FIELDS}");
    let mut refs = Page::default();
    let mut pulls = Page::default();
    let mut branch_names = HashSet::new();
    let mut pull_numbers = HashSet::new();
    let mut snap = Snapshot {
        branches: vec![],
        pulls: vec![],
        default_branch: String::new(),
        owner_type: String::new(),
        private: true,
        truncated: false,
    };
    let mut identity = None;
    for _ in 0..PAGES {
        let result = query(
            client,
            &operation,
            json!({"owner":owner,"repo":name,"refs":refs.cursor,"pulls":pulls.cursor,
            "readRefs": !refs.done, "readPulls": !pulls.done}),
        )?;
        let repo = repository(&result, target)?;
        let id = text(&repo["id"])?;
        let default = match repo.get("defaultBranchRef") {
            Some(Value::Null) => "",
            Some(v) => text(&v["name"])?,
            None => return Err(READ.into()),
        };
        let kind = text(&repo["owner"]["__typename"])?;
        let visibility = text(&repo["visibility"])?;
        if !matches!(kind, "User" | "Organization")
            || !matches!(visibility, "PUBLIC" | "INTERNAL" | "PRIVATE")
        {
            return Err(READ.into());
        }
        let current = (
            id.to_owned(),
            default.to_owned(),
            kind.to_owned(),
            visibility.to_owned(),
        );
        if identity
            .as_ref()
            .is_some_and(|previous| previous != &current)
        {
            return Err(CHANGE.into());
        }
        identity = Some(current);
        snap.default_branch = default.into();
        snap.owner_type = kind.into();
        snap.private = visibility != "PUBLIC";
        for row in refs.rows(&repo["refs"])? {
            let name = text(&row["name"])?;
            let sha = text(&row["target"]["oid"])?;
            if !valid_sha(sha) || !branch_names.insert(name.to_owned()) {
                return Err(READ.into());
            }
            if valid_branch(name) {
                snap.branches.push(Branch {
                    name: name.into(),
                    sha: sha.into(),
                })
            } else {
                snap.truncated = true;
            }
        }
        for row in pulls.rows(&repo["pullRequests"])? {
            if !pull_numbers.insert(number(&row["number"])?) {
                return Err(READ.into());
            }
            if let Some(pr) = pull(row, id)? {
                snap.pulls.push(pr);
            }
        }
        if refs.done && pulls.done {
            break;
        }
    }
    snap.truncated |= !refs.done || !pulls.done;
    Ok(snap)
}

fn check(
    client: &Client,
    target: &Target,
    head: (&str, &str),
    base: (&str, &str),
    pr: Option<u64>,
) -> Result<Value, String> {
    let (owner, name) = repo_parts(target)?;
    if head.0 == base.0
        || ![head, base]
            .iter()
            .all(|(name, sha)| valid_branch(name) && valid_sha(sha))
        || pr.is_some_and(|n| !(1..=i32::MAX as u64).contains(&n))
    {
        return Err(CHANGE.into());
    }
    let result = query(
        client,
        &format!("{CHECK}{PULL_FIELDS}"),
        json!({
            "owner":owner,"repo":name,"head":format!("refs/heads/{}",head.0),"base":format!("refs/heads/{}",base.0),
            "number":pr.unwrap_or(1),"review":pr.is_some()
        }),
    )?;
    let repo = repository(&result, target)?;
    for (kind, (name, sha)) in [("head", head), ("base", base)] {
        if repo[kind]["name"] != name || repo[kind]["target"]["oid"] != sha {
            return Err(CHANGE.into());
        }
    }
    Ok(repo.clone())
}

// GitHub takes ref names at creation, with no conditional head argument.
// Check both tips immediately before submission and on the returned PR.
pub(super) fn create(
    client: &Client,
    target: &Target,
    head: &Branch,
    base: &Branch,
    title: &str,
) -> Result<u64, String> {
    if title.is_empty()
        || title.chars().count() > 180
        || title.trim() != title
        || title.chars().any(char::is_control)
    {
        return Err(CHANGE.into());
    }
    let repo = check(
        client,
        target,
        (&head.name, &head.sha),
        (&base.name, &base.sha),
        None,
    )?;
    let data = query(
        client,
        CREATE,
        json!({"input":{
            "repositoryId":repo["id"],"headRefName":head.name,"baseRefName":base.name,
            "title":title,"draft":false
        }}),
    )
    .map_err(|_| UNCERTAIN)?;
    let pr = &data["data"]["createPullRequest"]["pullRequest"];
    if pr["state"] != "OPEN"
        || pr["isDraft"] != false
        || pr["repository"]["id"] != repo["id"]
        || pr["headRepository"]["id"] != repo["id"]
        || pr["title"] != title
        || pr["headRefName"] != head.name
        || pr["baseRefName"] != base.name
        || pr["headRefOid"] != head.sha
        || pr["baseRefOid"] != base.sha
    {
        return Err(UNCERTAIN.into());
    }
    number(&pr["number"]).map_err(|_| UNCERTAIN.into())
}

pub(super) fn merge(client: &Client, target: &Target, pr: &Pull) -> Result<String, String> {
    if pr.draft || pr.state != "CLEAN" || !matches!(pr.review.as_str(), "UNKNOWN" | "APPROVED") {
        return Err(CHANGE.into());
    }
    let repo = check(
        client,
        target,
        (&pr.head, &pr.sha),
        (&pr.base, &pr.base_sha),
        Some(pr.number),
    )?;
    let node = &repo["pullRequest"];
    let current = pull(node, text(&repo["id"])?)?.ok_or(CHANGE)?;
    if current.number != pr.number
        || current.title != pr.title
        || current.draft
        || current.state != "CLEAN"
        || current.review != pr.review
        || current.head != pr.head
        || current.base != pr.base
        || current.sha != pr.sha
        || current.base_sha != pr.base_sha
    {
        return Err(CHANGE.into());
    }
    let id = text(&node["id"])?;
    let data = query(
        client,
        MERGE,
        json!({"input":{
            "pullRequestId":id, "expectedHeadOid":pr.sha, "mergeMethod":"MERGE"
        }}),
    )
    .map_err(|_| UNCERTAIN)?;
    let merged = &data["data"]["mergePullRequest"]["pullRequest"];
    let commit = &merged["mergeCommit"];
    let parents = &commit["parents"]["nodes"];
    if merged["id"] != id
        || merged["number"] != pr.number
        || merged["merged"] != true
        || merged["repository"]["id"] != repo["id"]
        || merged["headRefName"] != pr.head
        || merged["baseRefName"] != pr.base
        || merged["headRefOid"] != pr.sha
        || parents.as_array().is_none_or(|v| v.len() != 2)
        || parents[0]["oid"] != pr.base_sha
        || parents[1]["oid"] != pr.sha
    {
        return Err(UNCERTAIN.into());
    }
    commit["oid"]
        .as_str()
        .filter(|sha| valid_sha(sha))
        .map(str::to_owned)
        .ok_or_else(|| UNCERTAIN.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };

    fn target() -> Target {
        Target {
            host: "github.com".into(),
            repo: "org/project".into(),
            account: "developer".into(),
        }
    }
    fn branches() -> (Branch, Branch) {
        (
            Branch {
                name: "change".into(),
                sha: "a".repeat(40),
            },
            Branch {
                name: "main".into(),
                sha: "b".repeat(40),
            },
        )
    }
    fn open() -> Value {
        json!({"id":"PR1","number":12,"state":"OPEN","title":"Review change",
            "headRefName":"change","baseRefName":"main","headRefOid":"a".repeat(40),"baseRefOid":"b".repeat(40),
            "isCrossRepository":false,"headRepository":{"id":"R1"},"repository":{"id":"R1"},
            "isDraft":false,"reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","mergeable":"MERGEABLE"})
    }
    fn page() -> Value {
        json!({"data":{"viewer":{"login":"developer"},"repository":{
            "id":"R1","nameWithOwner":"Org/Project","owner":{"__typename":"Organization"},"visibility":"PRIVATE",
            "defaultBranchRef":{"name":"main"},"refs":{"nodes":[{"name":"main","target":{"oid":"b".repeat(40)}}],
                "pageInfo":{"hasNextPage":false,"endCursor":null}},
            "pullRequests":{"nodes":[open()],"pageInfo":{"hasNextPage":false,"endCursor":null}},
            "head":{"name":"change","target":{"oid":"a".repeat(40)}},
            "base":{"name":"main","target":{"oid":"b".repeat(40)}},
            "pullRequest":open()
        }}})
    }
    fn fake(
        handler: impl Fn(usize, &str, &Value) -> Value + Send + Sync + 'static,
    ) -> (Client, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let stub = Client::fake(Box::new(move |args, input| {
            assert_eq!(args, ["graphql", "--input", "-"]);
            let body: Value = serde_json::from_slice(input.unwrap()).unwrap();
            let op = body["query"].as_str().unwrap();
            Ok(handler(
                count.fetch_add(1, Ordering::SeqCst),
                op,
                &body["variables"],
            ))
        }));
        (stub, calls)
    }
    #[test]
    fn independent_cursors_filter_forks_and_preserve_conflicts() {
        let (client, calls) = fake(|i, op, vars| {
            assert!(op.contains("query Inventory"));
            let mut data = page();
            let repo = &mut data["data"]["repository"];
            match i {
                0 => {
                    repo["refs"]["pageInfo"] = json!({"hasNextPage":true,"endCursor":"next"});
                    let mut fork = open();
                    fork["number"] = json!(13);
                    fork["isCrossRepository"] = json!(true);
                    fork["headRepository"]["id"] = json!("Other");
                    let mut conflicting = open();
                    conflicting["mergeable"] = json!("CONFLICTING");
                    conflicting["reviewDecision"] = json!("CHANGES_REQUESTED");
                    repo["pullRequests"]["nodes"] = json!([fork, conflicting]);
                }
                1 => {
                    assert_eq!(vars["readPulls"], false);
                    assert_eq!(vars["refs"], "next");
                    repo["pullRequests"] = Value::Null;
                    repo["refs"]["nodes"] =
                        json!([{"name":"change","target":{"oid":"a".repeat(40)}}]);
                }
                _ => panic!("Unexpected extra page"),
            }
            data
        });
        let state = read(&client, &target()).unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert!(state.private && !state.truncated);
        assert_eq!(state.owner_type, "Organization");
        assert_eq!(state.default_branch, "main");
        assert_eq!(state.branches.len(), 2);
        assert_eq!(state.pulls.len(), 1);
        assert_eq!(state.pulls[0].state, "DIRTY");
        assert_eq!(state.pulls[0].review, "CHANGES_REQUESTED");
    }
    #[test]
    fn bounds_paging_and_rejects_ambiguous_or_partial_responses() {
        let (client, calls) = fake(|i, _, _| {
            let mut data = page();
            let repo = &mut data["data"]["repository"];
            repo["refs"]["nodes"][0]["name"] = json!(format!("branch-{i}"));
            repo["refs"]["pageInfo"] =
                json!({"hasNextPage":true,"endCursor":format!("cursor-{i}")});
            data
        });
        assert!(read(&client, &target()).unwrap().truncated);
        assert_eq!(calls.load(Ordering::SeqCst), PAGES);
        for i in 0..6 {
            let (bad, _) = fake(move |_, _, _| {
                let mut data = page();
                let repo = &mut data["data"]["repository"];
                match i {
                    0 => repo["nameWithOwner"] = json!("other/project"),
                    1 => repo["refs"]["nodes"][0]["target"]["oid"] = json!("broken"),
                    2 => {
                        repo["pullRequests"]["nodes"][0]["headRepository"]["id"] =
                            json!("Different")
                    }
                    3 => {
                        repo["refs"]["pageInfo"] =
                            json!({"hasNextPage":true,"endCursor":"repeating"})
                    }
                    4 => data["data"]["viewer"]["login"] = json!("different"),
                    _ => data["errors"] = json!([{"message":"private diagnostics"}]),
                }
                data
            });
            assert!(read(&bad, &target()).is_err_and(|e| !e.contains("private diagnostics")));
        }
    }
    #[test]
    fn creation_uses_variables_and_detects_a_race_without_resubmitting() {
        let (head, base) = branches();
        for moved in [false, true] {
            let (client, calls) = fake(move |i, op, vars| {
                if i == 0 {
                    assert!(op.contains("query Review"));
                    assert_eq!(vars["head"], "refs/heads/change");
                    return page();
                }
                assert_eq!(i, 1);
                assert!(op.contains("mutation Create"));
                assert_eq!(vars["input"]["repositoryId"], "R1");
                assert_eq!(vars["input"]["title"], "@file {owner}");
                let mut receipt = open();
                receipt["title"] = vars["input"]["title"].clone();
                if moved {
                    receipt["headRefOid"] = json!("c".repeat(40))
                }
                json!({"data":{"createPullRequest":{"pullRequest":receipt}}})
            });
            let result = create(&client, &target(), &head, &base, "@file {owner}");
            if moved {
                assert_eq!(result.unwrap_err(), UNCERTAIN)
            } else {
                assert_eq!(result.unwrap(), 12)
            }
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        }
    }
    #[test]
    fn a_changed_base_blocks_creation_and_a_lost_receipt_does_not_retry() {
        let (head, base) = branches();
        for changed in [false, true] {
            let (client, calls) = fake(move |i, op, _| {
                if i == 0 {
                    let mut data = page();
                    if changed {
                        data["data"]["repository"]["base"]["target"]["oid"] = json!("c".repeat(40))
                    }
                    return data;
                }
                assert!(op.contains("mutation Create"));
                json!({"errors":[{"message":"Private provider details"}]})
            });
            let result = create(&client, &target(), &head, &base, &"测".repeat(180));
            assert_eq!(
                result.unwrap_err(),
                if changed { CHANGE } else { UNCERTAIN }
            );
            assert_eq!(calls.load(Ordering::SeqCst), if changed { 1 } else { 2 });
        }
    }
    #[test]
    fn merge_rechecks_both_tips_and_review_before_any_mutation() {
        for i in 0..8 {
            let (client, calls) = fake(move |_, op, _| {
                assert!(!op.contains("mutation"));
                let mut data = page();
                let repo = &mut data["data"]["repository"];
                let node = &mut repo["pullRequest"];
                match i {
                    0 => node["isDraft"] = json!(true),
                    1 => node["reviewDecision"] = json!("CHANGES_REQUESTED"),
                    2 => node["mergeStateStatus"] = json!("DIRTY"),
                    3 => node["number"] = json!(13),
                    4 => node["isCrossRepository"] = json!(true),
                    5 => node["mergeable"] = json!("UNKNOWN"),
                    6 => repo["base"]["target"]["oid"] = json!("c".repeat(40)),
                    _ => repo["head"]["target"]["oid"] = json!("d".repeat(40)),
                }
                data
            });
            let pr = pull(&open(), "R1").unwrap().unwrap();
            assert!(merge(&client, &target(), &pr).is_err());
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
    }
    #[test]
    fn merge_never_promotes_a_changed_identity_or_lost_approval() {
        let pr = pull(&open(), "R1").unwrap().unwrap();
        for (field, value) in [
            ("/viewer/login", json!("someone-else")),
            ("/repository/nameWithOwner", json!("Other/Project")),
            ("/repository/pullRequest/headRepository/id", json!("R2")),
            ("/repository/pullRequest/title", json!("Revised scope")),
            ("/repository/pullRequest/baseRefName", json!("release")),
            ("/repository/pullRequest/state", json!("CLOSED")),
            ("/repository/pullRequest/reviewDecision", Value::Null),
            (
                "/repository/pullRequest/reviewDecision",
                json!("REVIEW_REQUIRED"),
            ),
        ] {
            let (client, calls) = fake(move |_, op, _| {
                assert!(op.contains("query Review"));
                let mut data = page();
                *data["data"].pointer_mut(field).unwrap() = value.clone();
                data
            });
            assert!(merge(&client, &target(), &pr).is_err(), "{field}");
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
    }
    #[test]
    fn merge_binds_server_head_and_requires_exact_commit_parents() {
        for drift in [false, true] {
            let (client, calls) = fake(move |i, op, vars| {
                if i == 0 {
                    return page();
                }
                assert_eq!(i, 1);
                assert!(op.contains("mutation Merge"));
                assert_eq!(
                    vars["input"],
                    json!({"pullRequestId":"PR1","expectedHeadOid":"a".repeat(40),"mergeMethod":"MERGE"})
                );
                let mut result = open();
                result["merged"] = json!(true);
                let base = if drift {
                    "d".repeat(40)
                } else {
                    "b".repeat(40)
                };
                result["mergeCommit"] = json!({"oid":"c".repeat(40),"parents":{"nodes":[{"oid":base},{"oid":"a".repeat(40)}]}});
                json!({"data":{"mergePullRequest":{"pullRequest":result}}})
            });
            let pr = pull(&open(), "R1").unwrap().unwrap();
            let result = merge(&client, &target(), &pr);
            if drift {
                assert_eq!(result.unwrap_err(), UNCERTAIN)
            } else {
                assert_eq!(result.unwrap(), "c".repeat(40))
            }
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        }
    }
    #[test]
    fn missing_or_mismatched_merge_receipts_stay_unconfirmed_without_a_retry() {
        let pr = pull(&open(), "R1").unwrap().unwrap();
        for (field, value) in [
            ("", Value::Null),
            ("/id", json!("PR2")),
            ("/number", json!(13)),
            ("/repository/id", json!("R2")),
            ("/baseRefName", json!("release")),
            ("/headRefName", json!("another-change")),
            ("/headRefOid", json!("d".repeat(40))),
            ("/merged", json!(false)),
            ("/mergeCommit/oid", json!("invalid")),
            ("/mergeCommit/parents/nodes", json!([])),
            ("/mergeCommit/parents/nodes/1/oid", json!("d".repeat(40))),
        ] {
            let (client, calls) = fake(move |i, op, _| {
                if i == 0 {
                    assert!(op.contains("query Review"));
                    return page();
                }
                assert_eq!(i, 1);
                assert!(op.contains("mutation Merge"));
                let mut result = open();
                result["merged"] = json!(true);
                result["mergeCommit"] = json!({
                    "oid":"c".repeat(40),
                    "parents":{"nodes":[{"oid":"b".repeat(40)},{"oid":"a".repeat(40)}]}
                });
                *result.pointer_mut(field).unwrap() = value.clone();
                json!({"data":{"mergePullRequest":{"pullRequest":result}}})
            });
            assert_eq!(
                merge(&client, &target(), &pr).unwrap_err(),
                UNCERTAIN,
                "{field}"
            );
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        }
    }
    #[test]
    fn a_lost_merge_response_is_never_resent_or_echoed() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let client = Client::fake(Box::new(move |_, input| {
            let body: Value = serde_json::from_slice(input.unwrap()).unwrap();
            let query = body["query"].as_str().unwrap();
            match counter.fetch_add(1, Ordering::SeqCst) {
                0 if query.contains("query Review") => Ok(page()),
                1 if query.contains("mutation Merge") => Err("private transport detail".into()),
                _ => panic!("Unexpected request after an uncertain merge"),
            }
        }));
        let pr = pull(&open(), "R1").unwrap().unwrap();
        assert_eq!(merge(&client, &target(), &pr).unwrap_err(), UNCERTAIN);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }
}
