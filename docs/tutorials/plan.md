# Choose a model when Codex hits a limit

[Agent Canvas tutorials](README.md) · [简体中文](plan.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions) · [Short demo on X](https://x.com/opswitness/status/2132249124691116403)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

A CSV importer drops the last record when there is no trailing newline. You have a small reproduction and need a regression test. Compare eligible clients before handing over the task.

## Run a controlled comparison

1. Start the [local demo](../../README.md#run-the-demo) and open `/#planner`. On desktop, the path is **Settings → New agent → Plan a task**.
2. Try *Debug a failing CSV import and propose a regression test.* Set **Planning priority** to **Balanced**.
3. In the demo, toggle **Simulate Codex limit**. Keep the wording identical. With the limit enabled, inspect the Claude Code suggestion and the proposed effort. Clear the checkbox to compare.

![The simulated Codex limit changes a debugging proposal to Claude Code with Sonnet and medium effort.](../task-planner.png)

Use **Compare or override** if you prefer another eligible option. The simulated limit does not measure your real quota. Use your own tests to compare performance.

## Give the new chat enough to work with

A new plan starts in an empty folder. Include a tiny, non-sensitive example.

> Parse the exact string `"id,name\n1,Ada\n2,Lin"`. It ends at Lin. The header does not count as a record. Expect two records. Propose a failing test before changing the parser.

Review the client, model and effort before sending. If a fallback occurs, open **Run note**. Check the test with and without a trailing newline and record whether the result needs rework.

---

[Continue · Review a draft with a local Ollama model](ollama.md) · [All tutorials](README.md)
