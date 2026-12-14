# One project, five workspaces

[简体中文](README.zh-CN.md) · [Try both views](https://canvas.playrill.app/#workbenches) · [Install](../../../INSTALL.md)

**0.42.10 EA1** · The two screenshots show simulated sessions in the desktop app. No account or real conversation appears here.

## Find a workspace without losing the project

Choose **All workspaces**. Each green card groups workspaces by a verified repository or Conductor project. A line here means “belongs to this project.” Use **Interactions** to look for evidence of a message or a wait.

In the example, **Daily** (日常) contains five workspaces and **Development** (程序开发) contains two. A separate local Codex workspace sits below both. A standalone Claude Code session can also stay separate. Names alone do not determine membership.

[![Two green workbenches connect to five and two workspaces. Local Codex remains separate.](workbench-all.png)](workbench-all.png)

1. Click the small **5** on Daily to collapse those workspaces. Click it again to expand them in place. The overview stays open.
2. Select the **body** of the green card to focus on this project. Follow the travel branch to the waiting Claude Code session, or the reading branch to the idle Codex session.
3. Return to **All workspaces**. Search for the workspace name or filter by status. The matching workspace keeps its parent. The first page shows up to eight groups or independent roots and up to five workspaces per group. Search can surface another match.

[![Daily shows five day/plan branches. Claude Code is waiting on the travel branch and Codex is idle on the reading branch.](workbench-daily.png)](workbench-daily.png)

## Follow the work

- **Sort nodes** can use smart order, recent opens, frequent opens or creation time. Selecting a collapsed branch opens one level. Use the count to fold it. Pin a node or drag it to keep a useful arrangement.
- **Edit canvas name** saves a local alias. The original name remains searchable. For an optional Ollama suggestion, inspect the excerpts before sending them to your selected model.
- Open **Next up** to read the newest reply on the loaded page, inspect tools and check shared artifacts. **Prepare assignment** opens an editor. Reading a report does not attach it. Check the destination and text before **Assign**. Changing the selection or closing the dialog can discard edits.

## Sending to Conductor on a Mac

**Experimental.** This applies to eligible idle, local main chats. With the system Accessibility permission, a click on **Send** can submit a real message through the signed Conductor app and incur provider charges. Granting permission alone sends nothing. Check the target, the empty editor and the text before sending. Choose **Use drafts only** to keep control in Conductor. A saved preference may enable Enter to send.

A matching new user message confirms posting. If the result is uncertain, inspect the original chat before retrying. The native check used a simulated button. Live paid delivery and permission persistence across upgrades remain unverified. See the [privacy notes](../../PRIVACY.md) and [parent and child reports](../reports/README.md).
