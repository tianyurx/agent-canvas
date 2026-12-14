//! Verify the ordinary last-window close path in the isolated WebView diagnostic.
//! The real app and the separate background-window probe do not use this state.
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Step {
    Running,
    Checked,
    Closing,
    Destroyed,
    LastWindow,
    Exited,
    Invalid,
}

impl Step {
    fn advance(&mut self, next: Step) -> bool {
        use Step::*;
        if matches!(
            (*self, next),
            (Running, Checked)
                | (Checked, Closing)
                | (Closing, Destroyed)
                | (Destroyed, LastWindow)
                | (LastWindow, Exited)
        ) {
            *self = next;
            true
        } else {
            *self = Invalid;
            false
        }
    }
}

// The command and the event loop can run on different threads. Never hold
// the lock while asking the framework to close the window.
static PROBE: Mutex<Step> = Mutex::new(Step::Running);

fn record(next: Step) -> bool {
    let ok = PROBE.lock().is_ok_and(|mut step| step.advance(next));
    eprintln!("Portable close event={next:?} ordered={ok}");
    ok
}

pub fn request(app: &tauri::AppHandle) {
    use tauri::Manager;
    if !record(Step::Checked)
        || !app
            .get_webview_window("main")
            .is_some_and(|window| window.close().is_ok())
    {
        eprintln!("Could not request the diagnostic window close.");
        app.exit(2);
    }
}

pub fn observe(event: &tauri::RunEvent) {
    use tauri::{RunEvent, WindowEvent};
    let next = match event {
        RunEvent::WindowEvent { label, event, .. } if label == "main" => match event {
            WindowEvent::CloseRequested { .. } => Step::Closing,
            WindowEvent::Destroyed => Step::Destroyed,
            _ => return,
        },
        RunEvent::ExitRequested { code: None, .. } => Step::LastWindow,
        RunEvent::ExitRequested { .. } => Step::Invalid,
        RunEvent::Exit => Step::Exited,
        _ => return,
    };
    if record(next) && next == Step::Exited {
        // The parent must still check the process status and Windows stderr.
        println!("Portable last window closed");
        println!("Portable WebView passed");
    }
}

#[cfg(test)]
mod tests {
    use super::Step::{self, *};

    const PATH: [Step; 5] = [Checked, Closing, Destroyed, LastWindow, Exited];

    #[test]
    fn only_an_ordered_last_window_exit_completes_the_check() {
        let mut state = Running;
        for event in PATH {
            assert!(state.advance(event));
        }
        assert_eq!(state, Exited);
        for index in 0..PATH.len() {
            for replacement in [None, Some(Invalid), Some(PATH[(index + 1) % PATH.len()])] {
                let mut events = PATH.to_vec();
                events.splice(index..=index, replacement);
                let mut state = Running;
                for event in events {
                    state.advance(event);
                }
                assert_ne!(state, Exited);
            }
        }
    }

    #[test]
    fn a_user_close_or_replayed_command_cannot_fake_the_receipt() {
        for event in [Closing, Checked, Destroyed, Invalid, LastWindow, Exited] {
            let mut state = Running;
            state.advance(event);
            for event in PATH {
                state.advance(event);
            }
            assert_eq!(state, Invalid);
        }
    }
}
