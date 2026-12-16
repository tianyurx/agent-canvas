# What needs attention? How did it get here?

[简体中文](README.zh-CN.md) · [Website](https://canvas.playrill.app/#collaboration) · [0.42.19 EA1](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.19-ea.1)

Open a task or workspace. In this sample checkout release, Claude Code is waiting on mobile layout approval while Codex is testing the payment form.

These screenshots use simulated Conductor sessions on macOS. Select a task under Tasks, or open a single workspace.

![The summary and the timeline button above a simulated checkout task](overview.png)

## 1 · Find the next action

Open At a glance. Choose Approve mobile layout to jump to the waiting session. Test payment form can keep running.

![The task summary shows a waiting layout review and an active payment test.](task-now.png)

Check the latest reply in **Approve mobile layout** before contacting anyone. To narrow the view, choose a workspace inside the task.

## 2 · Follow the handoff

Open Collaboration timeline. Select Evidence to inspect an interaction, or expand a receipt to check whether an assignment got a reply.

![The timeline distinguishes a past wait request from a message with a confirmed receipt.](task-trail.png)

A past wait can already be over. A send request alone leaves delivery unknown.

Records appear newest first. Grouped records show a count and the latest known timestamp. Missing times stay unknown. The timeline shows recorded interactions in the selected scope, so gaps in the source records may leave steps out. Conductor imports require macOS.
