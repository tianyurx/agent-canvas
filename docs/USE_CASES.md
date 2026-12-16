# 12 ways to use Agent Canvas

**[Cloud sessions →](cloud-sessions/README.md)** Save Claude and Codex links by project, connect a follow-up to its parent and reopen the original conversation.

**0.42.19 EA1** · Expand progress updates and available provider summaries in Chat.

**Review a page preview** · The agent says it is ready. Check which layouts it mentioned and which file it opened, then test the page on both screens. [Inspect the sample turn](preview/steps/README.md)

Web and Testing both have a “Release checklist”. Select the two cards and give Design one brief to review. **0.42.19 EA1** · Search for a subagent by task or original name. Choose **Select** to pick several agents, then **Hand off (combine)** to edit one combined brief. Preview the full text before confirming. [**See the four steps, queue controls and restore options →**](multi-select/README.md)

**Review a checkout release** · **0.42.19 EA1** · Open **At a glance** to find the session that needs you. In **Collaboration timeline**, follow a wait or a handoff back to its evidence. [**Walk through a checkout release →**](collaboration/README.md)

## Start a branch or hand off to an existing agent?

**0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.**

Right-click an agent or open its details. Choose **Branch** to try a different plan. Edit the starting context and file paths. Creating the branch sends nothing. **Start** sends the reviewed text with your first message. Choose **Hand off** to continue in an existing chat and review the destination before sending.

Simulated data. Branches last for this window. Long chats may be excerpted. Use **View source** to go back.

