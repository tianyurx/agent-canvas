# Review a change before you apply it

[简体中文](README.zh-CN.md) · [User guide](../../USER_GUIDE.md) · [Downloads](https://canvas.playrill.app/#downloads)

Windows x64 and Ubuntu 24.04 amd64 are on 0.41.0 EA1. Mac features in 0.41.0 are a source preview. The signed and notarized Apple Silicon download remains at 0.17.0 EA2.

Desktop 0.41.0 · Early Access · Simulated sessions and clients. The Conductor examples require a Mac with Conductor installed locally.

*0.41.0 · Browser screenshots with simulated Claude Code and Codex sessions*

Claude Code is drafting a welcome email. Codex is checking the signup form. Ask **Canvas chat** to “Organize agents”. While you read the proposal, local activity changes. Both sessions are still there, but Canvas asks you to review the grouping again.

1. **Review changes** refreshes the proposal only. In the original view, both sessions appear under **Independent work**.

   ![Both sessions are marked recent. An activity warning appears above Review changes.](workstreams-changed.png)

2. Open **View members**. The same two tasks now appear under **Other threads**. **Quiet** means the local logs have had no recent updates. Check the original tools to see whether the tasks finished.

   ![The same two sessions are marked quiet under Other threads. Apply grouping is available.](workstreams-updated.png)

3. Choose **Apply grouping** to change this window, or use **Back** to leave the view as it was. After applying, **Undo** restores the previous view. In this example, grouping creates no project and sends no instructions to either agent.

## Which connection disappears?

On a Mac with local Conductor, two sessions named **Review** belong to the same project. Once Conductor marks a message as reverted, a fresh scan removes its message link. Both branches remain. The diagram compares two scans. It does not show a recall action in Canvas or measure refresh speed.

| What the scan shows | Before | After a fresh scan |
| --- | --- | --- |
| Project membership | Project → main, Project → review | Project → main, Project → review |
| Recorded message | Review (Claude) ⇢ Review (Codex) | No message link |

## Pause one queue and stop another turn

These controls apply to agents managed by Canvas. When two agents share a name, check the task on each card. Pause the first queue to let its current task continue while the next one waits. Stop the second agent’s current turn, then check its status. **Stopped before sending a prompt** confirms the prompt was held back. A local stop alone cannot confirm remote cancellation or the end of billing. Use **Resume queue** separately on each agent when ready. Only confirmed replies carry over.

![A simulated managed agent reports Stopped before sending a prompt, with one task queued and Resume queue available.](managed-stop-queue.png)

## What if a receipt disappears?

When you opt into saving receipts before assigning work, a change to saved history can put pending forwards on hold. Check the original conversation first. **Retry save** saves the record only. Turning saving back on affects future work. It cannot reconstruct cleared history, and a late reply can still appear in the open window.

## Before importing a Claude Code conversation

Canvas checks the session and working directory across the file before giving Codex the log. If the file mixes chats, select a recipient and write a short brief instead. Canvas leaves out automatic excerpts. Review any text you add before copying it.

## Did my follow-up reach Codex?

**0.41.0 · macOS with local Conductor · Simulated notifications**

A real organization switch still needs testing.

You import a Claude Code conversation into Codex and draft a follow-up asking which tests are still missing. Then you switch from your work account to a personal workspace. Importing the conversation alone sends no new message. If Codex reports a change, check **Continue in Codex**. Canvas never resends the follow-up automatically.

### Message not sent

Canvas stopped the message before it entered the queue. Check the signed-in account and workspace, then open the imported thread in Codex. You don't need to import it again.

![Continue in Codex shows Message not sent after a simulated account change.](codex-account-unsent.png)

### Outcome unconfirmed

The message may have reached Codex, and the turn may still be running. Before sending anything else, check the original account and thread. Match the turn ID if available and review any files changed and usage recorded.

![Continue in Codex shows Outcome unconfirmed and a sample turn ID after a simulated workspace change.](codex-account-unknown.png)

Canvas cannot recall a message already sent. It can miss a switch if Codex reports identical account details and sends no change notification.

## After switching a Codex account

For a Claude Code conversation imported from local Conductor on Mac, use **Review account again** only when **Message not sent** appears and the button is available. Check the original thread and the new account. The draft starts empty. Reviewing can load Codex hooks or plugins. If the outcome is unconfirmed, check the original account and thread before sending anything else. A real organization switch still needs testing.

![A simulated Message not sent notice offers Review account again and explains that the new draft will be empty.](codex-account-review-again.png)
