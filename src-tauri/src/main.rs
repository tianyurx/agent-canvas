#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod agent_files;
mod antigravity;
mod artifact;
mod artifact_sources;
#[cfg(target_os = "macos")]
mod background_check;
mod canvas_auth;
mod cloud_sessions;
mod code_editor;
mod code_history;
mod codex_import;
mod codex_rpc;
mod conductor_send;
mod daily_report;
mod name_letters;
mod copilot;
mod desk_access;
mod desk_actions;
mod desk_drafts;
mod desk_mcp;
mod desk_passes;
mod desktop_instance;
mod detail;
mod device_settings;
mod discovery;
mod extension_json;
mod extension_switch;
mod extensions;
mod file_history;
mod forge;
mod handoff;
mod import_links;
mod managed_acp;
mod managed_claude;
mod memory_history;
mod muse;
mod platform;
mod playbook_background;
mod playbook_history;
mod playbook_share;
mod portable_close;
mod preflight;
mod push_alerts;
mod questions;
mod relations;
mod runtime;
mod runtime_auth;
#[cfg(any(target_os = "macos", test))]
mod schedule_formats;
mod schedules;
#[cfg(target_os = "macos")]
mod setting_history;
mod task_history;
#[cfg(test)]
mod tests;
mod text_io;
mod tool_links;
mod vscode;
mod workflow_hooks;
mod workflow_mcp;
mod workflow_online;
mod workflow_store;
mod workflow_trending;
mod workflow_web;

use codex_import::continuation::{self, Controller};
use discovery::{Engine, Snapshot};
use std::sync::{Arc, Mutex};
use tauri::State;

#[tauri::command]
async fn codex_routing_info() -> Result<codex_rpc::RoutingInfo, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut cmd = runtime::provider_command("codex")?;
        cmd.arg("app-server");
        codex_rpc::routing_info(&mut cmd)
    })
    .await
    .map_err(|_| "Could not query Codex.".to_string())?
}

type Shared = Arc<Mutex<Engine>>;

