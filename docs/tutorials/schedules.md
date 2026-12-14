# Check whether two scheduled jobs overlap

[Agent Canvas tutorials](README.md) · [简体中文](schedules.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions) · [Short demo on X](https://x.com/opswitness/status/2132249235198554331)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Two build messages arrived five minutes apart. One job might check the build and the other might summarize it. Inspect the instructions before changing a schedule.

## Reproduce the example

Open **Canvas chat**. You can use `/#chat` or `/#chat-zh` in the [browser demo](../../README.md#run-the-demo). These schedule commands run locally and understand a limited set of English and Chinese phrases.

1. Ask **Group my schedules by topic**. Eleven sample jobs form five groups.
2. Ask **Show group 1**. In this example, **Build & development** has three jobs and two are active. The number follows the current grouping.
3. Open **Schedules → Review**. Compare the instructions, expected output and next start times. Similar wording and nearby starts are two different clues.

![Canvas chat groups eleven demo schedules into five topics. The first group contains three jobs, two active.](../chat-groups.png)

## Decide what to keep

If one job builds and another reports, both may be useful. If two jobs send the same summary to the same place, verify which one should stay active.

**Hide in chat** only changes the list. For eligible Mac jobs, **Review pause** lets you inspect names before **Confirm pause** changes the jobs. System schedules remain read-only. For this exercise, stop at the review screen.

---

[Continue · Find the branch blocking a release](release-map.md) · [All tutorials](README.md)
