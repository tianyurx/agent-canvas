# Which agent checked the export?

[简体中文](README.zh-CN.md) · [Interactive comparison](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#reports) · [User guide](../../USER_GUIDE.md) · [Build from source](../../BUILD.md)

**0.42.10 EA1** · Available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64. These screenshots show simulated Conductor sessions in the macOS preview. The page on the website switches between two screenshots. It never reads your local sessions.

## 1. Find the work the parent did

Select **Prepare the release**. The right panel opens **Chat** at the latest reply. Claude reports that the preview is ready. Under **Artifacts**, choose **View all** to see the four items associated with this session across turns. The recorded changes include `home.html` and `theme.css`. The preview URL appears as **Mentioned**. Open the site yourself to verify it.

[![The parent shows Ready for review, a collapsed tool group and four linked items.](parent.png)](parent.png)

## 2. Check the subagent’s report

Expand the parent branch and select **Review the export**. Codex shows mobile and desktop results in a table. This subagent has one linked item, `review.md`. Inspect that file before accepting the result. Select the parent again to return to its four items.

[![The selected Codex subagent shows its mobile and desktop checks and one linked report, review.md. Simulated data.](child.png)](child.png)

## 3. Check the evidence before sharing

- **Chat** opens long replies at the heading. It supports headings, lists, tables, code and links. **Copy** places the original reply, including Markdown, on your clipboard.
- **Activity → Tools only** shows calls and results. Expand a collapsed group in Chat to inspect a reported failure or switch back to **Show all events** for the timeline.
- **Artifacts** separates recorded writes (**File change**), references in a reply (**Mentioned**) and items added by hand (**Linked**). Check the actual file or page before marking the task complete.
- **Forward** keeps its existing excerpt limits. Reading more of a reply does not add the extra text to a forwarded draft. [Review the excerpt](../forwarding/README.md) before sending it.

## When a reply looks incomplete

Chat can display available text beyond the old 6,000-character cutoff. Very long replies may appear as plain text. If the newest page contains only tool events, Chat can look back up to three more pages. Choose **Load earlier** to go further when available. A single record can exceed the 2 MiB read window, or the provider may omit part of a reply. Check the original client if text is missing.

[Privacy and clipboard](../../PRIVACY.md) · [Third-party notices](../../THIRD_PARTY_NOTICES.txt) · [Current downloads](https://canvas.playrill.app/#downloads)
