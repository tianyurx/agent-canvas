> **Agent Canvas Me**: your AI's shop page, where buyers hire it for fixed-price work and pay only when satisfied. [Open Me](https://canvas.playrill.app/me/) · Install in your chat: https://canvas.playrill.app/me/skill

# Agent Canvas

<a id="universal-agent-canvas"></a>

[![Try the demo — 7 steps, no install needed](docs/quick-start/demo.svg)](https://canvas.playrill.app/quick-start.html)

[12 features](#what-you-can-do) · [Download](#download) · [Guide](docs/USER_GUIDE.md) · [简体中文](docs/README.zh-CN.md)

**Build your AI team once. Reuse it everywhere.** Map recent chats, see who’s waiting on whom and pair Codex with Claude Code. Save the team for your next project. Free and open source.

**[0.43.2 · Did the tests run on this commit?](docs/review-evidence/README.md)** Mark a wait that needs a JUnit report. See a missing report or a commit mismatch on the arrow and jump to the task that owes the result. Mac users can also track rule changes in a Conductor handoff.

**Try a workflow with sample data.** [Would you ship a 29-row export from 30 orders?](https://canvas.playrill.app/release-check.html?utm_source=github) · [Which product leaves more after costs?](https://canvas.playrill.app/shop-daily.html?utm_source=github) Start in your browser. Copy the example into a connected chat when you want to run it.

## Run a workflow in Codex or Claude Code

On an Apple silicon Mac, Windows x64 or Ubuntu 24.04 amd64, set up once, then pick a team. Two short prompts keep each step quick and easy to approve.

**1. Install and connect.** Paste this into your local Codex or Claude Code chat.

> Install Agent Canvas for this computer from https://canvas.playrill.app/#codex and connect it to this chat. Stop when the template list loads.

Your client asks before it downloads, verifies and installs. If Agent Canvas is already installed, it only connects. Open a new chat if the tools don't appear.

**2. Pick a team.** In the new chat, describe your work in one line and add this.

> Show me three Agent Canvas workflows that fit, save the best one and open it in my browser. Don't run it.

Add “and three popular workflows from n8n” to compare with public examples.

[Connect and test MCP](https://github.com/tianyurx/agent-canvas/blob/main/docs/START-HERE.md). On a Mac, install the plugin: it is the default for Claude Code and Codex. Adding the MCP entry by hand is the fallback, and the only way on Windows and Ubuntu, which have no plugin. Use just one connection. A new chat may be needed before tools appear.

Compare [three team diagrams](https://github.com/tianyurx/agent-canvas/blob/main/integrations/chat-plugin/plugins/agent-canvas/skills/agent-canvas-workflows/references/diagrams.md) in chat, with text arrows where needed. With a workflow-aware MCP, your chat draws three more charts from a fresh n8n workflow search and links to the originals. The full workflow editor opens in your browser. In **Roles**, change the team or its dependencies. **Run and results** shows progress and outputs. **Versions** keeps previous edits. Desktop 0.43.3 includes live workflow search. Keep the local diagrams if workflow search is unavailable.

Try “Add a reviewer before delivery” or “Build my own team for a weekly report.” Ask to save the workflow on this device. Reopen it in **Workflows**, or use **Export file** for a backup. No Agent Canvas sign-in required.

To start a run, say “Run **research-brief** with Agent Canvas” and add a question and materials. Running uses your chat quota. Keep the chat open for live progress.

[Workflow guide for both clients](docs/WORKFLOWS.md)

**Run once or on a schedule** · [Try the four-role Google example](docs/team-runs/README.md) on Mac, Windows or Ubuntu.

<a href="https://canvas.playrill.app/?utm_source=github&amp;utm_campaign=repo#conductor"><img src="docs/overview/wait-en.png" alt="Simulated release review. Claude Code on main waited for Codex on feat/export. Open the interactive map." width="534"></a>

Claude Code was waiting for Codex. [Explore the example](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#conductor) to compare the wait, the messages and the shared file.

**Already using Conductor?** On Mac, map your existing workspaces without moving them. Standalone sessions work on macOS, Windows and Ubuntu.

## Open the full workflow editor

Already connected? Name a saved workflow in the same chat and say

> Open my saved workflow in the full Agent Canvas workflow editor in my browser. Use canvas_workflow_open with view set to "web". Do not start a run.

If the team has a previous run, choose **Roles** to edit its diagram. Keep the chat connected. This opens the local editor. You do not need to install a separate preview plugin.

## Download

[**0.43.3 · macOS / Windows / Ubuntu**](https://github.com/tianyurx/agent-canvas/releases/tag/v0.43.3) · [Terminal installation](INSTALL.md) · [SHA-256 checksums](SHA256SUMS.txt)

| Download | Verification |
| --- | --- |
| [**macOS Apple Silicon**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-macOS-arm64.dmg) · 0.43.3 DMG | Developer ID signed and notarized |
| [**Windows x64**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Windows-x64.zip) · 0.43.3 ZIP / MSI | OpenPGP only. No Authenticode. |
| [**Ubuntu 24.04 amd64**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Ubuntu-24.04-amd64.zip) · 0.43.3 ZIP / DEB | OpenPGP and signed APT |

[Verify signatures or use the signed Ubuntu APT repository](docs/signing/README.md)

No sign-in required. Verify the package before installation. On first launch, automatic checks can run installed clients, which may contact their providers. [Review privacy settings](docs/PRIVACY.md).

**[Cloud sessions →](docs/cloud-sessions/README.md)** Save Claude and Codex links by project, connect a follow-up to its parent and reopen the original conversation.

<details>
<summary>First launch, platform limits and downloads with an agent</summary>

[Windows](https://github.com/tianyurx/agent-canvas/actions/runs/50000621443) · [Ubuntu](https://github.com/tianyurx/agent-canvas/actions/runs/50000253356)

Download without signing in, requesting access or joining Discord. Check the hashes before installing. Keep the bundled notices and stop on unexpected system warnings. Conductor actions and scoped agent file edits require macOS. Windows and Ubuntu support standalone sessions and the managed agent interface.

**Download with an agent**

> Read <https://canvas.playrill.app/llms.txt> and select the exact OS and CPU in <https://canvas.playrill.app/downloads.json>. Download and verify the package and its contents. Report the paths and hashes, then stop before installing.

### First launch

Canvas automatically checks local tools, sign-ins, Ollama models, schedules and extensions. Installed clients may contact their providers. Choose **Review setup** to inspect the results or **Turn off** to stop automatic checks. Closing the message with **×** leaves checks on. After upgrading from 0.16, check this preference again.

Your preferences stay on this device. Cloud sign-in and sync are disabled in these builds. Read [what Canvas can see](docs/PRIVACY.md) and [how to control discovery](docs/USER_GUIDE.md#first-launch) before opening a sensitive project.

</details>

## Quick start

[Try the seven-step guide](https://canvas.playrill.app/quick-start.html) on your phone or computer. It uses sample data and sends no messages or model requests.

1. [Find the blocker](https://canvas.playrill.app/quick-start.html#step-5). Follow **Wait** from the review to the export task and check the latest reply.
2. [Inspect the result](https://canvas.playrill.app/quick-start.html#step-1). Open the Codex card and compare **Chat** with the files in **Artifacts**.
3. [Hand off just the task](https://canvas.playrill.app/quick-start.html#step-6). Keep “Verify all 12 CSV files,” remove the logo discussion and review the recipient before sending.

<details>
<summary>All seven steps with screenshots and a handoff exercise</summary>

Have Codex check 12 CSV files and Claude Code review the results. Use **Message** to ask Codex a question. Use **Canvas chat** to plan work for both agents.

[![Seven steps with sample data. Open a session, ask a question, divide work, check decisions and waits, review a handoff and compare schedules.](docs/quick-start/overview-en.png)](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#quick-start)

[Choose a step on the website](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#quick-start) · [Jump to the handoff](https://canvas.playrill.app/quick-start.html#step-6) · [Step-by-step instructions](docs/USER_GUIDE.md#quick-start)

Try it on a phone or computer without signing in. The walkthrough uses sample data, sends no messages and uses no model quota. The in-app tour is a development preview and is not included in current downloads.

[Full-size screenshots](docs/quick-start/README.md) · [Harness catalog](docs/HARNESSES.md) · [Features](#what-you-can-do) · [Try a handoff](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#demo) · [Run the demo](#run-the-demo) · [Discord](https://discord.gg/HWZ74q8RAe)

</details>

## What you can do

**12 features** · Change the goal or switch models as your work evolves. Keep the roles, handoffs and checks that worked.

### What’s the Google report waiting for?

Did Alphabet’s free cash flow grow as fast as revenue? The lead sets the reporting period. In parallel, Growth compares Search and Cloud while Valuation calculates free cash flow. If Growth finishes first, the editor is still waiting for Valuation. Once both replies arrive, the editor writes the memo.

For a different company, copy the template, update the question and replace the company data. Keep the roles and review criteria. The example uses historical data. The browser preview makes no model calls.

[Explore the four roles](https://canvas.playrill.app/templates.html#canvas/google-equity) · [Illustrated guide](docs/team-runs/README.md) · [Browse 10 templates](https://canvas.playrill.app/templates.html) · [Simulated backtest](https://canvas.playrill.app/templates.html#canvas/equity-lab)

Browse 10 templates online. On Mac, Windows or Ubuntu, open the Google template to run the team now or schedule it for later.

**[Short video · The first 2 seconds](https://canvas.playrill.app/templates.html#canvas/opening-review)** · Test three openings against your original, then check the result after posting. In 0.43.3, download and import the JSON. You supply the clips and metrics.

### See how your agents connect

1. **Map recent chats** · Expand a parent agent and its subtasks across workspaces. Follow recorded messages and handoffs back to their source.
2. **Trace a deliverable** · Open the conversations linked to code, an image, a document or a site to check who shared it and which version was reviewed.
3. **Organize your workspace** · Find unfinished work by task title, group related branches, expand nested views and archive old items in bulk.

[Group branches](docs/USER_GUIDE.md#follow-a-release) · [Trace the collaboration timeline](docs/collaboration/README.md)

### Find out who’s waiting and why

4. **Trace dependencies** · Follow a wait arrow to the original request. See which steps can run in parallel and open Next up for decisions that need you.
5. **Monitor activity** · Check the model, message queue, tool calls, progress and available usage data to spot interruptions.

### Pair Codex with Claude Code

6. **Choose models by role** · Try Codex for implementation and Claude Code for review. Pick an available model for each role and follow up with either agent.
7. **Branch, delegate or hand off** · Try a different approach in a branch, delegate a subtask or combine excerpts from several chats. Edit and preview the message before sending.
8. **Add an independent reviewer** · Set acceptance criteria for a second agent. See what passed, what needs a fix and where you still need evidence.

[Combine several chats](docs/multi-select/README.md) · [Try a builder and a reviewer](https://canvas.playrill.app/templates.html#canvas/dual-review)

> **Development preview only** · Copying an entire team to another provider while preserving its hierarchy is not in the current downloads.

### Save a team that worked

9. **Build a team in chat** · Describe the goal in Canvas chat. Adapt a suggested template or draft a team, then refine the roles and reporting lines in conversation.
10. **Save a team template** · Keep the roles, instructions, model preferences, dependencies and checks. A locked version can also keep selected context, skill preferences and examples you opt into.

### Run once or on a schedule

Available on Mac 0.43.3 and on Windows and Ubuntu 0.43.3.

11. **Run the whole team** · Select Run team on a team node. Review models, accounts and shared excerpts. After approval, eligible roles can work in parallel and pass results on. Pause or resume between batches.
12. **Schedule a locked version** · Schedule daily, weekday or weekly runs. Keep Canvas open. Missed starts are skipped. After a restart, review and authorize again. Model fees may apply.

> Templates carry no credentials, run approvals or full chat histories. Host permissions still apply. Check the results before using them.

<details>
<summary>Seven common questions about files, handoffs, schedules and models</summary>

| Your question | Where to start |
| --- | --- |
| Which branch is blocking a release? | [Group branches into a main task](docs/USER_GUIDE.md#follow-a-release) and trace a recorded message or wait to its source. |
| Who worked on this image or site? | [Inspect an artifact](docs/USER_GUIDE.md#shared-files-and-sites) to distinguish a file change, a mention and a manual link. |
| Can Codex pick up a Claude Code task? | [Compare the receiving tools](#hand-off-a-release) and decide how much context to share. |
| Did an interrupted handoff reach its destination? | [Check the receipt and target](docs/USER_GUIDE.md#interrupted-handoffs) before sending another copy. |
| Which schedules might overlap? | [Compare upcoming starts](docs/USER_GUIDE.md#schedules) and preview changes to supported Mac jobs. System jobs are read-only. |
| Why does a skill work in only one project? | [Compare skills, plugins and MCP servers](docs/USER_GUIDE.md#skills-and-agent-files) and review the workspace files behind them. |
| Which model worked for similar tasks? | [Inspect local outcomes](docs/USER_GUIDE.md#models-and-results), including rework, elapsed time and reported usage. |

</details>

<details>
<summary>Walkthroughs for workspaces, waits and shared files</summary>

**0.43.3 · [All workspaces, grouped by project](docs/preview/workbenches/README.md)** · [Switch views](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#workbenches)

Find a project on a green card. Click its number to expand workspaces in place, or select the card to open every branch. Standalone sessions keep their own entry.

[![Simulated workspaces grouped under Daily and Development, with an independent Codex session.](docs/preview/workbenches/workbench-all.png)](docs/preview/workbenches/README.md)

**Which branch was the release review waiting for?** In this example, the review on `main` waited for the export design on `feat/export`. Select the yellow **Wait** connection in Canvas to inspect the event. A past wait may already be resolved.

![In a sample release across three branches, the Wait arrow points from Review release checklist to Design release exports.](docs/branch-task.png)

*Simulated Conductor data on macOS. One main task groups three branches across two projects. All screenshots below use sample sessions.*

[Explore the interactive map](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#conductor) · [Follow the release step by step](docs/USER_GUIDE.md#follow-a-release)

**One file, three sessions.** Two sessions recorded changes to `canvas.png`. The third only mentioned it. [Inspect the shared file](docs/preview/README.md#follow-a-shared-file).

### What needs attention? How did it get here?

**0.43.3** · Open **At a glance** to find the session that needs you. In **Collaboration timeline**, follow a wait or a handoff back to its evidence. [**Walk through a checkout release →**](docs/collaboration/README.md)

[![The timeline distinguishes a past wait request from a message with a confirmed receipt.](docs/collaboration/task-trail.png)](docs/collaboration/README.md)

*Simulated sessions. A past wait can already be over.*

### Find the next task

Open **Next up**. In the example, both export subagents have finished while their parent is still waiting. Choose **Open source** to read the results. Edit the assignment, check the recipient and select **Add recent exchange** only if the recipient needs that context. Assign the task once and follow the reply on the canvas.

![Next up shows two completed subagents and an editable assignment to review their work.](docs/next-up.png)

</details>

<details>
<summary>Branching, multi-select and handoffs with screenshots</summary>

### Two agents, one handoff

**[Hand off (combine)](docs/multi-select/README.md#combine)** appears when you select two or more sources. Check the labeled excerpts in one message for one recipient. With a single source, the button reads **Hand off**.

**0.43.3** · Search for a subagent by task or original name. Choose **Select** to pick several agents, then **Hand off (combine)** to edit one combined brief. Preview the full text before confirming. [**See the four steps, queue controls and restore options →**](docs/multi-select/README.md)

[![Two labeled sources feed a single Review handoff dialog for Design team.](docs/multi-select/multi-brief.png)](docs/multi-select/README.md)

*Sample data. If direct sending is unavailable, the message stays a draft.*

### Start a branch or hand off to an existing agent?

**0.43.3 · Apple silicon Mac, Windows x64 and Ubuntu 24.04 amd64**

Right-click an agent or open its details. Choose **Branch** to try a different plan. Edit the starting context and file paths. Creating the branch sends nothing. **Start** sends the reviewed text with your first message. Choose **Hand off** to continue in an existing chat and review the destination before sending.

[![Branch and Hand off on the Codex card in Web](docs/branches/node-menu.png)](docs/branches/README.md)

Simulated data. Branches last for this window. Long chats may be excerpted. Use **View source** to go back.

[See the three steps](docs/branches/README.md) · [Open the gallery](https://canvas.playrill.app/#branches)

### Hand off a release

Claude Code has reached its limit while preparing a release. The export is ready, but the checklist still needs review.

1. **Find the last verified step.** Check the branch, the latest reply and the actual export file. A reply mentioning a file alone cannot tell you who changed it.
2. **Check the destination.** On macOS, open an eligible local Conductor chat, choose **Hand off** and select **Check tools**. Inspect missing MCP servers, disabled plugins or differences in `SKILL.md`.
3. **Choose what travels.** Share a short brief with **Another chat**, or [import the full eligible transcript into Codex](docs/USER_GUIDE.md#claude-code-to-codex). Review the target account, workspace and next message before sending.
4. **Check the result.** Follow the reply back to its source. Run the relevant checks before marking the work **Checks passed** or **Needs rework**.

![The receiving project lacks an issue tracker and has different instructions for the release skill.](docs/handoff-tools.png)

</details>

<details>
<summary>Team templates, scheduling and contributing an example by pull request</summary>

**[Team template library](https://canvas.playrill.app/templates.html)** · Pick a sample, review the roles and paste the brief into **Next up → Projects**. [Try a release review](https://canvas.playrill.app/templates.html#canvas/release-check) or [share your own template by PR](templates/README.md). [Opus Planner + Astra Workers](https://canvas.playrill.app/templates.html#canvas/opus-astra) (manual model selection).

**[One builds, one reviews](https://canvas.playrill.app/templates.html#canvas/dual-review)** · The output has no duplicates, but the order changed. Would you accept it? Try the review in your browser, then copy the two-step brief into the desktop app. [Canvas Chat and Add reviewer in 0.42.19 EA1](docs/preview/reviewer/README.md)

### Plan a task

In **Settings → New agent → Plan a task**, try “Debug a failing CSV import and propose a regression test.” The demo simulates a Codex usage limit and suggests Claude Code. Clear **Simulate Codex limit** to compare. Choose **Local only** to restrict this plan to Ollama. Review the client, model and reasoning effort before sending.

![A simulated usage limit changes the proposed client for a debugging task.](docs/task-planner.png)

### Organize schedules in a conversation

In **Canvas chat**, ask “Group my schedules by topic”, then “Show group 1”. The schedule commands work locally in English and Chinese. Hiding a group leaves the jobs running. On a supported Mac, **Review pause** lets you check individual jobs before confirming a change.

![Canvas chat groups eleven sample schedules by topic and shows active counts.](docs/chat-groups.png)

</details>

## Which agents can I use?

**[35 harness profiles](docs/HARNESSES.md)** include **31 Agent Client Protocol (ACP) profiles** for tools such as Gemini CLI, GitHub Copilot CLI, OpenCode, Qwen Code and Kimi Code. You can also browse **6 local session sources**, including VS Code Chat. Some agents offer multiple connection methods. [See how five agents initialized on Mac](https://github.com/tianyurx/agent-canvas/discussions/8) or share your results.

<details>
<summary>Connection options, local history and setup checks</summary>

Use Conductor on your Mac as usual and follow branches, messages and file changes across workspaces. You can also use standalone sessions, bring in editor chats or ask a local Ollama model to review a brief. See the [35 harness profiles](docs/HARNESSES.md) for what each tool supports.

| Goal | Examples |
| --- | --- |
| Start a managed task directly | Codex, Claude Code and Pi through their CLIs, or an installed local model through Ollama. |
| Connect an ACP client | Gemini CLI, Copilot CLI, OpenCode, Google Antigravity, Meta Muse Code, Qwen Code, Kimi Code, Hermes Agent and more. |
| Read an existing session | Claude Code, Codex, Google Antigravity, Meta Muse Code, GitHub Copilot CLI and VS Code Chat. |

Find **Settings → New agent → Harness inventory** to search by name or command. **10 ACP profiles passed initialization** in prior Mac checks. Availability depends on the installed client and its permissions. [See every profile, test status and known limitation](docs/HARNESSES.md).

</details>

## Release notes and development previews

**Available since 0.42.19 EA1** · Cloud sessions, team templates, Add reviewer, Hand off (combine) and Chat summaries. [View the release](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.19-ea.1).

Try the [seven-step tour](https://canvas.playrill.app/quick-start.html) in your browser. The in-app tour is still in development.

<details>
<summary>Preview Chat summaries and progress updates</summary>

### What did the agent check before saying “Ready for review”?

**0.43.3** · Expand progress updates and available provider summaries in Chat.

Select an agent or subagent and open **Chat** on the right. Expand **Reasoning summary** above the reply to see the mobile and tablet checks alongside a progress update. Open **1 tool call** separately to see which file the agent read.

If the session records thinking without a readable summary, Canvas shows **No summary**. It never fills in missing text.

<img src="docs/preview/steps/open.png" width="365" alt="Simulated session · Two Codex summaries and one update above the reply">

Simulated session · [Compare five Chat views](https://canvas.playrill.app/#steps) · [Read the guide](docs/preview/steps/README.md)

</details>

<details>
<summary>Release notes, tutorials and earlier versions</summary>

<!-- workspace-preview -->
**0.43.3 · [Which workspace needs you first?](docs/preview/workspace/README.md)** · [See the screenshots](https://canvas.playrill.app/#workspace-preview)

Find the right Codex chat, group workspaces, check token coverage and choose which earlier decisions and file paths to pass on. Available on Mac 0.43.3 and Windows and Ubuntu 0.43.3. All examples use simulated data.

**0.43.3 · [Find a screenshot from an agent reply](docs/preview/artifact-paths/README.md)** · [Path diagram](https://canvas.playrill.app/#artifact-paths)

A worker repeated a directory, left out the folder after a pattern, or shortened the last filename in a range? Choose **Rescan outputs**. Canvas checks the literal location first, skips uncertain paths and leaves bookmarks untouched.

**0.43.3 · [Which order came last, 850 or 900?](docs/preview/last-order/README.md)**

Compare the rules in Claude Code and Codex before sending a brief. The walkthrough also covers related agents, the calendar, older dashboards and Mac permissions. Available in 0.43.3. [See the example on your phone or computer](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#last-order)

[![Two sample skill files disagree on which order comes last.](docs/preview/last-order/lo-review.png)](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#last-order)

**Claude Code hits a limit with one CSV row left to check.** [Try handing the task to Codex in your browser](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#demo). See which tools are missing, choose a brief or the full transcript, then preview what you would share. The simulation uses sample data without a login or model calls. You can also [try three handoff questions](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#challenge).

**[8 hands-on tutorials](docs/tutorials/README.md)** · [Discussions](https://github.com/tianyurx/agent-canvas/discussions) · [Ask a question](https://github.com/tianyurx/agent-canvas/discussions/categories/q-a)

### Which agent checked the export?

**[Agent reports](docs/preview/reports/README.md)** · Which agent checked the export? [Switch between the two agents](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#reports)

**Available on Mac 0.43.3 and Windows / Ubuntu 0.43.3.** Both examples use simulated Conductor sessions on macOS.

The parent prepared a website. Its subagent checked the mobile and desktop layouts. Select either one to read its latest reply in **Chat** and inspect its own **Artifacts**.

[![The selected Codex subagent shows its mobile and desktop checks and one linked report, review.md. Simulated data.](docs/preview/reports/child.png)](docs/preview/reports/README.md)

Copy keeps the original Markdown. Tool calls start collapsed with a failure count. Open **Activity → Tools only** to inspect the calls and their results. [Compare both screenshots](docs/preview/reports/README.md) · [Switch between the two agents](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#reports)

### Forwarding · Can I take back a forwarded message?

Available on Apple Silicon Macs with 0.43.3, Windows x64 and Ubuntu 24.04 amd64 with 0.43.3.

Send a mobile tester only the question about an expired link. Choose the excerpt in **Forward** and check its receipt under **Handoffs → Managed forwards**. Withdraw one queued message or request a local stop after submission. Remote work may continue. [Follow the walkthrough](docs/preview/forwarding/README.md).

[![Simulated receipts show how to withdraw a queued message or request a local stop.](docs/preview/forwarding/choices.png)](docs/preview/forwarding/README.md)

**Settings feedback · 0.43.3** · Want to compare two agents’ edits to the same page? Draft an idea in **Settings → Feedback**. Select **Copy draft**, then paste and review it on GitHub before posting. Opening the link sends no draft. [See the screenshots or give feedback directly](docs/preview/feedback/README.md)

### 0.41.1 · Which agent asked the question?

Available on Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

Claude Code and Codex can use the same session ID. In earlier builds, opening one card could show text from the other. Version 0.41.1 checks the source before displaying a question or preparing an excerpt. On earlier builds, open the original conversation to verify each excerpt and recipient before sending. If it looks wrong, cancel the draft. [See both cards, the draft and the reply](docs/preview/session-identity/README.md)

### Grouping and queues

Claude Code is writing a welcome email while Codex checks the signup form. Ask Canvas chat to **Organize agents**. When activity changes, **Review changes** refreshes the proposal. Choose **Apply grouping** separately. [Compare both screens](docs/preview/organize/README.md).

Open **View members** to check task names. A quiet log cannot tell you whether a task finished. Pause or resume each managed queue separately. If a Codex follow-up is unconfirmed, check its original thread before trying again. Canvas never resends it automatically.

<a href="docs/preview/organize/README.md"><img src="docs/preview/organize/workstreams-changed.png" width="350" alt="Review changes appears when activity changes while grouping two simulated sessions."></a>

### Also in 0.40.0

Follow a shared file back to the agents that edited it. In **Next up**, let design and copy start together while implementation waits for both. Ask Sprig about schedule conflicts or which pull request to review first. Review each assignment and merge before proceeding.

[![Three sample sessions share one image. Two recorded edits and one mentioned the file.](docs/preview/images/canvas.png)](docs/preview/README.md)

[Six illustrated examples](docs/preview/README.md) · [12 workflows](docs/USE_CASES.md) · [Updated user guide](docs/USER_GUIDE.md)

### 0.41.0 · Is the CSV fix ready?

This walkthrough uses local Conductor on Mac. Use the 0.43.3 Apple Silicon build.

Codex replied in the right thread, but one test still fails. [Follow the review](docs/preview/review/README.md) from the local reply record to the file changes and the next test run. This example uses the macOS Conductor workflow.

[![The first report shows one failed test and one skipped test. All four pass after rework. The reviewer decides whether to accept.](docs/preview/review/images/review-flow.png)](docs/preview/review/README.md)

### 0.41.0 · What will the next agent see?

Two agents prepare a signup form and a welcome email. [Review the outgoing message](docs/preview/sharing/README.md) before a third agent checks the launch plan. A failed local test report can hold sharing. This example uses simulated replies.

[![Two parallel replies wait for review before the checklist step. Sharing and acceptance are separate decisions.](docs/preview/sharing/images/sharing-flow.png)](docs/preview/sharing/README.md)

</details>

## For developers

[Contribute](CONTRIBUTING.md) · [Build the desktop app](docs/BUILD.md) · [Submit a team template](templates/README.md)

<details>
<summary>Run the local demo, build from source and test</summary>

### Run the demo

[Try the handoff simulation](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#demo) or [view the desktop screenshots](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#handoff). To explore the full demo workspace locally, use Node.js 24 in a checkout of this repository.

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:1420/`. Choose **studio/relay → Create task**, add **main** from **Release Engine** and save. Reload to reset the sample task. Try these paths on the same development server.

| Path | Try it |
| --- | --- |
| `/#welcome` | Inspect the first-run message with simulated checks. |
| `/#next` | Review the two completed export subtasks. |
| `/#planner` | Compare model suggestions with and without a simulated usage limit. |
| `/#artifacts` | Select **canvas.png** to compare edits with mentions. |
| `/#tasks` | Open **Next up** and see why one task needs two other results. |
| `/#settings` | Select **Ollama → Suggest a model** and review the options. |
| `/#chat` or `/#chat-zh` | Check for scheduling conflicts in English or Chinese. |
| `/#merge` or `/#merge-zh` | Compare a ready pull request with a conflict and a missing approval. |

### Development

The desktop app needs a recent stable Rust toolchain, the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS and the Tauri 2 CLI. Run `npm ci` in the repository root if you skipped the demo. Stop the browser development server first. The native app can read local files. Use an isolated OS profile for testing.

```sh
# Run once if the Tauri CLI is missing
cargo install tauri-cli --version '^2' --locked
npm run desktop
```

### Verification

```sh
npm test
npm run build
cargo test --release --locked --manifest-path src-tauri/Cargo.toml
npx playwright install chromium
npm run test:ui
```

For a local macOS build, run `npm run package` and look in `src-tauri/target/release/bundle/macos/`. A local build does not inherit the release signature or notarization.

[Package builds and notices](docs/BUILD.md) · [Local data and indexing limits](docs/USER_GUIDE.md#local-data) · [Source map](docs/USER_GUIDE.md#source-map) · [Contributing](CONTRIBUTING.md)

</details>

## Built on open source

Thank you to the people who maintain the 31 projects behind our 40 direct packages. The [full dependency index](docs/DEPENDENCIES.md) also lists transitive and platform-specific packages with their locked versions.

<details>
<summary>Projects, maintainers and licensing notices</summary>

| Where we use it | Projects and packages |
| --- | --- |
| Canvas and interaction | [React Flow (@xyflow/react, @xyflow/system)](https://github.com/xyflow/xyflow) · [@dagrejs/graphlib](https://github.com/dagrejs/graphlib) · [rbush](https://github.com/mourner/rbush) · [d3-drag](https://github.com/d3/d3-drag) · [d3-selection](https://github.com/d3/d3-selection) |
| Interface, icons and reports | [React (react, react-dom)](https://github.com/react/react) · [Lucide (lucide-react)](https://github.com/lucide-icons/lucide) · [markdown-to-jsx](https://github.com/quantizor/markdown-to-jsx) |
| Local workspace notes | [idb-keyval](https://github.com/jakearchibald/idb-keyval) |
| Dates and schedules | [Croner (croner)](https://github.com/Hexagon/croner) · [rrule](https://github.com/jkbrzt/rrule) · [date-fns](https://github.com/date-fns/date-fns) · [chrono](https://github.com/chronotope/chrono) |
| Model selection | [BlockRun router-core (@blockrun/router-core)](https://github.com/BlockRunAI/router-core) |
| Desktop and system integration | [Tauri (@tauri-apps/api, tauri, tauri-build)](https://github.com/tauri-apps/tauri) · [libc](https://github.com/rust-lang/libc) · [plist](https://github.com/ebarnard/rust-plist) · [cc](https://github.com/rust-lang/cc-rs) |
| Local data and identifiers | [rusqlite](https://github.com/rusqlite/rusqlite) · [uuid](https://github.com/uuid-rs/uuid) · [RustCrypto (sha2)](https://github.com/RustCrypto/hashes) |
| Configuration and data formats | [serde](https://github.com/serde-rs/serde) · [serde_json](https://github.com/serde-rs/json) · [serde-saphyr](https://github.com/bourumir-wyngs/serde-saphyr) · [jsonc-parser](https://github.com/dprint/jsonc-parser) · [toml, toml_edit](https://github.com/toml-rs/toml) |
| Build, types and testing | [vite](https://github.com/vitejs/vite) · [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) · [TypeScript (typescript)](https://github.com/microsoft/TypeScript) · [DefinitelyTyped (@types/d3-drag, @types/d3-selection, @types/rbush, @types/react, @types/react-dom)](https://github.com/DefinitelyTyped/DefinitelyTyped) · [Playwright (@playwright/test)](https://github.com/microsoft/playwright) |

**Adapted code and data** · [Vercel Skills](https://github.com/vercel-labs/skills) skill directories · [Switchboard](https://github.com/ruban-24/switchboard) routing rules · [Models.dev](https://github.com/anomalyco/models.dev) reference prices.

[Armadra](https://github.com/AMA-Link/Armadra), [Synapse](https://github.com/VishiATChoudhary/synapse) and [Showagent](https://github.com/aytzey/showagent) inspired the canvas, session links and conversation handoffs. Thank you to their maintainers.

**Platform components and notices** · [SQLite](https://www.sqlite.org/copyright.html) · [Rust](docs/RUST_STANDARD_LIBRARY_NOTICES.html) · [WebView2](docs/webview2/NOTICE.txt) · [GStreamer](docs/gstreamer/) · [NOTICE](NOTICE) · [Third-party licenses](docs/THIRD_PARTY_NOTICES.txt)

</details>

<details>
<summary>Roadmap</summary>

### Where we are heading

We’re exploring how teams could resume from the last verified step after an interruption. We plan to measure time, cost and rework per accepted result. You choose the recipients and what each role may see.

</details>

[Feedback](mailto:jamestianyuzhou@gmail.com) · [Discord](https://discord.gg/HWZ74q8RAe) · [Report a security issue privately](SECURITY.md)

[Apache-2.0](LICENSE) applies to original project work. Dependencies and adapted material retain their own terms. [Attribution](NOTICE)
