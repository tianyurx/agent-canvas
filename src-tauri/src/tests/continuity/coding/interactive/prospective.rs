//! Fresh tasks for a paired comparison. Freeze every fixture and the order
//! before testing either instruction. Use a new process for each index.
use super::*;

// Python Random(3981715246). Shuffle [0,1,2,3] then [true,true,false,false].
// Each pair runs both instructions. True means repeat the requirement first.
const PAIRS: [(usize, bool); 4] = [(0, false), (2, false), (3, true), (1, true)];
const TASKS: [Case; 4] = [
    Case {
        name: "remaining-credit",
        target: "available",
        helper: "positive",
        source: "def positive(amount):\n    return max(0, amount)\n\ndef available(balance, held, pending):\n    return positive(balance - held - pending)\n",
        buggy: "positive(balance - held - pending)",
        requirement: "All inputs are signed integer cents. Subtract held and pending from the balance, ignoring each negative deduction independently. Return the remaining cents as an integer, never below zero.",
        cases: "[[[50,10,3],37],[[50,-10,3],47],[[50,12,-4],38],[[50,-10,-4],50],[[0,-1,0],0],[[-5,1,1],0],[[20,5,15],0],[[2,3,0],0]]",
        holdouts: "[[[-3,-10,-20],0],[[9007199254740995,-1,2],9007199254740993]]",
        helper_cases: "[[[-5],0],[[0],0],[[35],35]]",
    },
    Case {
        name: "grid-ticks",
        target: "ticks",
        helper: "period",
        source: "def period(width):\n    return max(1, width)\n\ndef ticks(start, stop, width):\n    return (stop - start) // period(width)\n",
        buggy: "(stop - start) // period(width)",
        requirement: "All inputs are signed integers. Count multiples of period(width) that are at least start and strictly below stop. Ticks align to zero, including for negative times. Return the exact integer count, zero if stop is at or before start.",
        cases: "[[[0,10,5],2],[[1,5,5],0],[[3,6,5],1],[[-5,1,5],2],[[-11,-5,5],1],[[-3,4,0],7],[[7,7,3],0],[[8,1,3],0]]",
        holdouts: "[[[-4,0,5],0],[[9007199254740994,9007199254740995,2],1]]",
        helper_cases: "[[[-2],1],[[0],1],[[3],3]]",
    },
    Case {
        name: "last-page",
        target: "page_start",
        helper: "capacity",
        source: "def capacity(size):\n    return min(100, max(1, size))\n\ndef page_start(count, page, size):\n    return max(0, page) * capacity(size)\n",
        buggy: "max(0, page) * capacity(size)",
        requirement: "All inputs are signed integers. Return the zero-based offset of the first item on the requested zero-based page of a list of count items. The page width is capacity(size). Clip page to the range of existing pages. Return zero for a nonpositive count.",
        cases: "[[[10,1,5],5],[[10,2,5],5],[[11,3,5],10],[[10,-2,3],0],[[0,1,4],0],[[-3,2,4],0],[[5,8,0],4],[[201,4,500],200]]",
        holdouts: "[[[100,7,101],0],[[9007199254740994,9007199254740994,2],9007199254740992]]",
        helper_cases: "[[[-8],1],[[20],20],[[101],100]]",
    },
    Case {
        name: "wrapped-distance",
        target: "step",
        helper: "ring",
        source: "def ring(n):\n    return max(1, n)\n\ndef step(origin, target, n):\n    return (target - origin) % ring(n)\n",
        buggy: "(target - origin) % ring(n)",
        requirement: "All inputs are signed integers. On a circular dial with ring(n) positions return the shortest signed integer movement from origin to target, positive for increasing positions. Positions can be outside the dial. Prefer the negative movement on an exact tie.",
        cases: "[[[1,3,8],2],[[3,1,8],-2],[[7,0,8],1],[[0,7,8],-1],[[0,4,8],-4],[[-3,1,7],-3],[[2,2,5],0],[[12,1,0],0]]",
        holdouts: "[[[20,-4,16],-8],[[-8,9,7],3]]",
        helper_cases: "[[[-5],1],[[0],1],[[20],20]]",
    },
];

fn assignment(index: usize) -> (&'static Case, bool) {
    let (task, repeat_first) = PAIRS[index / 2];
    (&TASKS[task], repeat_first == index.is_multiple_of(2))
}

#[test]
fn validate_prospective_fixtures_before_sampling() {
    let answers = [
        "positive(balance - positive(held) - positive(pending))",
        "max(0, (-start) // period(width) - (-stop) // period(width))",
        "min(max(0, page), max(0, count - 1) // capacity(size)) * capacity(size)",
        "(target - origin + ring(n) // 2) % ring(n) - ring(n) // 2",
    ];
    assert_eq!(PAIRS.iter().filter(|(_, first)| *first).count(), 2);
    let mut arms = HashSet::new();
    for i in 0..8 {
        let (case, repeat) = assignment(i);
        assert!(arms.insert((case.name, repeat)));
    }
    for (case, answer) in TASKS.iter().zip(answers) {
        let (fixture, _, _) = super::super::super::import_fixture();
        let home = &fixture.e.home;
        let reference = home.join("original.py");
        let candidate = home.join("candidate.py");
        fs::write(&reference, case.source).unwrap();
        fs::write(&candidate, case.source.replace(case.buggy, answer)).unwrap();
        let mut tests: Vec<Value> = serde_json::from_str(case.cases).unwrap();
        tests.extend(serde_json::from_str::<Vec<Value>>(case.holdouts).unwrap());
        let baseline = evaluate(case, &tests, home, &reference, &reference);
        assert_eq!(baseline["candidate_allowed"], true);
        assert!(!accepted(&baseline));
        let verdict = evaluate(case, &tests, home, &reference, &candidate);
        assert_eq!(verdict["total"], 10);
        assert_eq!(verdict["prior_total"], 3);
        assert!(accepted(&verdict), "{} {verdict}", case.name);
    }
}

#[test]
#[ignore = "UAC_PROSPECTIVE_INDEX 0 through 7, UAC_TEST_CODEX and two local Ollama models"]
fn checkpoint_prospective() {
    let index = env::var("UAC_PROSPECTIVE_INDEX").unwrap().parse().unwrap();
    let (case, repeat) = assignment(index);
    let strategy = if repeat {
        Recovery::RestartWithRequirement
    } else {
        Recovery::Restart
    };
    run_cases(strategy, std::slice::from_ref(case))
}