// Disk I/O runs off the WebView UI thread. One lock keeps the path index and snapshot consistent.
async fn blocking<T: Send + 'static>(
    shared: &Shared,
    f: impl FnOnce(&mut Engine) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let engine = shared.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = engine
            .lock()
            .map_err(|_| "Session index unavailable. Restart the app.")?;
        f(&mut guard)
    })
    .await
    .map_err(|_| "The local read was interrupted.".to_string())?
}
#[tauri::command]
async fn snapshot(
    app: tauri::AppHandle,
    state: State<'_, Shared>,
    history: bool,
    local: bool,
    older_chats: Option<bool>,
) -> Result<Snapshot, String> {
    use tauri::Manager;
    let data = app.path().app_local_data_dir().ok();
    blocking(&state, move |e| {
        let mut snapshot = e.scan_with_chat_history(history, local, older_chats.unwrap_or(false));
        snapshot.desk_passes = data
            .as_ref()
            .map(|dir| desk_passes::load(dir, desk_drafts::now()).len())
            .filter(|n| *n > 0);
        snapshot.desk_waiting = data
            .map(|dir| {
                desk_actions::prune(&dir, desk_drafts::now());
                desk_actions::waiting(&dir, desk_drafts::now())
            })
            .filter(|n| *n > 0);
        Ok(snapshot)
    })
    .await
}
#[tauri::command]
async fn detail(
    state: State<'_, Shared>,
    id: String,
    before: Option<u64>,
    handoff: Option<bool>,
    inspector: Option<bool>,
) -> Result<detail::handoff::PageResponse, String> {
    blocking(&state, move |e| {
        detail::handoff::page(
            e,
            &id,
            before,
            handoff.unwrap_or(false),
            inspector.unwrap_or(false),
        )
    })
    .await
}
#[tauri::command]
async fn usage_samples(
    state: State<'_, Shared>,
    ids: Vec<String>,
) -> Result<std::collections::BTreeMap<String, detail::tokens::Meter>, String> {
    blocking(&state, move |engine| detail::tokens::samples(engine, ids)).await
}
#[tauri::command]
async fn receipts(
    state: State<'_, Shared>,
    source: String,
    target: String,
    before: Option<i64>,
) -> Result<relations::ReceiptPage, String> {
    blocking(&state, move |e| e.receipts(&source, &target, before)).await
}
#[tauri::command]
async fn workspace_plan(state: State<'_, Shared>, space: String) -> Result<String, String> {
    blocking(&state, move |e| e.workspace_plan(&space)).await
}
#[tauri::command]
async fn agent_files(
    state: State<'_, Shared>,
    owner: String,
) -> Result<Vec<agent_files::Entry>, String> {
    blocking(&state, move |e| e.agent_files(&owner)).await
}
#[tauri::command]
async fn agent_skill(
    state: State<'_, Shared>,
    owner: String,
    provider: String,
    name: String,
) -> Result<agent_files::Entry, String> {
    blocking(&state, move |e| e.agent_skill(&owner, &provider, &name)).await
}
#[tauri::command]
async fn agent_profile(
    state: State<'_, Shared>,
    owner: String,
    provider: String,
    name: String,
) -> Result<agent_files::Entry, String> {
    blocking(&state, move |e| e.agent_profile(&owner, &provider, &name)).await
}
#[tauri::command]
async fn agent_file_read(
    state: State<'_, Shared>,
    owner: String,
    key: String,
) -> Result<agent_files::FileState, String> {
    blocking(&state, move |e| e.agent_file_read(&owner, &key)).await
}
#[tauri::command]
async fn agent_file_preview(
    state: State<'_, Shared>,
    owner: String,
    key: String,
    revision: String,
    text: String,
    commit: Option<String>,
) -> Result<String, String> {
    blocking(&state, move |e| {
        e.review_file(&agent_files::Change {
            owner,
            key,
            revision,
            text,
            commit,
        })?
        .diff()
    })
    .await
}
#[tauri::command]
async fn agent_file_save(
    state: State<'_, Shared>,
    owner: String,
    key: String,
    revision: String,
    text: String,
    commit: Option<String>,
) -> Result<agent_files::FileState, String> {
    blocking(&state, move |e| {
        e.agent_file_save(&agent_files::Change {
            owner,
            key,
            revision,
            text,
            commit,
        })
    })
    .await
}

#[tauri::command]
async fn check_handoff_tools(
    state: State<'_, Shared>,
    request: preflight::Request,
) -> Result<preflight::Report, String> {
    blocking(&state, move |engine| preflight::check(engine, &request)).await
}

#[tauri::command]
async fn extension_inventory() -> Result<extensions::Inventory, String> {
    tauri::async_runtime::spawn_blocking(|| extensions::inventory(&Engine::new()))
        .await
        .map_err(|_| "Could not read local extensions.".to_string())
}

#[tauri::command]
async fn review_extension_switch(
    state: State<'_, Shared>,
    kind: String,
    name: String,
    enabled: bool,
) -> Result<String, String> {
    blocking(&state, move |engine| {
        extension_switch::review(engine, &kind, &name, enabled)
    })
    .await
}

#[tauri::command]
async fn apply_extension_switch(
    state: State<'_, Shared>,
    kind: String,
    name: String,
    enabled: bool,
    revision: String,
) -> Result<String, String> {
    blocking(&state, move |engine| {
        extension_switch::apply(engine, &kind, &name, enabled, &revision)
    })
    .await
}

#[tauri::command]
async fn schedule_inventory() -> Result<schedules::Inventory, String> {
    tauri::async_runtime::spawn_blocking(|| schedules::inventory(&Engine::new()))
        .await
        .map_err(|_| "Could not read local schedules.".to_string())
}

#[tauri::command]
async fn reveal_schedule(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || schedules::reveal(&Engine::new(), &id))
        .await
        .map_err(|_| "Could not reveal this schedule.".to_string())?
}

