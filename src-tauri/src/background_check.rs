//! Isolated macOS lifecycle check. Run through scripts/check-background.mjs.
use crate::playbook_background::{reopen, Background};
use std::{
    env, thread,
    time::{Duration, Instant},
};
use tauri::Manager;

pub(crate) fn requested() -> bool {
    env::args().any(|arg| arg == "--background-check")
}

pub(crate) fn start(app: tauri::AppHandle) {
    let root = env::current_dir().expect("Missing test root");
    assert!(root
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.starts_with("canvas-platform-")));
    assert!(app
        .path()
        .app_local_data_dir()
        .is_ok_and(|path| path.starts_with(&root) && !path.join("TaskHistory.git").exists()));
    let view = app.get_webview_window("main").expect("No test window");
    thread::spawn(move || {
        let armed = || app.state::<Background>().armed();
        while !armed() {
            thread::sleep(Duration::from_millis(50));
        }
        view.close().expect("Could not request close");
        while view.is_visible().expect("Missing window") {
            thread::sleep(Duration::from_millis(50));
        }
        eprintln!("Background check: window hidden");
        let start = Instant::now();
        while armed() {
            assert!(!view.is_visible().expect("Lost window"));
            thread::sleep(Duration::from_millis(100));
        }
        assert!(start.elapsed() >= Duration::from_secs(18));
        assert!(!view.is_visible().expect("Lost window"));
        reopen(&app);
        while !view.is_visible().expect("Cannot restore window") {
            thread::sleep(Duration::from_millis(50));
        }
        println!("Hidden schedule checked and restored");
        view.close().expect("Could not close the disarmed window");
    });
}
