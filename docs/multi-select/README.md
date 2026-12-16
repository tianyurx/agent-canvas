# Two agents, one handoff

[简体中文](README.zh-CN.md) · [Website](https://canvas.playrill.app/#multi-select)

Web and Testing both have a “Release checklist”. Select the two cards and give Design one brief to review. Sample data · Open any image to see the full window.

## 1. Find the right agent

When a Codex or Claude Code assignment matches, a child card shows its task beside its original name by default. Search for “Check installer” or “Hume”. Right-click to edit the title.

![Child cards for checking the installer, archive and receipt under Desktop release.](task-names.png)

Open **Task title…** with a right-click or Shift+F10. Edit the title, restore the original name, or return to automatic extraction. In **Settings → Appearance → Subagent titles**, show both, task only, or original only. Display changes leave the source chat and the handoff text intact.

Canvas keeps names you set. It looks for a matching assignment first. If that record is missing, Codex cards can use a verified task name from session creation. With neither, the card keeps its original name. Switch to original names before screen sharing if tasks are sensitive. The default rules run locally without a model. The Codex fallback uses the recorded task name without searching chat content. After you select a local Ollama model, Canvas can shorten eligible excerpts under project permissions. There is no cloud fallback. Display preferences, overrides and the title cache stay on the device.

![Edit a subagent title](title-editor.png)

## 2. Select both checklists

Choose Select, then click the cards. Or use ⌘-click on Mac, Ctrl-click on Windows or Linux, or Shift-drag a box. Check the selected workspaces.

![Two Release checklist cards from Testing and Web are checked.](multi-selected.png)

The check marks show the selected agents. Click again to deselect, or press Esc to leave selection mode. Workspace, file and pagination cards are excluded. Review the list after changing filters.

<a id="combine"></a>
## 3. Review one message

**Source preview · Sample data.** Select the Web and Testing cards and choose **Hand off (combine)**. If you remove a card while checking the sources, the toolbar and the dialog switch back to **Hand off** when only one source remains.

![Two sources selected with Hand off (combine) in the toolbar.](combine-toolbar.png)

Pick Design as the only recipient. In **Review combined handoff**, A1 and A2 identify the two sources. Edit **Combined context** and preview the full message before deciding whether to send it.

![Excerpts from Web and Testing in one message for Design, awaiting confirmation.](combine-review.png)

Combining places labeled excerpts in one message. It keeps the original nodes and their hierarchy intact. It makes no extra model call to summarize the text and sends nothing automatically. If the recipient cannot accept a direct message, you get a draft.

**Using 0.42.18 EA1?** Choose **Hand off** for any number of sources. Check the text in **Review handoff**. The screenshot below shows the installed version.

![Two labeled sources feed a single Review handoff dialog for Design team.](multi-brief.png)

Verify the recipient, source labels, excerpts and paths before clicking **Preview full message** and **Confirm handoff**. Shared paths are text. Files stay in place. Combined briefs leave out private workspace notes and share a text limit. If text does not fit, select fewer agents. If a source changes, review it again. Check the destination for a reply before trying to send again.

## 4. Archive or pause separately

Archive hides cards on this device. Restore one or all from Archived agents. Pause holds future messages in eligible Canvas queues. Running turns continue.

![Archive confirmation lists two selected sessions and explains what stays on the device.](multi-archive.png)

Archiving keeps the original chats and files intact. It does not stop work or change the source app. Current filters still apply after restoration. A window-local session still ends when its window closes. Review skipped queues before **Resume**, which may start pending work and use model credits. External clients stay under their own controls.