#[tauri::command]
async fn setting_versions(
    state: State<'_, Shared>,
    kind: String,
    id: String,
    enabled: Option<bool>,
) -> Result<serde_json::Value, String> {
    blocking(&state, move |engine| {
        #[cfg(target_os = "macos")]
        {
            let rows = match kind.as_str() {
                "schedule" => serde_json::to_value(schedules::versions(engine, &id)?),
                "plugin" | "mcp" => serde_json::to_value(extension_switch::versions(
                    engine,
                    &kind,
                    &id,
                    enabled.ok_or("Refresh the setting.")?,
                )?),
                _ => return Err("Unsupported setting.".into()),
            };
            rows.map_err(|_| "Could not read Git revisions.".to_string())
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (engine, id, kind, enabled);
            Err("Settings history requires macOS.".into())
        }
    })
    .await
}

#[tauri::command]
async fn restore_schedule_version(
    state: State<'_, Shared>,
    id: String,
    revision: String,
    commit: String,
    clock: bool,
) -> Result<schedules::Inventory, String> {
    blocking(&state, move |engine| {
        #[cfg(target_os = "macos")]
        {
            use chrono::Timelike;
            let now = chrono::Local::now();
            schedules::recover(
                engine,
                &id,
                &revision,
                &commit,
                clock,
                (now.hour() * 60 + now.minute()) as u16,
            )
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (engine, id, revision, commit, clock);
            Err("Settings history requires macOS.".into())
        }
    })
    .await
}

#[tauri::command]
async fn schedule_apply(
    state: State<'_, Shared>,
    id: String,
    revision: String,
    minutes: u16,
) -> Result<schedules::Receipt, String> {
    blocking(&state, move |engine| {
        schedules::apply(engine, &id, &revision, minutes)
    })
    .await
}

#[tauri::command]
async fn schedule_undo(
    state: State<'_, Shared>,
    token: String,
) -> Result<schedules::Inventory, String> {
    blocking(&state, move |engine| schedules::undo(engine, &token)).await
}

#[tauri::command]
async fn pause_schedules(
    state: State<'_, Shared>,
    targets: Vec<schedules::PauseTarget>,
) -> Result<schedules::Receipt, String> {
    blocking(&state, move |engine| schedules::pause(engine, &targets)).await
}

#[tauri::command]
async fn undo_schedule_pause(
    state: State<'_, Shared>,
    token: String,
) -> Result<schedules::Inventory, String> {
    blocking(&state, move |engine| schedules::undo_pause(engine, &token)).await
}

#[tauri::command]
async fn open_schedule_app(source: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let bundle = match source.as_str() {
            "codex" => "com.openai.codex",
            "claude" | "cowork" => "com.anthropic.claudefordesktop",
            _ => return Err("Open this provider in its own app.".into()),
        };
        tauri::async_runtime::spawn_blocking(move || {
            std::process::Command::new("/usr/bin/open")
                .args(["-b", bundle])
                .output()
                .is_ok_and(|output| output.status.success())
        })
        .await
        .unwrap_or(false)
        .then_some(())
        .ok_or_else(|| "Open the scheduler in the original app.".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = source;
        Err("Open this provider in its own app.".into())
    }
}

#[tauri::command]
async fn artifact_sources(
    state: State<'_, Shared>,
    ids: Vec<String>,
    focused: Option<String>,
) -> Result<Vec<artifact_sources::Source>, String> {
    blocking(&state, move |engine| {
        artifact_sources::focused_sources(engine, ids, focused.as_deref())
    })
    .await
}

#[tauri::command]
async fn open_artifact(address: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || artifact::open(&address))
        .await
        .map_err(|_| "Could not open the artifact.".to_string())?
}

#[tauri::command]
fn conductor_access(prompt: bool) -> bool {
    conductor_send::access(prompt)
}

#[tauri::command]
async fn conductor_models(
    state: State<'_, Shared>,
    id: String,
    revision: String,
) -> Result<Vec<String>, String> {
    #[cfg(target_os = "macos")]
    return blocking(&state, move |e| {
        let (_, t) = conductor_send::local::resolve(e, &id, &revision)?;
        Ok(conductor_send::local::picker_models(&e.home, &t.provider))
    })
    .await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (state, id, revision);
        Ok(vec![])
    }
}