[See the three steps](branches/README.md) · [Open the gallery](https://canvas.playrill.app/#branches)

**0.42.19 EA1 · [Find a screenshot from an agent reply](preview/artifact-paths/README.md)** · [Path diagram](https://canvas.playrill.app/#artifact-paths)

A worker repeated a directory, left out the folder after a pattern, or shortened the last filename in a range? Choose **Rescan outputs**. Canvas checks the literal location first, skips uncertain paths and leaves bookmarks untouched.

[简体中文](USE_CASES.zh-CN.md) · [Run the demo](../README.md#run-the-demo) · [Screens](preview/README.md) · [User guide](USER_GUIDE.md)

**0.42.19 · Early Access 1 · [Which order came last, 850 or 900?](preview/last-order/README.md)**

Two rows still count as two when reversed. Try the sample brief to catch a wrong final order. Available in 0.42.19 EA1.

**[All workspaces, grouped by project](preview/workbenches/README.md)** · Which workspace is waiting? Follow the travel branch in Daily, then check the independent Codex entry. [Switch views](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#workbenches)

**Try one without an account.** Start the source demo, open **Canvas chat** and paste the first example. The browser uses sample jobs and simulated replies. Reload to reset it. For a specific example, append the indicated path to the local server address and open it in a fresh tab.

0.42.19 EA1 · Available on Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64. Local Conductor features require macOS. Real assignments can incur charges.

Claude Code is writing a welcome email while Codex checks the signup form. Ask Canvas chat to **Organize agents**. When activity changes, **Review changes** refreshes the proposal. Choose **Apply grouping** separately. [Compare both screens](preview/organize/README.md).

**Forwarding · Did I send the right question?** You discussed billing yesterday. Today a sign-up link has expired. In **Forward**, select only the latest request. If you spot a mistake, inspect the live receipt. You can withdraw a queued message. After submission, you can request a local stop, but the provider may continue working. [Compare the two receipts](preview/forwarding/README.md)

**0.41.1 · Which agent asked the question?** Claude Code and Codex can use the same session ID. In earlier builds, opening one card could show text from the other. Version 0.41.1 checks the source before displaying a question or preparing an excerpt. On earlier builds, open the original conversation to verify each excerpt and recipient before sending. If it looks wrong, cancel the draft. [See both cards, the draft and the reply](preview/session-identity/README.md)

## Morning market brief

**Canvas chat** · Demo `/#chat` · Mac Playbooks

> Every morning, analyze the US stock market, summarize the news and technical indicators, then write a report.

1. Look for **Daily** and **08:00** in your device’s time zone. “Every morning” includes weekends. Choose **Weekdays** for Monday through Friday. Neither setting checks exchange holidays.
2. In the demo, try **09:00**. The warning lists nearby jobs including **Daily build report**. Switch back to **08:00** and watch it clear. Canvas compares known starts within five minutes over the next seven days. A longer job could still overlap.
3. Under **Advanced → Acceptance criteria**, try “Check the date and sources. Flag missing data.” Choose **Schedule reminder** to save. **Cancel** leaves the schedule unchanged.
4. To rehearse right away, select **Start now**. At the scheduled time, use the bell → **Playbook due**. Choose **Create task**. Gather the current data from your own sources, prepare the report and link it with **Add deliverable**.
5. Choose **Edit task → Task status → Complete → Save task**. Open the bell → **Review result**. Check the report against your criteria, then choose **Accept result** or **Request changes**. Finish or skip the outstanding run before the next one starts.

!The demo shows a warning about nearby build jobs after changing the proposed time to 09:00

**What runs automatically?** The default sends a reminder inside Canvas. Optional local Ollama drafts use the goal and criteria only. They cannot retrieve current news, quotes or indicators. Keep Canvas running. The Mac background option covers closing the window. Quitting stops scheduling. **Pause** stops future starts.

**Want a phone alert?** In Settings → General → Telegram & Discord, send a test to your own destination, verify it there, select the events and choose **Received · Enable**. Reminders, results ready for review and acceptance are separate choices. The alert leaves out the report. Verify delivery on the receiving device.

[How Canvas reads the request](../src/playbookTime.ts) · Croner recurrence and checks · [Browser tests](../tests/playbooks.spec.ts)

## Overlapping schedules

**Demo or Mac** · Two build jobs start together. In **Canvas chat**, send `Group my schedules by topic`, then `Show group 1`. Check the names and sources. In **Schedules → Review**, compare their goals and preview **Suggested change**. Two nearby starts can serve different purposes.

**Check** the projected starts before applying any change. Eligible Mac jobs require confirmation. Verify the next run in the original app. Hiding a group affects only the chat view.

## Website launch

**Demo or Mac** · In **Canvas chat**, send `Create a project called Launch site, goal is Deliver the homepage`. Check the name, goal and branches, then **Save task**. Choose **Add deliverable**, enter `/demo/site/landing.tsx` in the demo or select your own file on Mac, then **Link deliverable**.

**Check** that searching **Tasks** for `landing` returns the project. The file should appear as a deliverable. A manual link alone records no agent activity.

**[0.42.19 · Early Access · Which agent checked the export?](preview/reports/README.md)** Select the parent to see four linked items. Select its subagent to check the two screen sizes and open `review.md`. Available in 0.42.19 EA1 for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

## Parallel work

**Demo or Mac** · Give a project the goal “Build a landing page for a hiking club with a trail guide and a member sign-up form.” Open Plan subtasks. Inspect each prompt, destination and acceptance check before choosing **Assign**.

**Check** that design and copy can start together and the implementation step waits for both. Review all three replies. Choose **Needs work** if the sign-up form is missing. Inspect the actual page before marking the project complete.

**0.41.0** · Before the third agent starts, check exactly what it will receive. [Try a signup form and welcome email](preview/sharing/README.md) with one optional test report that holds sharing.

## Model choice

**Demo or Mac** · For a sorting bug, open **Settings → New agent → Plan a task**. Enter “Fix a sorting bug in this example” with a small example and an expected result. Compare **Lower cost** and **Faster replies** under **Planning priority**. Use **Local only** before checking models if the example must stay on the device.

**Check** the account, model and supported effort before starting. The planner considers Codex, Claude Code and eligible local Ollama models. For feedback to influence ranking, at least two candidates each need three comparable ratings for that task type. The order can stay the same. The client picker also offers suggestions within selected clients. A launch profile alone says nothing about automatic model selection.

## Waiting agents

**Demo** `/#next` · Open **Next up → Sessions** and find **Design release exports**. Two children are marked done. Choose **Open source** and read the messages before assigning any follow-up. In a connected Mac session with a live question, open Questions, verify the recipient and choose **Reply**. Permissions have a separate review.

**Check** the receiving session for the next answer. If you use Assign, follow the forward link and receipt. If delivery is uncertain, inspect the receiver before retrying.

## Usage limits

**Mac with local Conductor** · Claude Code stopped after adding CSV export. Confirm it is idle. Select **Hand off → Codex CLI → Check tools**. Look for a missing `issues` MCP server or a different `release-notes` skill. Review the tool comparison and the Git checkout first.

- For a short brief, choose **Another chat**. For full history, approve Import into Codex only if the destination may read it. Choose **Review next turn** and verify the account, workspace and thread before sending.
- For a Canvas-managed agent changing accounts, use Continue elsewhere instead. The source keeps its draft. Review the exact text for the new conversation.

**Check** the matching reply and the export itself. A useful first instruction is “Inspect the existing CSV export. Identify the first missing check and explain how to verify it.” An import creates a thread. Sending a turn takes separate approval.

**0.41.0** · Try a stricter requirement. Trim the CSV labels but preserve spaces inside quotes. [See why a matched Codex reply still needs a test](preview/review/README.md).

## Shared artifacts

**Demo** `/#artifacts` · Choose **canvas.png** under **Artifacts**. Inspect its owners, then filter **Paths → Artifacts**. Use **Keep in library** for a site you revisit. On Mac, Open in Canvas and reload after an edit.

**Check** which agent has a [recorded file change](USER_GUIDE.md#shared-files-and-sites) and which only mentioned the image. For a website, verify the deployed URL separately.

## File recovery

**Mac** · A release skill changed unexpectedly. Use Settings → Extensions → Compare only to inspect sources. For a saved skill or memory file, open **Agent files → History**. If missing, select **File type → Deleted**, compare the saved contents and choose **Restore as new revision**.

**Check** the restored text and companion scripts. For missing code, compare a saved file revision through **Artifacts → Code → Git history**. Stop other writers first. Files without a captured revision may be unrecoverable.

## Merge order

**Demo** · Demo `/#merge` · Ask Sprig `Which PRs can I merge?` in chat and choose **Review merge order**, or open the sample map directly. PR #42 targets the branch in #41. Inspect the conflict on #42 and the proposed review of #41.

**Check** the base, head, approvals and required checks on GitHub. Sprig suggests one review. Confirm each merge separately.

## Rehearse a remote plan

In the demo, choose **Remote tasks → Auto plan** and enter “Continue this project tonight and keep costs low.” Choose **Review plan**. Check each instruction, device and estimate against the sample result. This rehearsal cannot dispatch a live job or change another device. The standard build includes no hosted dispatch service or mobile download.

## Check settings on a second computer

Open `/#welcome` and `/#profile` in separate tabs. Use **Review setup** to check which tools are detected, then **Set preferences** to favor lower costs or **Skip** to leave the defaults. The sample account illustrates the interface. Standard builds keep preferences on the device, so verify your settings on each computer.
