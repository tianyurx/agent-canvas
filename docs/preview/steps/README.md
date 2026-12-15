# What did the agent check before saying “Ready for review”?

[简体中文](README.zh-CN.md) · [Switch between screenshots on the website](https://canvas.playrill.app/#steps)

**Source preview** · The new summary and progress controls are not in the 0.42.18 EA1 downloads.

Select an agent or subagent and open **Chat** on the right. Expand **Reasoning summary** above the reply to see the mobile and tablet checks alongside a progress update. Open **1 tool call** separately to see which file the agent read.

These screenshots use simulated data. Click a row or focus it and press **Enter** or **Space**. Press again to collapse it.

## Collapsed

Read the latest reply first. The folded row shows how many summaries and updates are available for this turn.

<img src="closed.png" width="365" alt="Collapsed Chat with counts and the latest reply">

## Summary

Two summaries mention mobile and tablet layouts. The line between them is a progress update from Codex.

<img src="open.png" width="365" alt="Two Codex summaries and one update above the reply">

## Tool call

Expand “1 tool call” to inspect the Read result for preview.css. Reading a file alone cannot confirm the page looks right.

<img src="tools.png" width="365" alt="The Read tool displays preview.css and its result">

## Progress only

When there are progress updates alone, expand “Progress updates” to read them. Live updates can also appear in the chat.

<img src="progress.png" width="365" alt="One progress update without a summary">

## No summary

The session recorded thinking without readable text. Canvas shows “No summary” and keeps the available update. It never invents a summary.

<img src="hidden.png" width="365" alt="No summary with an available progress update">

## What appears in Chat

Canvas reads supported display summaries from local Codex and Claude Code records, including compatible records imported from Conductor. What appears depends on the tool, version and records loaded. Use **Load earlier** for older messages. If a turn has no recorded thinking or progress, Canvas adds no summary row.

The viewer does not decrypt hidden text or call a model to fill gaps. **Copy** on the latest reply and automatic handoff excerpts omit the summary rows. Check for sensitive details before sharing your screen. [Privacy notes](../../PRIVACY.md)
