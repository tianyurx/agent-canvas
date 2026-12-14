# Check missing MCP servers and changed skills

[Agent Canvas tutorials](README.md) · [简体中文](check-tools.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Claude Code could read the issue tracker. Codex is about to draft release notes in another workspace. What will the next agent actually have?

In an eligible local Conductor session on macOS, choose **Hand off**, select the target chat and expand **Check tools**. The [sample preview](https://canvas.playrill.app/handoff-tools.png) shows three distinct signals.

![Check tools shows issues as Not found, release-notes as Different SKILL.md and a design entry that still needs an access check.](../handoff-tools.png)

1. **issues · Not found**. Check the receiving project and user settings. Verify the server is enabled for this workspace. If access is unavailable, provide an approved, redacted list of issue IDs instead.
2. **release-notes · Different SKILL.md**. Compare the instructions in both workspaces. In particular, check who can approve a release. Inspect companion files even when the main files match.
3. **design · Entry found**. Confirm that the target can read a known, non-sensitive item. An entry alone says nothing about the active account’s permissions.

## Before delegating

Under **Settings → Extensions → Compare only**, check **Sources** for incomplete reads. Avoid copying credentials across workspaces. The preview does not install tools.

> Using the test project only, list the title of issue 42. If you lack access, say so. Do not edit or publish anything.

Replace the example ID with a test issue you control. Check the answer against the source before expanding the task.

---

[Continue · Check a stopped send before retrying](retry.md) · [All tutorials](README.md)
