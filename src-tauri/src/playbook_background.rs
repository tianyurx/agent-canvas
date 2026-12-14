//! Keep the existing playbook controller awake while its only window is hidden.
//! This never inspects goals or schedules and has no model or notification access.
#[cfg(target_os = "macos")]
use std::{
    sync::{mpsc, Mutex},
    time::Duration,
};
#[cfg(target_os = "macos")]
use tauri::Manager;

#[cfg(target_os = "macos")]
#[derive(Default)]
struct Service {
    armed: bool,
    // Dropping the sender interrupts the timer even if the next tick is far away.
    timer: Option<mpsc::Sender<()>>,
}

#[derive(Default)]
pub(crate) struct Background {
    #[cfg(target_os = "macos")]
    service: Mutex<Service>,
}

#[cfg(target_os = "macos")]
impl Background {
    pub(crate) fn armed(&self) -> bool {
        self.service.lock().is_ok_and(|s| s.armed)
    }
}

#[cfg(target_os = "macos")]
impl Service {
    fn configure(&mut self, enabled: bool) {
        self.armed = enabled;
        if !enabled {
            self.timer = None;
        }
    }

    fn start(&mut self, every: Duration, wake: impl Fn() + Send + 'static) -> bool {
        if !self.armed {
            return false;
        }
        if self.timer.is_some() {
            return true;
        }
        let (stop, rx) = mpsc::channel();
        let worker = std::thread::Builder::new()
            .name("canvas-playbooks".into())
            .spawn(move || {
                while let Err(mpsc::RecvTimeoutError::Timeout) = rx.recv_timeout(every) {
                    wake();
                }
            });
        if worker.is_err() {
            return false;
        }
        self.timer = Some(stop);
        true
    }
}

#[tauri::command]
pub(crate) fn set_playbook_background(
    window: tauri::Window,
    state: tauri::State<'_, Background>,
    enabled: bool,
) -> Result<bool, &'static str> {
    #[cfg(target_os = "macos")]
    if window.label() == "main" {
        let mut service = state.service.lock().map_err(|_| "Restart Canvas.")?;
        service.configure(enabled);
        return Ok(service.armed);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, state, enabled);
    Err("Background schedules are unavailable here.")
}

#[cfg(target_os = "macos")]
pub(crate) fn window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let state = window.state::<Background>();
    match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            let Some(view) = window.get_webview_window("main") else {
                return;
            };
            // A WKWebView can suspend JavaScript timers when hidden. Wake the
            // existing serialized queue instead of running a second scheduler.
            let started = state.service.lock().is_ok_and(|mut s| {
                s.start(Duration::from_secs(10), move || {
                    let _ = view.eval("window.dispatchEvent(new Event('canvas-playbook-wake'))");
                })
            });
            if started {
                if window.hide().is_ok() {
                    api.prevent_close();
                } else {
                    stop(window.app_handle());
                }
            }
        }
        tauri::WindowEvent::Focused(true) => foreground(window.app_handle()),
        _ => {}
    }
}

#[cfg(target_os = "macos")]
fn foreground(app: &tauri::AppHandle) {
    if let Ok(mut s) = app.state::<Background>().service.lock() {
        s.timer = None;
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn reopen(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.show().is_ok() {
            foreground(app);
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn stop(app: &tauri::AppHandle) {
    if let Ok(mut s) = app.state::<Background>().service.lock() {
        s.configure(false);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn close_is_opt_in_and_repeated_close_has_one_interruptible_timer() {
        let mut service = Service::default();
        let short = Duration::from_millis(10);
        let wait = Duration::from_secs(2);
        assert!(!service.start(short, || unreachable!()));
        service.configure(true);
        let (send, receive) = mpsc::channel();
        assert!(service.start(short, move || {
            let _ = send.send(1);
        }));
        let (other, ignored) = mpsc::channel();
        assert!(service.start(short, move || {
            let _ = other.send(2);
        }));
        assert_eq!(
            ignored.recv_timeout(wait),
            Err(mpsc::RecvTimeoutError::Disconnected)
        );
        assert_eq!(receive.recv_timeout(wait), Ok(1));
        service.configure(false);
        while receive.recv_timeout(wait).is_ok() {}
        assert_eq!(receive.try_recv(), Err(mpsc::TryRecvError::Disconnected));
        assert!(!service.start(short, || unreachable!()));
    }

    #[test]
    fn reopen_stops_the_timer_but_preserves_the_enabled_setting() {
        let mut s = Service::default();
        s.configure(true);
        for _ in 0..3 {
            let (tx, rx) = mpsc::channel();
            assert!(s.start(Duration::from_secs(60), move || {
                let _ = tx.send(());
            }));
            s.timer = None;
            assert_eq!(
                rx.recv_timeout(Duration::from_secs(2)),
                Err(mpsc::RecvTimeoutError::Disconnected)
            );
            assert!(s.armed);
        }
    }
}