#[tauri::command]
async fn conductor_select_model(
    state: State<'_, Shared>,
    id: String,
    revision: String,
    model: String,
) -> Result<String, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        return conductor_send::local::select_model(&shared, &id, &revision, &model);
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (shared, id, revision, model);
            Err("Select the model in Conductor.".to_string())
        }
    })
    .await
    .map_err(|_| "Check the model in Conductor.".to_string())?
}

#[tauri::command]
async fn conductor_send(
    state: State<'_, Shared>,
    id: String,
    revision: String,
    text: String,
    model: Option<String>,
) -> Result<conductor_send::Outcome, String> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        conductor_send::send(&shared, &id, &revision, &text, model.as_deref())
    })
    .await
    .map_err(|_| "Delivery uncertain. Check Conductor before trying again.".to_string())
}

#[tauri::command]
async fn handoff(state: State<'_, Shared>, id: String, text: String) -> Result<String, String> {
    let link = blocking(&state, move |e| e.destination(&id)).await?;
    tauri::async_runtime::spawn_blocking(move || handoff::open_chat(&link, &text))
        .await
        .map_err(|_| "Could not open the original chat.".to_string())?
}

#[tauri::command]
async fn prepare_handoff(
    state: State<'_, Shared>,
    source: String,
    target: String,
    text: String,
    token: String,
    source_revision: String,
    target_revision: String,
) -> Result<handoff::Prepared, String> {
    blocking(&state, move |engine| {
        let link = engine.prepare_handoff_destination(
            &source,
            &target,
            &text,
            &token,
            &source_revision,
            &target_revision,
        )?;
        handoff::copy_and_open(&link, &text)
    })
    .await
}

#[tauri::command]
async fn handoff_status(
    state: State<'_, Shared>,
    items: Vec<handoff::HandoffItem>,
) -> Result<Vec<handoff::HandoffStatus>, String> {
    blocking(&state, move |engine| engine.handoff_status(items)).await
}

#[tauri::command]
async fn codex_import_preview(
    state: State<'_, Shared>,
    id: String,
) -> Result<codex_import::Preview, String> {
    let plan = blocking(&state, move |engine| engine.import_plan(&id)).await?;
    tauri::async_runtime::spawn_blocking(move || plan.import_preview())
        .await
        .map_err(|_| "Unable to check this transcript.".to_string())?
}

#[tauri::command]
async fn codex_import(
    control: State<'_, Arc<Controller>>,
    state: State<'_, Shared>,
    id: String,
    revision: String,
) -> Result<String, String> {
    let control = control.inner().clone();
    // Serialize imports, independently of the discovery lock. Never queue a second copy.
    static IMPORT: Mutex<()> = Mutex::new(());
    let engine = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = IMPORT
            .try_lock()
            .map_err(|_| "Another import is in progress.")?;
        let plan = engine
            .lock()
            .map_err(|_| "Session index unavailable.")?
            .import_plan(&id)?;
        let session = plan.run(&revision)?;
        // Import success stands even if this CLI cannot verify a continuation.
        control.register(plan, &revision, &session);
        Ok(session)
    })
    .await
    .map_err(|_| "Import interrupted. Check Codex before retrying.".to_string())?
}

