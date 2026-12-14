# Continue a Claude Code task in Codex

[Agent Canvas tutorials](README.md) · [简体中文](claude-to-codex.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Claude Code stopped midway through a release checklist. Codex needs to review what remains. First choose the smallest amount of context that lets it do the job.

**Try it first** · [Walk through three screens](https://canvas.playrill.app/#handoff) using sample data. The live workflow needs a Mac, local Conductor, an eligible idle Claude Code chat and an installed Codex CLI.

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

---

[Continue · Find out which agent changed a file](file-evidence.md) · [All tutorials](README.md)
