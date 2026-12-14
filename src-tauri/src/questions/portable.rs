//! End-to-end IPC check in an isolated --portable-check process. No provider.
use super::*;
static PASSED: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn passed() -> bool {
    PASSED.load(Ordering::Acquire)
}

pub(crate) fn probe() {
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(|| {
        let route = Route::new(
            "l:codex:22222222-2222-4222-8222-222222222222",
            "codex",
            Arc::new(AtomicBool::new(false)),
            Instant::now() + Duration::from_secs(25),
        );
        let Ok(pending) = route.open(Prompt {
            title: "Fixture question".into(),
            detail: String::new(),
            fields: vec![Field {
                question: "Select a layout".into(),
                options: ["Compact", "Roomy"]
                    .into_iter()
                    .map(|label| Choice {
                        label: label.into(),
                        description: String::new(),
                        grant: false,
                    })
                    .collect(),
                free: false,
                multi: false,
            }],
            permission: false,
        }) else {
            return;
        };
        while let Ok(answer) = pending.try_answer() {
            if let Some(reply) = answer {
                if !reply.answer.cancel
                    && reply.answer.fields.len() == 1
                    && reply.answer.fields[0].picks == [1]
                {
                    PASSED.store(true, Ordering::Release);
                    reply.submitted();
                }
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
}
