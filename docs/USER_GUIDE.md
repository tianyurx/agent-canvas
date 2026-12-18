# Agent Canvas user guide
**Try a workflow with sample data.** [Would you ship a 29-row export from 30 orders?](https://canvas.playrill.app/release-check.html?utm_source=github) · [Which product leaves more after costs?](https://canvas.playrill.app/shop-daily.html?utm_source=github) Start in your browser. Copy the example into a connected chat when you want to run it.

**[0.43.2 · Did the tests run on this commit?](review-evidence/README.md)** Mark a wait that needs a JUnit report. See a missing report or a commit mismatch on the arrow and jump to the task that owes the result. Mac users can also track rule changes in a Conductor handoff.


**[Run a team and schedule a repeat](team-runs/README.md)** · Follow four roles through an Alphabet research memo and check what each role will receive before it starts.

**[Cloud sessions →](cloud-sessions/README.md)** Save Claude and Codex links by project, connect a follow-up to its parent and reopen the original conversation.

**[Team template library](https://canvas.playrill.app/templates.html)** · Pick a sample, review the roles and paste the brief into **Next up → Projects**. [Try a release review](https://canvas.playrill.app/templates.html#canvas/release-check) or [share your own template by PR](../templates/README.md). [Opus Planner + Astra Workers](https://canvas.playrill.app/templates.html#canvas/opus-astra) (manual model selection).

**[Short video · The first 2 seconds](https://canvas.playrill.app/templates.html#canvas/opening-review)** · Test three openings against your original, then check the result after posting. In 0.42.20 EA1, download and import the JSON. You supply the clips and metrics.

**[One builds, one reviews](https://canvas.playrill.app/templates.html#canvas/dual-review)** · The output has no duplicates, but the order changed. Would you accept it? Try the review in your browser, then copy the two-step brief into the desktop app. [Canvas Chat and Add reviewer in 0.42.19 EA1](preview/reviewer/README.md)

**0.42.19 EA1** · Expand progress updates and available provider summaries in Chat.

Select an agent or subagent and open **Chat** on the right. Expand **Reasoning summary** above the reply to see the mobile and tablet checks alongside a progress update. Open **1 tool call** separately to see which file the agent read. [Compare the five Chat views](preview/steps/README.md)

**[Hand off (combine)](multi-select/README.md#combine)** appears when you select two or more sources. Check the labeled excerpts in one message for one recipient. With a single source, the button reads **Hand off**.

**0.42.19 EA1** · Search for a subagent by task or original name. Choose **Select** to pick several agents, then **Hand off (combine)** to edit one combined brief. Preview the full text before confirming. [**See the four steps, queue controls and restore options →**](multi-select/README.md)

**0.42.19 EA1** · Open **At a glance** to find the session that needs you. In **Collaboration timeline**, follow a wait or a handoff back to its evidence. [**Walk through a checkout release →**](collaboration/README.md)

## Quick start

[See all seven full-size screenshots](quick-start/README.md) · **[Open the seven-step guide in your browser](https://canvas.playrill.app/quick-start.html)** · [简体中文](https://canvas.playrill.app/quick-start-zh.html)

A team is checking 12 CSV files before a release. The files passed, but the default export format is still undecided. Tap the illustration on each page to see what happens. Use **Next**, **Back**, the dots or the arrow keys to move between steps. Switch languages at any point. **Skip** and **Finish** both lead to **Replay guide**.

This works on a phone or computer without an account or installation. All sessions and files are simulated. The guide sends no messages, changes no schedules and uses no model quota.

| Step | What to try |
| --- | --- |
| [1 · Chat and Artifacts](https://canvas.playrill.app/quick-start.html) | Select the Codex card. Read the update in **Chat** and look for linked files in **Artifacts**. |
| [2 · Message](https://canvas.playrill.app/quick-start.html#step-2) | Ask Codex which checks are left. The sample reply separates the 12 passing files from the open decision. |
| [3 · Canvas chat](https://canvas.playrill.app/quick-start.html#step-3) | Preview a plan for the team. Codex checks the files and Claude Code reviews the results. |
| [4 · Next up](https://canvas.playrill.app/quick-start.html#step-4) | Open the review item and check the latest reply before assigning more work. |
| [5 · Wait](https://canvas.playrill.app/quick-start.html#step-5) | Inspect the arrow. Release review once asked to wait for export design. Check the original chat to see whether it still needs to wait. |
| [6 · Hand off](https://canvas.playrill.app/quick-start.html#step-6) | Keep CSV as the default and ask Codex to verify all 12 files. Leave the logo change out. Check the recipient and draft together. |
| [7 · Schedules](https://canvas.playrill.app/quick-start.html#step-7) | Open **Calendar** and inspect both starts at 09:00. Use **Review** to decide whether they conflict. |

[![Development preview with simulated data. The Website workspace branches into a release review in Claude Code and an export task in Codex.](quick-start/session.png)](https://canvas.playrill.app/quick-start.html)

*Step 1 in the desktop development preview, with simulated data. Select the screenshot to try the web guide.*

**Desktop availability** · Current downloads do not include the in-app tour. In the development build, new profiles see it on first launch and can replay it in **Settings → General → Quick start guide**. If you use the public build, [start here](#first-launch).

## Start a branch or hand off to an existing agent?

**0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.**

Right-click an agent or open its details. Choose **Branch** to try a different plan. Edit the starting context and file paths. Creating the branch sends nothing. **Start** sends the reviewed text with your first message. Choose **Hand off** to continue in an existing chat and review the destination before sending.

[![Branch and Hand off on the Codex card in Web](branches/node-menu.png)](branches/README.md)

Simulated data. Branches last for this window. Long chats may be excerpted. Use **View source** to go back.

[See the three steps](branches/README.md) · [Open the gallery](https://canvas.playrill.app/#branches)

<!-- workspace-preview -->
**0.42.19 EA1 · [Which workspace needs you first?](preview/workspace/README.md)** · [See the screenshots](https://canvas.playrill.app/#workspace-preview)

Find the right Codex chat, group workspaces, check token coverage and choose which earlier decisions and file paths to pass on. 0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64. All examples use simulated data.

**0.42.19 EA1 · [Find a screenshot from an agent reply](preview/artifact-paths/README.md)** · [Path diagram](https://canvas.playrill.app/#artifact-paths)

A worker repeated a directory, left out the folder after a pattern, or shortened the last filename in a range? Choose **Rescan outputs**. Canvas checks the literal location first, skips uncertain paths and leaves bookmarks untouched.

[README](../README.md) · [简体中文](USER_GUIDE.zh-CN.md) · [Harness catalog](HARNESSES.md) · [Install](../INSTALL.md) · [Privacy](PRIVACY.md) · [Build](BUILD.md)

**0.42.19 · Early Access 1 · [Which order came last, 850 or 900?](preview/last-order/README.md)**

Check the skill files, decide which rule to use and review the brief before sending. Available in 0.42.19 EA1.

**[8 hands-on tutorials](tutorials/README.md)** · [Discussions](https://github.com/tianyurx/agent-canvas/discussions) · [Ask a question](https://github.com/tianyurx/agent-canvas/discussions/categories/q-a)

**Early Access** · Start with [a sample release](#follow-a-release) in the browser or [your own sessions](#find-a-session) on the desktop. The browser demo uses synthetic work and simulates sends. Real desktop clients can send context to a provider and incur charges.

**[0.42.19 · Early Access · Which agent checked the export?](preview/reports/README.md)** Select the parent to see four linked items. Select its subagent to check the two screen sizes and open `review.md`. Read the report in **Chat**, expand a tool group if it shows failures, or select **Activity → Tools only**. **Copy** keeps the Markdown. For records beyond the 2 MiB window or missing text, check the original client. Available in 0.42.19 EA1 for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

**Read file citations.** In **Chat** and **Next up**, select a cited filename to see or copy the recorded path. Canvas does not read the file. Expand **Memory sources** for references and notes. **Copy** keeps the filenames and omits recognized citation metadata. Select **Original** to see and copy the loaded reply with paths and source records. Select **Formatted** to return. Code examples and incomplete markers stay in the text.

**Read your own message.** In **Chat**, **You** supports Markdown. Recognized Conductor attachments appear below the request. **Copy** copies the request with its Markdown. **Original** shows the loaded text including attachment instructions and paths. Use **Formatted** to switch back. For user messages longer than 6,000 characters, check the source app.

**Forward a single question** · Select the latest request and its matching reply. Check the draft again if the local source changes. From the live receipt you can withdraw one queued message or request a local stop for a submitted turn. Remote work may continue. [See both receipts](preview/forwarding/README.md)

Available in 0.42.19 EA1 on Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

**Settings feedback · 0.42.19** · Want to compare two agents’ edits to the same page? Draft an idea in **Settings → Feedback**. Select **Copy draft**, then paste and review it on GitHub before posting. Opening the link sends no draft. [See the screenshots or give feedback directly](preview/feedback/README.md)

## Create a task and keep chatting

In **Canvas chat** or the dock, ask “Can you create a task?” or describe the outcome, such as “Find me a partner to prepare the exhibition checklist.” Check the proposed name, optional goal and main agent. Expand the suggestion to see your original message. You can add branches later.

- **Create & chat** saves the task and opens its main agent. The first message is an editable draft of the name and goal. Only **Start** sends it to the selected client. Review the account and model first. Provider charges may apply.
- **Save task** keeps the task without an agent. Open it and choose **Main agent** when a client is available. Use **Continue chat** to return to the same agent and draft in this window. The desktop saves the task locally. Reloading or closing the window ends the managed chat.
- On desktop, a local Ollama agent can interpret the current message. Open the auto repair menu in Canvas chat to turn this off for the current chat. If unavailable, use “Create a task” or the task button. Browser demos use local commands and simulated conversations.

## All workspaces, grouped by project

Find a project on a green card. Click its number to expand workspaces in place, or select the card to open every branch. Standalone sessions keep their own entry. Search for a workspace or filter the list to keep the project in view. Lines here show membership. Check Interactions for actual messages.

[All workspaces, grouped by project](preview/workbenches/README.md) · [Switch views](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#workbenches)

**Next up** shows replies and shared artifacts before you prepare an assignment. Inspect any excerpts before assigning. **Sort nodes** can use seven days of local opening history. **Edit canvas name** stores a local alias and offers optional Ollama suggestions.

**Experimental Mac direct send** requires macOS Accessibility and a verified, idle local Conductor main chat. A click can send a real, billable message. Canvas reuses the selected chat or asks Conductor to open it in the background. Conductor may briefly come forward. **Open chat** intentionally switches to Conductor. Choose **Use drafts only** to stay in manual mode. Check the target before retrying an uncertain result. [Privacy and permissions](PRIVACY.md)

## 0.41.1 · Which agent asked the question?

Available on Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

Claude Code and Codex can use the same session ID. In earlier builds, opening one card could show text from the other. Version 0.41.1 checks the source before displaying a question or preparing an excerpt. On earlier builds, open the original conversation to verify each excerpt and recipient before sending. If it looks wrong, cancel the draft. [See both cards, the draft and the reply](preview/session-identity/README.md)

## Grouping and queues

Claude Code is writing a welcome email while Codex checks the signup form. Ask Canvas chat to **Organize agents**. When activity changes, **Review changes** refreshes the proposal. Choose **Apply grouping** separately. [Compare both screens](preview/organize/README.md).

Open **View members** to check task names. A quiet log cannot tell you whether a task finished. Pause or resume each managed queue separately. If a Codex follow-up is unconfirmed, check its original thread before trying again. Canvas never resends it automatically.

### What if a receipt disappears?

When you opt into saving receipts before assigning work, a change to saved history can put pending forwards on hold. Check the original conversation first. **Retry save** saves the record only. Turning saving back on affects future work. It cannot reconstruct cleared history, and a late reply can still appear in the open window.

## Also in 0.40.0

[Explore the screens](preview/README.md) · [Try 12 workflows](USE_CASES.md)

1. Open **Tasks → Waiting** to find a blocked export. Select **canvas.png**. Follow a recorded edit back to its agent and compare it with a mention.
2. Open **Next up**. Review the design and writing steps, then the implementation that waits for both. Check each account, model, shared excerpt and acceptance criterion. Inspect the result before accepting it.
3. Choose **Suggest a model** for an Ollama agent. Compatible ACP selectors can offer choices too. Check availability before starting. History can influence ranking only when two candidates each have three comparable ratings for the task type.
4. Ask Sprig to schedule a morning report and change its time to check conflicts. The default is a reminder. Local drafting needs separate approval and current data from you. Background operation after closing a Mac window is optional. Quitting stops local schedules. Verify external alerts on the receiving device.
5. In **Questions**, check that the destination accepts replies. Use **Continue elsewhere** to review a draft before changing accounts. Compare saved files in **Agent files → History** before restoring.
6. Ask Sprig which pull request to review. Check conflicts, approvals and the current GitHub head. Confirm each merge separately.

## First launch

The desktop app starts automatic setup by default. It can run status checks for installed Codex and Claude Code clients, query local Ollama, and summarize schedules and extensions. It checks again about every five minutes while visible. These checks can cause client network requests.

- **Review setup** shows the connection cards. Use **Check now** after installing a tool. A signed-in status alone says nothing about remaining quota. If the result is unconfirmed, inspect the account in the original client.
- **Turn off** stops automatic setup checks. **×** dismisses the notice and leaves the checks enabled. If you disabled them in 0.16, confirm your choice again after upgrading.
- Review **Filter → Standalone sessions** and **Artifacts → Auto-link outputs** separately. These control session and output discovery.
- Open **Settings → Accounts & usage → Canvas account → Preferences & local history** to review local defaults. This release keeps them on this device. Model performance history has its own control under **Canvas assistant**.

To try the first-run message without scanning your device, use `/#welcome` on the [local demo server](../README.md#run-the-demo).

## Keep workspace notes private

Select a workspace card and open **Notes**. Save decisions, to-dos and items to verify. The sidebar shows a note icon without any text. To remove the note, clear all three fields and save. Canvas keeps these in this device's application storage, separate from the checkout. Clearing application data removes the notes. Anyone with access to the same local app profile can read them.

No note is attached to model inputs by default. For a specific transfer choose **Hand off**, pick B and expand **Workspace notes**. Select individual sections and use **Preview full message** to check the text. Canceling or changing B resets the selection. A change to a selected section requires a new review.

## Share a plan with several workspaces

1. Open **Share plan** on a Conductor workspace. Paste an excerpt or use **Load plan.md** to read the current root file, including uncommitted edits. The file must be a regular UTF-8 document up to 256 KiB. Shorten the editable text if the full message exceeds 8,000 characters.
2. Select idle chats in other workspaces. Choose **Review deliveries** and check each chat, branch and complete message. Recipients get text and need no source path. The local file stays in place.
3. **Confirm and send** uses Conductor direct send on macOS and can consume each account's quota. Canvas checks the file and pending destinations again between sends. If something changes, review again. Earlier posts remain posted. **Posted** confirms a message in the target chat. Check the actual work separately.
4. A local digest prevents another identical post to the same destination. An uncertain receipt also stops automatic repetition. Inspect the destination manually before deciding whether another message is needed. Plan text is kept in the open dialog. Copy unsent edits before closing.

## Set project model rules

On a workspace with a known repository choose **Model rules**. Enable restrictions, choose a provider, enter one exact model ID or local tag, click **Allow** for each entry and **Save rules**. An empty list blocks all models. Open **Models restricted** to edit or disable. Workspaces with the same repository share the list. An identical display name alone has no effect.

Canvas checks the resolved model against all involved projects, including on forwarded work, account changes and queue pickup. Use a recently verified Codex or Claude account with a matching identity, or a local Ollama chat tag. A default model, unverifiable account, unsupported route or unverified external handoff stays unsent. When any restriction is active, requests without a verifiable project also stop, including global model helpers. Check the draft, project, provider, model and login before retrying.

These local controls apply to model requests and handoffs initiated through this Canvas interface. They do not stop a turn already underway or control external clients, independent CLI runs, manual clipboard use, credential checks or other devices. Use provider-side policies for organization-wide enforcement.

## Find the main Codex chat

> 0.42.19 EA1 · [Three chats have the same name. Which one is working?](preview/workspace/README.md)

Two Codex nodes can have the same title. **Side chat** marks a separate conversation. Select it and choose **View main chat** above the Chat tab to open its exact parent in Canvas. The button shows the parent's own status. Canvas keeps messages and drafts separate. If the parent is missing or ambiguous, check **Standalone sessions** and open the original client. Canvas never guesses from a title.

An empty side chat has no messages of its own. To continue it use **Open in Codex**. **New agent** starts a separate conversation with your draft.

Codex may split a long thread into several files. When those files form a single chain and the local index confirms its current file, Canvas shows the conversation once and reads that file. Use Codex for earlier segments. Unresolved copies stay hidden.

## Check usage by platform

> 0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

Choose **Usage** in the top bar (the gauge on narrow screens). Open **Session details → Token usage** for a single chat. **View platform usage** returns to the same overview. The context percentage measures how much of that chat’s context window is occupied. A cost marked **Est.** comes from the session record.

- **Account limits** shows connected profiles separately. **Refresh limits** checks the configured CLIs and may contact providers. It sends no chat prompt. A current Codex account response can show the percentage left and reset time for each window. Refresh after five minutes or a reset. API profiles use metered billing. When Claude Code does not report a limit, check **/usage** in that client.
- **Tokens by platform** covers the current local index across accounts. **Refresh local** reads local counters only. Enable **Filter → Standalone sessions** to include standalone tools. Child and archived chats are excluded. See the coverage count beside each figure.
- **Session totals** uses recorded cumulative values. For chats without a total, Canvas checks the newest records of up to 48 supported sessions, plus available Canvas turns. **Latest pages only** shows partial input or output separately. Input includes reported cache reads. A dash means no figure is available. Usage on other devices and missing records may change your actual bill or quota.

## Organize the sidebar

> 0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

Hover over a workspace icon for a list of states and counts. A pulse means working, an hourglass means waiting for input, a red alert means error and an empty circle means idle. Collapsed headings show attention counts. A moon means quiet. Only you mark a main task complete.

1. Go to **Workspaces → Organize**. Enter a name and choose **Create group**. Use the pencil to rename it. Click the heading in the sidebar to collapse or expand it.
2. In **Whole projects**, select a group for the project, including future workspaces. Use an individual workspace menu to make an exception. **Ungrouped** removes that workspace from its custom group. Choosing a project destination again replaces individual exceptions. **Automatic** restores its original grouping.
3. Drag a group or workspace handle, or use the arrows. For a single list across projects, enable **One list for ungrouped workspaces**. This works without creating a group. **Reset order** restores the default order and keeps the assignments.
4. To remove a group, choose **Dissolve group** and confirm. Its members follow their project settings. This layout is local to Canvas. Tasks, project membership, Conductor Sections, folders and Git branches stay intact.

## Hand off to another agent on the canvas

> 0.42.19 EA1 is available for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

Select agent A. In the expanded **Session details** or **Subagent details** choose **Hand off** (**Hand off on canvas** for a Conductor source). The banner identifies A. Click agent B on the canvas or focus B and press Enter. You can switch workspaces or expand branches while choosing. Esc cancels.

1. Check both names, providers, workspaces and ID endings. **Project brief** shows the workspace, available goals, excerpts from A’s earlier messages and the latest exchange. It reads locally, up to 32 pages or the page reaching two million characters. The count shows how many messages were reviewed. If excerpts are shortened, use **Find earlier messages** to search the available background and add a missing detail. **Latest only** keeps a separate editable draft.
   - Review **File locations** for plans, results, references and attachments. Selected paths are included as text. Relative paths are marked. Bookmark links and URLs in the list start unchecked. A path does not guarantee access or confirm the file still exists.
   - Check the source directory and remove private details in the text as well as the list. The message limit is 8,000 characters, including the question and formatting. Files and permissions stay where they are.
2. Add a question or a next step. If you leave it blank, the message asks B to acknowledge the context and wait. **Preview full message** shows the actual text. **Confirm handoff** uses B’s model allowance and opens its chat for follow-up. The receiving client controls its available tools. A report without a chat can start a separate Canvas conversation with the selected model. Later handoffs reuse that conversation.
3. If only **Open draft in B** appears, review the draft in B and use its available send or copy options. Existing drafts, active destinations and changed identities stop the handoff. Check an uncertain delivery in the original chat before trying again. Canvas never automatically resends it.

For supported standalone or Conductor chats the direct action uses the same desktop send controls as **Message**. A confirmed post or reply adds a connection for this window. It does not certify task completion. Canvas-managed assignments use the managed forward history. For a tracked Conductor brief, use the separate **Hand off** action in the Conductor message composer.

## Open the original conversation

Select a session in the desktop app. Use **Open in Codex**, **Open in Claude** or **Open in Conductor** at the top of **Session details**, even when the summary is folded. The crosshair beside the name centers the node on the canvas. Neither action sends or copies your draft.

- Codex uses the full thread ID, including for a subagent with its own thread. Claude Code needs a unique active Claude Desktop session linked to that CLI session. On Mac, a chat managed by Conductor opens through Conductor. **Open parent in…** targets the parent when the subagent has no separate window. Check the selected chat in the destination app. That app chooses which window to use.
- **Open Antigravity**, **Open Antigravity IDE** and **Open VS Code** on Mac bring up the application only. For an exact record, use **Show in Finder**. Other desktop platforms offer **Show log folder** for indexed logs. For agents created inside Canvas, use **Focus chat**.
- Click the small arrow beside the button to find the log or copy the session ID. **Copy resume command** is available for supported CLI sessions. Review the command and run it yourself in the original project if needed. Canvas never runs the copied command.

## Chat with a subagent that only has a report

Select the subagent, even if it is marked **Done**. In **Message · Canvas chat**, check the model and account beside the label. Opening a report or typing keeps the draft local. If no model is available, connect a supported client and choose **Check again**.

1. Write your question. For context, **Quote reply** adds up to 2,000 characters from the latest available reply to the editable draft. Review it before sending. The first turn shares only your draft. The parent conversation, original logs and workspace files stay out of the new chat.
2. Click **Send** or press Command or Control + Enter. Canvas creates one linked chat and sends your message in one step. Codex or Claude Code uses your selected account and may incur charges. Ollama uses an installed local model. The browser demo simulates replies.
3. Read replies below the original report. Select the same subagent again to continue or click the Canvas chat heading to open its linked node. Both views share one draft and recent completed turns. The original report stays intact. If sending fails, check the status before trying again. There is no automatic retry.

The chat belongs to this window and starts in an empty folder. Closing or reloading the window ends it. **Message parent**, when available before creation, opens a separate draft for review without sending.

## Plan work from a workbench or workspace

Open a project workbench or select a workspace. In **Message · Canvas chat**, describe the result you want. A workbench can divide a request among its member workspaces. A workspace limits the plan to that one workspace. The global Canvas chat draft stays separate.

1. Expand the model row to check the account, model and exact input. **Plan** or Enter requests one analysis using your selected Codex or Claude Code account, which can consume quota or incur charges. You can also select a local Ollama model. Shift + Enter adds a line. Selecting a node does not start inference.
2. Canvas includes your request and a bounded directory of names, branches, providers and statuses. It omits chat transcripts and file contents. Check names for sensitive text. The directory covers up to 24 workspaces and 32 available agents, taking recent candidates from each workspace in turn. For a partial list, open a narrower workspace.
3. Check the proposed destinations, assumptions and constraints for up to six assignments. **Edit request** lets you clarify a question or change the plan. Replanning uses another turn. **Prepare all drafts** stages messages locally. It never starts workers. If a step cannot be prepared, earlier drafts stay in place.
4. **Open draft** takes you to an existing chat. **Create and review draft** creates a Canvas thread under the proposed parent, or a new top-level agent in a workspace with no eligible candidates. These agents start with an empty folder and the planning account. Graph placement does not grant access to a checkout or inherit chat history. Review each draft before **Send** or **Start**. Execution can incur separate charges.

Drafts, plans and Canvas children last for this window. An existing draft is never overwritten. A changed destination requires another review. If a checkout disappears, find its Canvas agents in **My agents**. No automatic retry or provider switch follows a failed plan. The browser demo simulates planning.

## Message a standalone agent

Select an agent and type in **Message** at the bottom of **Session details**. Drafts stay with each node in this window. Enter adds a line. **Send** or Command/Ctrl + Enter requests one turn in the selected conversation using the local CLI's default account. The client may send context to its service and incur model charges. Check the account before sending.

- **0.42.20 source** · Check the model, account and tool mode before sending. Eligible Codex and Claude Code chats default to Agent. Codex can edit and run commands in the project sandbox. Claude Code can request approval. Choose Read only to inspect files or Chat in Claude Code to disable file tools. In 0.42.19 original sessions still use the read-only Codex sandbox or Claude Code with tools off.
- **Antigravity**, **Muse Code** and **Copilot CLI** require an installed command with ACP session loading. Canvas checks the session before releasing the draft. Antigravity App and IDE records also require the CLI to replay the matching last user message. Some clients cannot resume these records. Client-configured tools may run.
- **Copy draft** lets you paste into the original client, including VS Code Chat. **New agent** opens a separate setup with just your draft. Check the harness and account before starting. **Message parent** opens the parent for review and leaves existing drafts intact.

If the chat changes, review the latest messages first. For an unconfirmed result, check the original client before trying again. Canvas keeps your draft and never retries automatically. A reply from the client can appear before the local history updates. Conductor and Canvas-managed chats keep their existing send controls.

## Find a session

Drag **More nodes** or **More workspaces** by the label, count or empty space on the card. Only that card moves. A click, Enter or Space still shows the next page. Canvas remembers the position in this view, even when the count changes. Use **Layout** to clear all manual positions in the view.

Use **⌘K** on Mac or **Ctrl K** on Windows and Linux. Expand a workspace, then select a session or child to inspect messages and tool activity. Drag the background to pan, scroll to zoom and choose **Fit** to bring expanded nodes into view.

| Goal | Action |
| --- | --- |
| Find an existing conversation | Turn on **Filter → Standalone sessions**. The default recent feed covers up to 60 roots updated in the last 48 hours. For supported older editor records, try **Older VS Code & Copilot**. |
| Check which clients are available | Open **Settings → New agent → Harness inventory**. Search by command or provider. A readable log, an installed command and a client that can accept a task are three different checks. |
| Inspect an editor session | Search for VS Code Chat or GitHub Copilot CLI and use **View recent sessions** where available. Your original editor retains control of its chat. |
| Start a new conversation | Choose an installed client or plan a task. For an Agent Client Protocol (ACP) client, **Check protocol** starts the command and tests initialization. It leaves sign-in and a real task untested. |

Standalone history includes supported records from Claude Code, Codex, Antigravity, Muse, VS Code Chat and Copilot CLI. A recent timestamp cannot tell you whether a process is still running. The [Windows and Ubuntu installation check](https://github.com/tianyurx/agent-canvas/actions/runs/49722432692) uses six synthetic sessions. External client versions and local formats vary.

> 0.42.19 EA1 · [Three chats have the same name. Which one is working?](preview/workspace/README.md)

**Working** counts agents in the current view, including collapsed branches. Conductor supplies its own status. For standalone Codex chats and native Codex subagents, Canvas looks for a turn start or execution in the last 90 seconds. During a pause, local Codex history can extend this to five minutes from the last work record if the same turn is still open and history matches the log end. Completion, a final answer or interruption clears the signal.

Canvas also checks for a recent unambiguous Claude Code busy record, a running Antigravity planner or a Copilot CLI tool start at the end of a local log. These signals expire after 90 seconds. **Recent** and **Quiet** describe log age. Neither proves completion. Long silent runs and clients without activity records can be missed. Check the original session before retrying.

## Follow a release

Try this in the [browser demo](../README.md#run-the-demo). The corresponding desktop workbench uses local Conductor project data on macOS.

1. Click **studio/relay** in the sidebar. It groups `feat/session-graph` and `feat/export`. Both branches start selected when you choose **Create task**.
2. Name the task “Release review”. Search for `signal`, add **main** from **Release Engine** and choose **Save task**. The task now spans two projects.
3. Under **Main tasks**, select the new entry. Follow the wait from **Review release checklist** to **Design release exports**. Click the connection to check the underlying event. Use **Map** for traffic between workspaces and **Session tree** to return.
4. Open **Next up** and select **Review child results**. Both export subagents have finished. Choose **Open source**, compare their work and edit the assignment. Only include recent messages if the receiver needs them.

A main task groups existing branches. Removing a task leaves the branches intact. Desktop groupings persist locally. In the browser, reload to reset the example.

## Shared files and sites

For a relative image mentioned by a worker inside `.context`, Canvas checks the reported location first. A repeated directory, a matching screenshot pattern on the same line or an abbreviated range endpoint can identify a specific file. Canvas checks that path without listing the folder. It skips unresolved shorthand and leaves saved paths alone. If a file moves, use **Rescan outputs** for detected links or **Edit links** to correct a bookmark. **Save and edit links** lets you save a corrected path for a detected item.

Click the paperclip count on an agent or select an entry in **Artifacts**. Inspect why each agent is linked.

| Label | What you can conclude |
| --- | --- |
| **File change recorded** | The session recorded a file event. Check the actual file or diff for the result. |
| **Mentioned in reply** | The address appeared in text. A mention alone cannot establish an edit or a deployment. |
| **Linked manually** | Someone associated this item with the agent. |

Use **Preview image** for a supported local image. Confirm the address before opening a site in your browser. **Keep in library** saves the address and links locally. If an output is missing, select the older session and try **Rescan outputs**.

## Claude Code to Codex

This route requires macOS, local Conductor, an eligible idle Claude Code session and an installed Codex CLI.

1. Open **Hand off**. For a short brief choose **Another chat**. For a new local Codex thread choose **Codex CLI**. Check the destination branch and directory.
2. Select **Check tools**. Expand a missing server or changed skill. Canvas compares local declarations and available evidence of past tool use. Matching a skill’s main `SKILL.md` leaves companion files, permissions and server access to verify.
3. Choose **Import into Codex** only if the receiving client may read the entire transcript. Import creates a local thread. It sends no new prompt.
4. **Review next turn** starts the installed client, which can load hooks or plugins. Check the displayed account, provider, model, working directory and session. Discard the draft if any are wrong.
5. Approve **Send** for one turn. The provider may receive imported context. Choose **Show on canvas** and inspect **Latest Codex turn**. Check the files and run a test before recording a result.

![Simulated Codex review with a destination, session, model and editable next message.](codex-continue.png)

For example, ask the recipient to compare the CSV header with the export schema and list any missing columns. A reply is evidence of delivery. Compare it with an exported sample before accepting the work.

### Review a returned task · 0.41.0

This walkthrough uses local Conductor on Mac. Use the 0.42.20 Apple Silicon build.

On Mac with Conductor, check the note below **Reply received**. If the local record does not match, check the original Codex thread before retrying. In **Handoffs** or **Latest Codex turn**, expand **Your review → Review files & tests**. Compare a linked file with its saved baseline or open a JUnit XML report from your own test run. [See a failed check and the fix](preview/review/README.md).

## Interrupted handoffs

Open **Handoffs → Managed forwards**. Compare the source, target and latest status, then inspect the target’s actual chat and files.

- **Stopped** means the local attempt stopped. The provider may already have started.
- **Canceled** means the client acknowledged cancellation. Earlier changes may remain.
- **Unconfirmed** means Canvas lacks a reliable result. Check the target before retrying. **Review draft** lets you edit a copy and approve a new send.

![Simulated stopped forward. Its timeline shows that provider cancellation remains unconfirmed.](forward-history.png)

Receipt history starts in memory. On desktop you can opt to save future receipt metadata locally. Message text and retry drafts stay out of that record. An unresolved send never triggers an automatic resend.

### Review before sharing · 0.41.0

In **Next up → Projects**, choose **Review before sharing replies** before assigning a plan with dependencies. Review the recipient and excerpts, then share or stop. Optional test reports stay on this device. [Follow the four steps](preview/sharing/README.md).

## Models and results

Open **Settings → New agent → Plan a task**. A new plan starts a separate conversation in an empty folder. Include a test case or a sample in the assignment if the agent needs one. Check the client’s permissions before sending.

1. Choose **Local only** before checking models if you want this planner to consider only Ollama. This choice applies to the current plan. Automatic setup is controlled separately.
2. Inspect **Task type** and **Planning priority**. Use **Compare or override** to choose a different eligible option. A preference for lower cost or faster replies cannot guarantee an outcome.
3. Review the proposed model and effort. Approve one request. If the client or model changes, review the revised proposal. Expand **Run note** in the session to see the reason for a fallback.
4. In **Settings → Canvas assistant → Model insights**, compare accepted and reworked samples. Local performance tracking starts on. You can disable it and clear local samples. Reference prices and client-reported usage may differ from a provider invoice.

## Schedules

Open **Canvas chat** and ask “Group my schedules by topic”, “Show group 1”, then “Remove this group”. Check the names each time you regroup. The number follows the current list. The schedule commands run locally using a limited set of English and Chinese phrases.

- **Hide in chat** changes the visible list. The jobs keep running.
- For eligible Mac jobs, **Review pause** previews the selection. Only **Confirm pause** changes the definitions. **Undo pause** can restore the last verified batch within ten minutes while the panel stays open, before refreshing or changing the files.
- **Schedules → Review** separates similar instructions from nearby starts. Inspect the next occurrences and preview any suggested change. Local system schedules are read-only.

## Skills and agent files

**Settings → Extensions → Compare only** shows differences across clients. Check **Sources** for incomplete reads. A cached plugin can be present while disabled for the receiving project.

On a supported Mac, open **Agent files** from a local Conductor workspace or session. Check the scope and path before saving. Several agents can share the same instructions. **Draft copy** prepares one `SKILL.md`. Review any additional files it references. Inspect the change preview, then save if appropriate. To recover an earlier version, review its contents and choose **Restore as new revision**.

**New skill → Plan and delegate** and **New subagent** prepare instructions or profiles for the host. You can suggest a role, model or reasoning effort. The host determines what it can run.

## Local data

| Source | How Canvas uses it |
| --- | --- |
| `~/Library/Application Support/com.conductor.app/conductor.db` | Reads local workspaces, session relationships and interaction evidence on macOS. |
| `~/.claude/projects/` | Reads supported Claude Code transcripts, child logs and parent metadata. |
| `$CODEX_HOME/sessions/` or `~/.codex/sessions/` | Reads Codex rollout metadata, parent threads and activity. |
| `external_agent_session_imports.json` in the Codex home | With standalone sessions enabled, matches historical imports to unique visible sessions. A regular ledger must be at most 2 MiB. A source transcript can have changed since import. |

The desktop index refreshes about every five seconds. Tool indexing starts from the last 12 MiB per Claude or Codex log with a shared 48 MiB budget per refresh. A connection can take several passes to appear. Missing, oversized or ambiguous records may never appear. Review the original client before relying on a missing link.

Messages, filenames and workspace paths can be sensitive. Use synthetic examples for public reports. See [privacy](PRIVACY.md) and [private security reporting](../SECURITY.md).

## Source map

| Area | Start here |
| --- | --- |
| Discovery and history | [Session index](../src-tauri/src/discovery.rs) · [Detail reader](../src-tauri/src/detail.rs) · [Import matching](../src-tauri/src/import_links.rs) |
| Interaction evidence | [Database relationships](../src-tauri/src/relations.rs) · [Tool events](../src-tauri/src/tool_links.rs) · [Inspector](../src/Connections.tsx) |
| Canvas | [Data types](../src/types.ts) · [Layout](../src/layout.ts) · [Graph](../src/Graph.tsx) |
| Handoffs and planning | [Handoff targets](../src-tauri/src/handoff.rs) · [Receipts](../src/forwardJournal.ts) · [Next up](../src/NextUp.tsx) · [Planner](../src/TaskPlanPanel.tsx) |
| Settings and schedules | [Automatic setup](../src/useAutoSetup.ts) · [Model insights](../src/canvasInsights.ts) · [Schedule chat](../src/ScheduleChat.tsx) |

## Optional developer checks

For the macOS importer integration test, set `UAC_TEST_CODEX` to the absolute path of a trusted local Codex executable. The test copies it into a disposable fixture, imports a synthetic Claude log twice and checks that the source stays unchanged. It does not initiate a model turn.

```sh
UAC_TEST_CODEX="$HOME/Library/Application Support/com.conductor.app/bin/codex" cargo test --release --locked --manifest-path src-tauri/Cargo.toml official_import_round_trip -- --ignored
```

The packaged executable accepts `--check` for aggregate discovery metrics and `--ui-check` for a WebView exercise on a Mac with local data. These diagnostics can read actual histories. For a synthetic check, use the [portable smoke test](BUILD.md) in an isolated OS account.