/// Health diagnostics never emit identifiers, paths, prompts, or model output.
fn check() {
    let mut e = Engine::new();
    let t = std::time::Instant::now();
    let older = std::env::args().any(|a| a == "--include-older-chats");
    let first = e.scan_with_chat_history(false, true, older);
    let initial = t.elapsed().as_millis();
    let t = std::time::Instant::now();
    let s = e.scan_with_chat_history(false, true, older);
    let warm = t.elapsed().as_millis();
    let mut destinations = 0;
    let mut details = 0;
    let mut loaded = 0;
    for a in &s.agents {
        if a.kind == "session" && e.destination(&a.id).is_ok() {
            destinations += 1;
        }
        if a.kind == "session" || (a.linked && loaded < 45) {
            loaded += 1;
            if let Ok(d) = e.detail(&a.id, None) {
                if !d.events.is_empty() {
                    details += 1;
                }
            }
        }
    }
    // Inventory uses directory entries and Git worktree pointers only.
    let file_scopes = s
        .spaces
        .iter()
        .filter(|w| w.source == "conductor")
        .filter_map(|w| e.agent_files(&format!("space:{}", w.id)).ok())
        .collect::<Vec<_>>();
    let workspace_by_key: std::collections::HashMap<_, _> = s
        .agents
        .iter()
        .map(|a| (format!("agent:{}", a.id), &a.space))
        .collect();
    let mut totals = std::collections::BTreeMap::new();
    let mut cross = 0;
    let mut cross_pairs = 0;
    for link in &s.relations {
        *totals.entry(&link.kind).or_insert(0u64) += u64::from(link.count);
        if link.kind == "message"
            && workspace_by_key.get(&link.source) != workspace_by_key.get(&link.target)
        {
            cross += link.count;
            cross_pairs += 1;
        }
    }
    println!(
        "{}",
        serde_json::json!({
            "conductor_ok":cfg!(target_os="macos") && s.warning.is_none(),
            "artifacts":artifact_sources::summary(&e, &s),
            "workbenches":s.spaces.iter().filter_map(|w| w.repository.as_deref()).collect::<std::collections::HashSet<_>>().len(),
            "unique_branches":s.spaces.iter().filter(|w| !w.branch.is_empty()).filter_map(|w| Some((w.repository.as_deref()?, &w.branch))).collect::<std::collections::HashSet<_>>().len(),
            "file_workspaces":file_scopes.len(),
            "file_candidates":file_scopes.iter().flatten().map(|f|&f.key).collect::<std::collections::HashSet<_>>().len(),
            "workspaces":s.spaces.iter().filter(|w|w.source=="conductor").count(),
            "sessions":s.agents.iter().filter(|a|a.kind=="session").count(),
            "linked_sessions":s.agents.iter().filter(|a|a.kind=="session"&&a.linked).count(),
            "antigravity":s.agents.iter().filter(|a|a.space=="local:antigravity").count(),
            "muse":s.agents.iter().filter(|a|a.space=="local:muse").count(),
            "copilot":s.agents.iter().filter(|a|a.space=="local:copilot").count(),
            "vscode":s.agents.iter().filter(|a|a.space=="local:vscode").count(),
            "standalone":s.agents.iter().filter(|a|a.kind=="local").count(),
            "children":s.agents.iter().filter(|a|a.kind=="child").count(),
            "nested":s.agents.iter().filter(|a|a.parent.as_ref().is_some_and(|p|s.agents.iter().any(|par|par.id==*p&&par.kind=="child"))).count(),
            "valid_destinations":destinations,"sampled_details":loaded,"nonempty_details":details,
            "relation_events":totals,"cross_workspace_messages":cross,"cross_workspace_pairs":cross_pairs,"relations":s.relations.len(),
            "initial_nodes":first.agents.len()+first.spaces.len(),"scan_ms":initial,"rescan_ms":warm
        })
    );
}

#[derive(serde::Deserialize, serde::Serialize)]
struct UiReport {
    cards: u32,
    edges: u32,
    selected: bool,
    links: u32,
    evidence: bool,
    overview: bool,
    composer: bool,
    targets: u32,
    same: bool,
    importer: bool,
    artifacts: bool,
    divider: bool,
    files: bool,
    workbenches: u32,
    branch_links: u32,
    task_preview: Option<bool>,
}

#[tauri::command]
fn ui_checked(app: tauri::AppHandle, report: UiReport) {
    if std::env::args().any(|arg| arg == "--ui-check") {
        println!("{}", serde_json::json!(report));
        let UiReport {
            selected,
            overview,
            cards,
            edges,
            links,
            evidence,
            artifacts,
            divider,
            files,
            workbenches,
            branch_links,
            task_preview,
            ..
        } = report;
        app.exit(
            if selected
                && overview
                && artifacts
                && divider
                && files
                && (workbenches == 0 || (branch_links > 0 && task_preview != Some(false)))
                && cards > 1
                && edges > 0
                && (links == 0 || evidence)
            {
                0
            } else {
                2
            },
        );
    }
}

