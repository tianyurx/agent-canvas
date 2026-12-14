# Find the branch blocking a release

[Agent Canvas tutorials](README.md) · [简体中文](release-map.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions) · [Short demo on X](https://x.com/opswitness/status/2132248517976744011)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Two people are preparing a release in different projects. The reviewer needs a CSV export. Both checks on the export say **Done**, yet the review is idle. Start with the dependency.

## Build the view

1. In the [local browser demo](../../README.md#run-the-demo), select **studio/relay → Create task**. Keep both selected branches. Name the task *Release review*.
2. Search for **signal**, add **main** from **Release Engine** and choose **Save task**. You now have three branches from two projects under one main task.
3. Open **Release review** under **Main tasks**. Follow the yellow **Wait** from **Review release checklist** to **Design release exports**. Click the connection to inspect the event.

![A yellow Wait arrow connects Review release checklist to Design release exports across three branches.](../branch-task.png)

## Check the answer

Open **Next up → Review child results → Open source**. One child checked the samples and the other checked the schema. Read both responses. The parent may still need someone to compare them.

> Compare the header of the newest export with the required columns. Quote the header and list missing columns. If the file is missing, stop and say which file you need.

![Next up shows two finished child sessions with an assignment waiting for review.](../next-up.png)

Before clearing the wait, compare the answer with the actual CSV. Grouping existing branches leaves the Git history alone. Reloading resets the browser example. The live Conductor view requires macOS.

---

[Continue · Continue a Claude Code task in Codex](claude-to-codex.md) · [All tutorials](README.md)
