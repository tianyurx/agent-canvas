# Continue a Claude Code task in Codex

[Agent Canvas tutorials](README.md) · [简体中文](claude-to-codex.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions)

0.42.0 EA1 · Available on Windows x64 and Ubuntu 24.04 amd64. Mac source preview only. The signed Mac download is still 0.17.0 EA2.

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Claude Code stopped midway through a release checklist. Codex needs to review what remains. First choose the smallest amount of context that lets it do the job.

**Try it first** · [Walk through three screens](https://canvas.playrill.app/#handoff) using sample data. The live workflow needs a Mac, local Conductor, an eligible idle Claude Code chat and an installed Codex CLI.

**0.41.1 · Which agent asked the question?** Claude Code and Codex can use the same session ID. In earlier builds, opening one card could show text from the other. Version 0.41.1 checks the source before displaying a question or preparing an excerpt. On earlier builds, open the original conversation to verify each excerpt and recipient before sending. If it looks wrong, cancel the draft. [See both cards, the draft and the reply](../preview/session-identity/README.md)

**Forward a single question** · Select the latest request and its matching reply. Check the draft again if the local source changes. From the live receipt you can withdraw one queued message or request a local stop for a submitted turn. Remote work may continue. [See both receipts](../preview/forwarding/README.md)

Available in 0.42.0 EA1 for Windows x64 and Ubuntu 24.04 amd64. Mac source preview only. The signed 0.17.0 EA2 Mac download does not include these controls.

## Decide what travels

| If the receiver needs | Choose | Check first |
| --- | --- | --- |
| A file, one decision and the next step | **Hand off → Another chat** | The target branch has the file and the relevant edits. |
| The reasoning across the entire conversation | **Hand off → Codex CLI** | The receiving account can read everything in the transcript, including earlier tool output. |

For a brief, try this example with your own verified details.

> Review the CSV release checklist on feat/export. Required columns are id, date and total. Report missing approvals and quote the evidence. Leave the files unchanged.

## Review a full import

1. Select the source session, check the destination directory and [compare tools](check-tools.md).
2. **Import into Codex** creates a local thread. You can stop here. Importing alone sends no new prompt.
3. **Review next turn** starts the client and may load hooks or plugins. Check the account, model, working directory and session. Discard the draft if any are wrong.

![A simulated Codex thread shows the account, working directory and editable next message.](../codex-continue.png)

Sending a turn can share imported context with the provider and incur charges. After sending, choose **Show on canvas** and check **Latest Codex turn** against the real checklist.

## Before importing a Claude Code conversation

Canvas checks the session and working directory across the file before giving Codex the log. If the file mixes chats, select a recipient and write a short brief instead. Canvas leaves out automatic excerpts. Review any text you add before copying it.

## Did my follow-up reach Codex?

**0.41.0 · macOS with local Conductor · Simulated notifications**

A real organization switch still needs testing.

You import a Claude Code conversation into Codex and draft a follow-up asking which tests are still missing. Then you switch from your work account to a personal workspace. Importing the conversation alone sends no new message. If Codex reports a change, check **Continue in Codex**. Canvas never resends the follow-up automatically.

### Message not sent

Canvas stopped the message before it entered the queue. Check the signed-in account and workspace, then open the imported thread in Codex. You don't need to import it again.

![Continue in Codex shows Message not sent after a simulated account change.](../preview/organize/codex-account-unsent.png)

### Outcome unconfirmed

The message may have reached Codex, and the turn may still be running. Before sending anything else, check the original account and thread. Match the turn ID if available and review any files changed and usage recorded.

![Continue in Codex shows Outcome unconfirmed and a sample turn ID after a simulated workspace change.](../preview/organize/codex-account-unknown.png)

Canvas cannot recall a message already sent. It can miss a switch if Codex reports identical account details and sends no change notification.

[Review the account again with an empty draft](../preview/organize/README.md#after-switching-a-codex-account)

---

[Continue · Find out which agent changed a file](file-evidence.md) · [All tutorials](README.md)