// Only evaluated in the isolated portable diagnostic, including after reload.
fn portable_script() -> String {
    let picker = std::env::args().any(|arg| arg == "--report-picker-check");
    format!(
        "window.__canvasReportPicker = {picker};\n{}",
        include_str!("portable_check.js")
    )
}

#[tauri::command]
fn portable_progress(step: u32, cards: u32, error: bool) {
    if std::env::args().any(|a| a == "--portable-check") {
        if step == 82 {
            questions::portable::probe();
        }
        eprintln!("Portable UI step={step} sessions={cards} warning={error}");
    }
}

#[tauri::command]
fn portable_checked(app: tauri::AppHandle) {
    if std::env::args().any(|a| a == "--portable-check") {
        if !questions::portable::passed() {
            eprintln!("Missing packaged question receipt.");
            app.exit(2);
            return;
        }
        eprintln!("Packaged question reply verified.");
        #[cfg(target_os = "macos")]
        {
            unsafe extern "C" {
                fn canvas_rendered_fixture() -> bool;
            }
            // SAFETY: the native helper reads one process-local atomic flag.
            if !unsafe { canvas_rendered_fixture() } {
                eprintln!("The built-in viewer did not decode the sample.");
                app.exit(2);
                return;
            }
            eprintln!("Built-in WebKit viewer verified the packaged sample.");
        }
        portable_close::request(&app);
    }
}

fn ui_smoke() -> bool {
    #[cfg(target_os = "macos")]
    if background_check::requested() {
        return true;
    }
    std::env::args().any(|arg| matches!(arg.as_str(), "--portable-check" | "--ui-check"))
}

fn shutdown(app: &tauri::AppHandle) {
    use tauri::Manager;
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        #[cfg(target_os = "macos")]
        playbook_background::stop(app);
        runtime::shutdown(app);
        app.state::<playbook_share::Shares>().clear();
        runtime_auth::shutdown();
        canvas_auth::shutdown();
        app.state::<Arc<Controller>>().shutdown();
    });
}

