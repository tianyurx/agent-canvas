# Find a cloud conversation again

[中文](README.zh-CN.md) · [Download 0.42.19 EA1](https://canvas.playrill.app/#downloads) · [Privacy](../PRIVACY.md)

Your notes are in **Notebook**. You asked Claude to draft a **Research brief** in a second conversation. Save both links together so you can open the right conversation tomorrow.

1. Open **Cloud sessions → Import session** in the sidebar. Paste a Claude chat, Claude Code or Codex cloud task link. For Claude Code you can also paste a session ID.
2. Name the first conversation **Notebook** and put it in **Research**. Choose **Import**. When adding **Research brief**, pick **Notebook** under **Parent thread**.
3. Search by project or title. Open the original conversation to read or reply there. Removing an imported entry only removes its local directory record.

![Sample data. Research brief is a child of Notebook in the Research project.](import-en.png)

## Already have an export?

Choose **Export file** and select Claude’s **conversations.json** with an optional **projects.json**, or a compatible Codex cloud task list. Files are read locally. Select the entries you want to keep, then check the count before importing. Entries with the same ID within one source are matched. Canvas uses explicit parent relationships.

Import saves directory information locally. It grants no account access or sending permission and does not copy message bodies. Signing into a personal Claude account alone cannot list every Project conversation.

## Connect a source only if you need it

Enable sources individually. Open the panel again to refresh enabled sources. **Filter** covers recent local sessions. New users start in **All workspaces**.

| Source | What you can do |
| --- | --- |
| Codex cloud | Listing requires a CLI with `codex cloud list --json`. If unavailable, import a link and reply on the original site. |
| Claude Code | With a compatible CLI, check the destination thread and message before queuing a reply. Queued does not mean delivered. |
| Claude Managed Agents | The app needs the provider’s API credential in its environment. Confirm a reply only for an idle main session. |

The screenshot and release checks use sample records. Live access depends on the provider, account and client version. Never put credentials in a link or export.

[User guide](../USER_GUIDE.md)
