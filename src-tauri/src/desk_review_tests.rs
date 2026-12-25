use crate::desk_actions::*;
use std::fs;
const B: &str = "s:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const NOW: i64 = 1_800_000_000_000;
fn dir() -> std::path::PathBuf { std::env::temp_dir().join(format!("rev-{}", uuid::Uuid::new_v4())) }
#[test]
fn rv_invisible() {
    for (n, c) in [("VS sup E0100",'\u{e0100}'),("VS sup E01EF",'\u{e01ef}'),("FE00",'\u{fe00}'),("soft hyphen",'\u{ad}'),("034F",'\u{34f}'),("3164",'\u{3164}'),("115F",'\u{115f}'),("2028",'\u{2028}'),("200C",'\u{200c}'),("2800",'\u{2800}'),("E0041 tag",'\u{e0041}')] {
        let d = dir();
        println!("RV {n}: accepted={}", ask(&d, Kind::Message, "s:a", B, "", &format!("Hi{c}{c}{c} there"), NOW).is_ok());
    }
    let d = dir();
    println!("RV ZWNJ+slash accepted={}", ask(&d, Kind::Message, "s:a", B, "", "\u{200c}/clear", NOW).is_ok());
}
#[test]
fn rv_decline_and_expiry() {
    let d = dir();
    let a = ask(&d, Kind::Message, "s:a", B, "", "Push to main", NOW).unwrap();
    decide(&d, &a, false, NOW).unwrap();
    println!("RV same={} dot={}", ask(&d, Kind::Message, "s:a", B, "", "Push to main", NOW).is_ok(), ask(&d, Kind::Message, "s:a", B, "", "Push to main.", NOW).is_ok());
    let d = dir();
    let a = ask(&d, Kind::Start, "s:a", "codex", "", "x", NOW).unwrap();
    decide(&d, &a, true, NOW).unwrap();
    let r = report(&d, &a.id, Report { state: Some(State::Done), result: "SECRETREPLY".into(), ..Default::default() }, NOW + RUN_MS + 1);
    println!("RV report after 61min: {:?}", r.err());
    let d = dir();
    let a = ask(&d, Kind::Start, "s:a", "codex", "", "x", NOW).unwrap();
    decide(&d, &a, true, NOW).unwrap();
    report(&d, &a.id, Report { state: Some(State::Done), result: "SECRETREPLY".into(), ..Default::default() }, NOW).unwrap();
    println!("RV after 48h listed={} on disk={}", load(&d, NOW + 2 * LIFE_MS).len(), fs::read_to_string(d.join("desk-actions.json")).unwrap().contains("SECRETREPLY"));
}