// Expanded once. Each expansion embeds another copy of the web assets.
fn context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "mcp") {
        if args.iter().any(|a| a == "--desk") {
            std::process::exit(desk_mcp::serve(&context().config().identifier, &args[1..]));
        }
        std::process::exit(workflow_mcp::serve(context(), &args[1..]));
    }
    if args.first().is_some_and(|a| a == "hook") {
        return workflow_hooks::serve(&context().config().identifier, &args[1..]);
    }
    if std::env::args().any(|a| a == "--check-handoff-tools") {
        println!("{}", preflight::diagnostic());
        return;
    }
    if std::env::args().any(|a| a == "--check-extensions") {
        let inventory = extensions::inventory(&Engine::new());
        let mut counts = std::collections::BTreeMap::new();
        let mut sources = std::collections::BTreeMap::new();
        for item in inventory.items {
            *counts
                .entry((item.host, item.kind, item.state))
                .or_insert(0usize) += 1;
        }
        for source in inventory.sources {
            *sources.entry(source.status).or_insert(0usize) += 1;
        }
        println!(
            "{}",
            serde_json::json!({"counts":counts.into_iter().collect::<Vec<_>>(),"sources":sources})
        );
        return;
    }
    if std::env::args().any(|a| a == "--check-schedules") {
        let data = serde_json::to_value(schedules::inventory(&Engine::new())).unwrap_or_default();
        let mut summary = std::collections::BTreeMap::new();
        for task in data["tasks"].as_array().into_iter().flatten() {
            let key = (
                task["source"].as_str().unwrap_or_default(),
                task["state"].as_str().unwrap_or_default(),
                task["ruleType"].as_str().unwrap_or_default(),
            );
            *summary.entry(key).or_insert(0usize) += 1;
        }
        println!(
            "{}",
            serde_json::json!({"counts":summary.into_iter().collect::<Vec<_>>()})
        );
        return;
    }
    if std::env::args().any(|a| a == "--check") {
        check();
        return;
    }
    let portable = std::env::args().any(|a| a == "--portable-check");
    let smoke = ui_smoke();
    #[cfg(target_os = "macos")]
    let background = background_check::requested();
    #[cfg(not(target_os = "macos"))]
    let background = false;
    let mut context = context();
    if smoke {
        // The hidden diagnostics window needs timers even while the app is in the background.
        let window = &mut context.config_mut().app.windows[0];
        // Diagnostic launches must not consume the user's first-run message
        // or inherit opt-outs from the regular WebView profile.
        window.incognito = true;
        window.visible = portable || background;
        if !background {
            window.background_throttling =
                Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        }
        // An unfocused WKWebView can advance at just one timer tick per
        // second. Keep a finite deadline longer than the checked steps.
        let deadline = if portable && cfg!(target_os = "macos") {
            // On an occluded Mac the Git history checks, reload and review
            // can together require more than 120 one-second WebView ticks.
            180
        } else if portable || background {
            // All platforms run the settings, scans and question round trip.
            120
        } else {
            25
        };
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(deadline));
            eprintln!("No UI response within {deadline}s");
            std::process::exit(2);
        });
    }
    let persistent = !context.config().app.windows[0].incognito;
    let app = tauri::Builder::default()
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if background {
                background_check::start(app.handle().clone());
                return Ok(());
            }
            questions::install(app.handle().clone());
            if portable {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    std::thread::spawn(move || {
                        for _ in 0..20 {
                            std::thread::sleep(std::time::Duration::from_millis(750));
                            if window.eval(portable_script()).is_err() {
                                break;
                            }
                        }
                    });
                }
            }
            Ok(())
        })
        .on_page_load(move |webview, payload| {
            #[cfg(target_os = "macos")]
            use tauri::Manager;
            #[cfg(target_os = "macos")]
            if webview.label() == "main"
                && payload.event() == tauri::webview::PageLoadEvent::Started
            {
                playbook_background::stop(webview.app_handle());
            }
            if portable {
                eprintln!("Portable navigation {:?}", payload.event());
            }
            if smoke && payload.event() == tauri::webview::PageLoadEvent::Finished {
                #[cfg(target_os = "macos")]
                if background {
                    let _ = webview.eval(include_str!("background_check.js"));
                    return;
                }
                if portable {
                    let _ = webview.eval(portable_script());
                } else {
                    let _ = webview.eval(include_str!("ui_check.js"));
                }
            }
        })
        .manage(push_alerts::Alerts::default())
        .manage(playbook_background::Background::default())
        .manage(playbook_share::Shares::default())
        .manage(Arc::new(Controller::default()))
        .manage(Mutex::new(runtime::Jobs::default()))
        .on_window_event(|window, event| {
            use tauri::Manager;
            #[cfg(target_os = "macos")]
            playbook_background::window_event(window, event);
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                shutdown(window.app_handle());
            }
        })
        .manage(Arc::new(Mutex::new(Engine::new())))
        .invoke_handler(tauri::generate_handler![
            playbook_background::set_playbook_background,
            desk_drafts::desk_drafts,
            desk_drafts::desk_draft_clear,
            desk_access::desk_access,
            desk_access::desk_access_decide,
            desk_access::desk_access_revoke,
            desk_actions::desk_actions,
            desk_actions::desk_action_decide,
            desk_actions::desk_action_report,
            desk_passes::desk_passes,
            desk_passes::desk_pass_add,
            desk_passes::desk_pass_revoke,
            desk_passes::desk_pass_claim,
            desk_passes::desk_pass_return,
            forge::forge_accounts,
            forge::forge_repos,
            forge::forge_read,
            forge::forge_activity,
            forge::forge_reveal,
            forge::forge_local,
            forge::forge_preview,
            forge::forge_apply,
            forge::forge_cancel,
            device_settings::device_settings,
            device_settings::save_device_settings,
            memory_history::memory_record,
            memory_history::memory_history,
            memory_history::memory_revision,
            memory_history::memory_erase,
            code_history::code_snapshot,
            code_history::code_compare,
            code_history::code_review_diff,
            code_history::code_restore,
            task_history::task_archive,
            task_history::archived_tasks,
            task_history::task_record,
            task_history::task_history,
            task_history::task_revision,
            workflow_online::workflow_online,
            workflow_store::workflow_activity,
            workflow_store::workflow_clients,
            workflow_store::workflow_client_add,
            workflow_store::workflow_library,
            workflow_store::workflow_history,
            workflow_store::workflow_save,
            workflow_store::workflow_remove,
            workflow_store::workflow_request,
            workflow_store::workflow_progress,
            workflow_store::workflow_control,
            workflow_store::workflow_connection,
            playbook_history::playbook_save,
            playbook_history::playbook_read,
            playbook_history::playbook_history,
            playbook_share::playbook_share,
            push_alerts::alert_test,
            push_alerts::alert_enable,
            push_alerts::alert_disconnect,
            push_alerts::alert_send,
            questions::pending_questions,
            questions::answer_question,
            runtime::standalone::session_message,
            artifact::original::open_original,
            runtime::runtime_turn,
            runtime::runtime_stop,
            runtime::runtime_detect,
            #[cfg(target_os = "macos")]
            runtime::cli_install::runtime_install_cli,
            runtime::runtime_acp_probe,
            runtime::runtime_acp_models,
            canvas_auth::canvas_google_sign_in,
            canvas_auth::canvas_google_cancel,
            runtime_auth::connector_status,
            runtime_auth::profiles::account_check,
            runtime_auth::profiles::account_login,
            runtime_auth::profiles::account_cancel,
            runtime_auth::provider_status,
            runtime_auth::provider_login,
            runtime_auth::provider_cancel,
            codex_routing_info,
            runtime::ollama_models,
            agent_files,
            workspace_plan,
            agent_skill,
            agent_profile,
            agent_file_read,
            agent_file_preview,
            agent_file_save,
            snapshot,
            detail,
            usage_samples,
            receipts,
            artifact_sources,
            extension_inventory,
            check_handoff_tools,
            review_extension_switch,
            apply_extension_switch,
            schedule_inventory,
            reveal_schedule,
            setting_versions,
            restore_schedule_version,
            schedule_apply,
            schedule_undo,
            pause_schedules,
            undo_schedule_pause,
            open_schedule_app,
            artifact::preview_artifact,
            #[cfg(target_os = "macos")]
            artifact::view_artifact,
            artifact::reply_artifacts,
            cloud_sessions::cloud_sessions_list,
            cloud_sessions::cloud_sessions_send,
            cloud_sessions::cloud_code_queue,
            open_artifact,
            code_editor::code_editors,
            code_editor::edit_source,
            handoff,
            conductor_access,
            conductor_models,
            conductor_select_model,
            conductor_send,
            prepare_handoff,
            handoff_status,
            codex_import_preview,
            codex_import,
            continuation::checkpoint::codex_checkpoint_save,
            continuation::checkpoint::codex_checkpoint_forget,
            continuation::codex_continue_review,
            continuation::codex_continue_send,
            continuation::codex_continue_cancel,
            continuation::codex_continue_status,
            portable_progress,
            portable_checked,
            ui_checked
        ])
        .build(context)
        .expect("Cannot launch Agent Canvas");
    if persistent {
        match desktop_instance::start(&app) {
            Ok(true) => {}
            Ok(false) => {
                eprintln!("Canvas is already open. Requested the existing window.");
                return;
            }
            Err(message) => {
                eprintln!("{message}");
                std::process::exit(1);
            }
        }
    }
    app.run(move |app, event| {
        match &event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } => playbook_background::reopen(app),
            // Quit may end the app without Destroyed for a hidden window.
            tauri::RunEvent::Exit => shutdown(app),
            _ => {}
        }
        if portable {
            portable_close::observe(&event);
        }
    });
}
