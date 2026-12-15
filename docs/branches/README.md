# Branch or hand off?

[简体中文](README.zh-CN.md) · [Website](https://canvas.playrill.app/#branches) · [Downloads](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.18-ea.1)

**0.42.18 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.** · Keep the release checklist open while you try a different test plan. Choose Branch for a new chat, or Hand off to continue in an existing one.

These screenshots use simulated sessions. The two Release checklist cards belong to different workspaces.

## 1. Choose a conversation

Right-click the agent in Web or use the buttons in its details. Check the workspace when two chats have the same name.

![The Codex card in Web has Branch and Hand off in its menu.](node-menu.png)

## 2. Trim the context

Choose Branch. Edit the excerpt and file paths, or clear them to start fresh. Create branch sends nothing.

![New branch dialog with Codex selected and editable starting context.](branch-review.png)

## 3. Try the new plan

Ask “Which tests would catch a failed upgrade?” Your first message includes the reviewed text. Use View source to go back.

![Release checklist (2) shows the approved excerpt and View source.](branch-node.png)

## What stays separate?

**Release checklist (2)** is a managed chat in the current Canvas window. If (4) is the highest matching number in that workspace, the next one is (5). The original chat and its draft stay intact. Long histories can be excerpted. Check the actual text, especially paths and sensitive details. A path shares a location. The branch action does not upload the file.

Closing the window ends the Canvas branch. Your chosen client can keep its own history after a send. Branching creates no Git branch or separate copy of the workspace, so agents can still edit the same files. Avoid concurrent edits to the same file.

## When to use Hand off

If another agent already has the test setup, choose **Hand off**, click that agent, and check the destination, message and paths. Confirm when ready. If only a draft is available, review and send it in the destination client. [Review the handoff](../USER_GUIDE.md#hand-off-to-another-agent-on-the-canvas).

## Also in this release

- An empty Codex side chat can show a read-only preview of the latest main message when the parent is unambiguous. Its text stays outside the side chat draft.
- On macOS, review the proposed version and source before approving a missing Codex or Claude Code CLI. Canvas checks the downloaded file and publisher signature. The CLI is downloaded separately. Sign-in and provider charges still depend on the client.
- Check [workspace notes and project controls](../USER_GUIDE.md#keep-workspace-notes-private) before sharing a plan. Select only the sections you want the recipient to see.

On Apple Silicon, [download the signed and notarized 0.42.18 EA1 DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.18-ea.1/Agent-Canvas-0.42.18-macOS-arm64.dmg). Verify it before quitting and replacing the previous app.
