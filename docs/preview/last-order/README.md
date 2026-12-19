# Which order came last, 850 or 900?

[简体中文](README.zh-CN.md) · [User guide](../../USER_GUIDE.md) · [All examples](../../USE_CASES.md)

**0.42.11 · Early Access 1** · Sample data throughout. Available in 0.42.11 EA1. Conductor integration requires a Mac.

Claude Code exported two orders. Codex sees two rows. Even if the rows are reversed, the count still matches. Which ID should be in the final row?

| sequence_no | order_id | What this row tells us |
| ---: | ---: | --- |
| 100 | 900 | Largest ID |
| 101 | 850 | Last order by sequence |

Here the sequence number sets the order. Sequence 101 comes last, so the CSV must end in **850**. Taking the largest ID gives **900** and would let a reversed export pass.

![Claude Code uses max(sequence_no). Codex uses max(order_id).](lo-review.png)

## Hand the check from Claude Code to Codex

1. Open **Draft handoff → Another chat** and confirm the destination. Check that Codex has the CSV and the authoritative source data in its own workspace. Copying a brief between workspaces leaves the files in place.
2. Optionally open **Check tools**. In the sample, both agents have a skill called release-notes. Under **Compare rules**, read the two file locations and line numbers. Confirm which files each client actually loads.
3. If a relevant mismatch appears, choose **Add source rule to brief** or write your own instruction. Read the brief and confirm **I checked the ordering rule in this brief** before continuing. The check leaves your wording and skill files alone until you choose an action.
4. Ask Codex to keep the CSV in its existing order. If it ends in 900, report the mismatch and leave the issue open. Even an ending of 850 only proves this one check.

> Read orders.csv without sorting or editing it. In the authoritative local data, find the row with the highest sequence_no. Compare that row’s order_id with the final CSV row. Report both IDs. Leave the issue open.

The review recognizes a small set of explicit minimum and maximum rules. It cannot establish which skill wins at runtime or verify the meaning of every instruction. A missing warning leaves the check up to you.

## Who is waiting for this work?

Select the export task in a single workspace. Its children stay visible. Follow Related to see the review waiting on a different branch and the agent that sent a message. You can inspect three direct connections at a time without regrouping the project.

Preview a connection to keep the current filters and manual positions. Following the agent may switch workspaces. Use the original artifact links to check shared work. Matching names alone do not establish a relationship.

![Two related agents beside the selected export task and its children.](lo-related.png)

## What else starts at 9 a.m.?

Open Schedules → Calendar → Week. Pick an hour to see nearby starts and filter by source. Four jobs share this hour. Their times alone cannot tell you whether they do the same work.

![Week view with four starts in the selected hour.](lo-week.png)

## How busy is the rest of the month?

Switch to Month and select December 14. The calendar estimates seven starts that day. Looking at another date leaves schedules unchanged.

Use the original seven-day review window to compare eligible pairs. Sleep, time zones and provider delays can affect actual starts.

![Month view with December 14 selected.](lo-month.png)

## Where did the dashboard go?

With Auto-link outputs on, select the original session and open Artifacts. Canvas checks a limited amount of older local history. This example finds the edited analytics page and a second page that was only mentioned. Neither opens on selection.

Open a linked file to inspect its code or choose a site preview if available. Check the original session if an older link is missing.

![Artifacts distinguishes a file change from a mention.](lo-pages.png)

## Which Mac app needs permission?

To send to a supported Conductor chat, enable Accessibility only for the trusted copy of Agent Canvas. Before 0.44.0 the app is listed as Universal Agent Canvas. This lets the app control other apps. You can keep using drafts instead. Returning to Canvas or changing chats never sends a draft on its own.

On macOS, start from an eligible idle chat. Choose **Allow Send on Mac**, then review **System Settings → Privacy & Security → Accessibility**. Use **Check again** and verify the target before sending. Permission retention across a signed upgrade still needs testing.

![The draft waits for a separate send action after Check again.](lo-permission.png)
