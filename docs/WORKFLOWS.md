# Build a workflow from Codex or Claude Code

Describe the work in a local chat. Canvas saves it as a team you can see, edit, run and schedule.

**Try a workflow with sample data.** [Would you ship a 29-row export from 30 orders?](https://canvas.playrill.app/release-check.html?utm_source=github) · [Which product leaves more after costs?](https://canvas.playrill.app/shop-daily.html?utm_source=github) Start in your browser. Copy the example into a connected chat when you want to run it.

### From the gallery to your chat · 0.43.3

All ten official [gallery examples](https://canvas.playrill.app/templates.html) share their codes with the local MCP catalog. The 13 earlier workflows keep their codes, including `shop-daily`. Community JSON stays separate until reviewed.

1. Open an example. Under **Codex / Claude Code**, copy the prompt that saves a local copy into a connected chat. Confirm the exact code. If the result is missing or ambiguous, stop and check the installed version.
2. Review the local copy. Saving a copy preserves existing edits. Check the roles and inputs before running. A named role does not grant model or account access.
3. To try `release-check` in 0.44.0 or later, paste a summary of the changes, the test evidence as text and the known issues as `evidence`. The review works from that text, names the evidence it used and lists the open risks. In 0.43.3 this template is the CSV export exercise below, and the evidence is its commit, row counts and last IDs. In both versions it cannot read CI or approve a release, and a green result in your text does not prove your CI is trustworthy. You decide. Select a JUnit XML file by hand in the desktop app.

   Sample input, a CSV export that lost its last row:

   ```text
   Version 2.4.1. Summary: the CSV export now sorts by timestamp, then sequence number.
   Test evidence: commit b92f. 30 orders in, 29 rows out before the fix. After the fix 30 rows, final ID 30. No test for two orders with the same timestamp.
   Known issues: a repeated export has not been tried.
   ```
4. For `shop-daily`, provide `sales` and optionally `costs`. From 0.44.0 Canvas computes sales less ads and product cost when the run starts, without a page open. In 0.43.3 the local run page computes them, so keep that page open. A missing cost leaves contribution unknown. Other expenses are excluded. Use anonymized examples and explicitly ask to run in the current chat. A run can use chat quota.


## Start from your current chat

Use [one installation prompt](../INSTALL.md) for Apple silicon Macs, Windows x64 and Ubuntu 24.04 amd64. [Connect and verify](START-HERE.md) the current client. A successful catalog call confirms availability. The chat then suggests three workflows based on work you describe. Pick one before running.

## Mac plugin

Install the [signed 0.43.3 DMG](../INSTALL.md), verify it, then install the plugin in the client you use. This is the default connection on a Mac. The two commands in each block belong together. Pick one block. The plugin needs the Mac app and cannot run on the Windows or Ubuntu builds.

**Codex**

```sh
codex plugin marketplace add tianyurx/agent-canvas
codex plugin add agent-canvas@agent-canvas
```

**Claude Code**

```text
/plugin marketplace add tianyurx/agent-canvas
/plugin install agent-canvas@agent-canvas
```

Open a new chat. Try “Run research-brief with Agent Canvas. Here are my question and notes.” Keep the chat open to see each step in your browser. The client uses your own model and quota. Optional Codex hooks in Settings → Hooks let the page show tool counts and available token usage. Review their commands before trusting them. You can run without hooks. The page shows work summaries. Template results have not been individually verified.

If the tools are missing, check the app version and plugin installation, then open a new chat. Running an older app or the read-only demo will not execute this workflow. A development build in your Applications folder may take precedence. Keep its separate workflow library in mind.

**中文** 在 Apple 芯片 Mac 上[下载并核对正式版](INSTALL.zh-CN.md)。同意安装后，按客户端选用上面一组命令。新开聊天，输入「用 Agent Canvas 跑 research-brief」，附上研究问题和材料。运行使用当前聊天的模型和额度。聊天保持连接时可在本机网页查看每个角色的进度、工作摘要和结果。可选的 Codex「设置 → Hooks」可启用工具次数及可用的用量记录。模板效果未逐一验证。工具缺失时请先检查版本和插件，再新开聊天。

## Fallback: add the MCP entry by hand

The plugin above is the default on a Mac, for Claude Code and Codex. Use this section only when the plugin cannot be installed or enabled, or on Windows and Ubuntu, which have no plugin. Skip it if you installed the plugin. Use one connection per client.

**中文** 备用方式：仅在无法使用插件时，或在没有插件的 Windows 和 Ubuntu 上，才复制「工作流 → 连接聊天」里的手动命令。已经装了插件的，不要再运行。两种方式只用一种。

Open **Workflows → Connect a chat** and copy the command for your client. The path points at the Canvas app you have open.

```text
codex mcp add agent-canvas -- '<Canvas app binary>' mcp
claude mcp add --scope user agent-canvas -- '<Canvas app binary>' mcp
```

Start a new chat, then describe the result you want, the material you will provide and the checks that matter. Example:

> Use Agent Canvas to build me a research workflow: read the papers I provide, challenge the evidence, then write a one page brief with open questions. Show me the plan first.

## From idea to result

1. The chat previews roles, order and missing details, then saves version 1.
2. The chat can request a run with your material. Nothing starts yet.
3. Canvas opens the request. Review the material, then choose **Run, keep results here** or **Run and return results to the chat**.
4. Check models and accounts in Next up, then assign the work. With material attached, each handoff waits for your review.
5. Read the results under **Runs & results**, or ask the chat for them if you chose to return them.

Edit roles, connections and acceptance checks in Canvas, or ask the chat for a change. Both write to the same workflow. Each save is a new version. If both sides change the same version, the second save stops and neither change is lost.

**Save as template** keeps the roles without material or results. **Lock and schedule** uses a completed run. It fixes the version, models and material, and sends the same material again each round until you replace it. Canvas must be open for a scheduled run.

## Run in the chat and watch it in the browser

Say a template code or a workflow name, for example “Run research-brief with Agent Canvas”. The chat calls `canvas_workflow_run_here` and the local MCP process opens a page on `127.0.0.1`.

- The page is the same front end and the same library as the Mac app. It shows every role, its state, the reasoning summaries the chat sent and each result. Past runs, versions and results stay saved.
- The chat does each role with its own model and limits, and reports each step with `canvas_workflow_report`. Canvas does not start a model. Reasoning summaries are written by the chat and are not its full internal reasoning.
- Canvas enforces the order, accepts each result once, refuses reports from other chats and refuses late reports after **Stop**. Up to 12 roles.
- **Run in a chat** on the page or in the Mac app prepares a run and gives you one sentence to paste into Codex or Claude Code.
- Codex can give roles to its subagents if you ask. In the ChatGPT desktop app it can also open a new chat for a run. Canvas sees what they report and, with hooks trusted, what the program records.
- The page works while a chat that uses Agent Canvas is open. Schedules, accounts and runs with other models need the Mac app.

The page listens on this computer only. Each command needs a key stored in your library folder, the exact local address and the same origin. It cannot start programs, change files or use accounts. Your local chats and their thinking appear on the page only after you turn that on there.

## Template library

**Workflows → Template library** lists templates with short codes. The same codes work in Codex and Claude Code. An unknown code returns the closest ones instead of a guess. Your edited copy keeps the code.

Ten templates come unchanged from [paperclipai/companies](https://github.com/paperclipai/companies) `514503b`, each with its MIT licence. Their run order, acceptance checks and material field are our reading and are marked as inferred. Packages that are larger than 12 roles or not under MIT are not bundled. Import those with **Import a template or steps**. Template results vary by model and have not been verified individually. See [the complete licenses](WORKFLOW-LICENSES.txt). Rebuild the list with `scripts/workflow-templates.mjs`.

**Popular workflows in chat** uses the [n8n public workflow catalog](https://n8n.io/workflows/). Each MCP lookup makes a fresh request. It samples up to two high-view agent templates per topic across six topics, or up to six for an explicit public search. Only published graphs with 3–14 connected main steps are eligible. The result favors recent views, then total views and distinct topics. These figures describe attention within the sample. The source defines its own refresh interval. A repeat can return the same workflows.

Use `canvas_template_online` with `{"kind":"trending"}`. Read `found.workflows` for main edges, output ports, a Mermaid chart, view counts and a source link. `found.at` records lookup time in Unix milliseconds. Connections to models or tools are omitted. No external code, credentials, node configurations or schedules are imported. Offline and incomplete results are reported. Older callers using `systems` or `roles` now get workflows. Consumers must migrate from `found.projects`. Workflow search requires 0.43.1 or newer.

The separate manual browser **Live from GitHub** reads GitHub when you open it and lists role collections, popular systems and projects created in the last 90 days, or searches by words or address. Each entry shows stars, licence and last update.

- Projects with role files (`agents/*.md` and similar) or Agent Companies packages can be imported. Choose up to 12 roles in working order. The text is read at one exact commit and saved with its address and licence. Nothing from the project is installed or run.
- The files rarely state an order, so the order is marked as inferred. A model named in a file is listed but never selected for you.
- Frameworks without role files get a sentence to paste into a chat, which reads the project and drafts the workflow. Projects without a licence are never copied.
- Stars show attention, not quality. The list is GitHub's own and can contain promoted projects. None of them has been run here.
- GitHub allows 10 searches a minute and 60 other reads an hour without an account. At the limit the last list stays with its time. Only search words, project names and file paths are sent, with no account.

## Recommendations

Ask “Which three workflows would suit my work?”. The client uses the background you choose to share in this conversation. If needed, it asks what you do repeatedly. It checks the built-in catalog and gives you a reason, the required inputs and a launch prompt for each choice. Choosing a suggestion and running it are separate actions.

## Keep clients apart

Add a client under **Workflows → Library** in the Mac app, or ask a chat to add one. Each client has its own folder on this computer with its own workflows, material, runs, results and page key.

- Say the client first, for example “For client Acme, run shop-daily with Agent Canvas”. The chat is then tied to that client. For another client, start a new chat.
- Each client page has its own local address and key. It shows one client and never your local chats.
- To reuse a method, export the workflow and open the file in the other client's library. Material and results are not in the file.
- Client workflows run in a chat. Mac app runs, schedules, executor choices and comparison notes use records shared by the whole app, so they are not offered there yet.
- This keeps clients from mixing by accident. Files are not encrypted, and any program running as you can read them. What a chat remembers or reads outside Canvas is not under its control.
- Clients cannot be renamed or removed in the app yet.

## Agent settings

Each role can name a client, model, reasoning effort, tools, skills and memory. Edit them under the role or ask the chat. They travel with the workflow. Every run in a chat shows which ones the chat says it applied, and marks the rest as not applied. In the Mac app a role with a client and a model uses exactly those, and the run page lists the settings it does not apply.

## See and undo a chat edit

When a chat changes a workflow, the graph marks added, changed and removed roles and links, and lists every field before and after. **Undo this change** saves the earlier version as a new revision. Earlier versions can be shown the same way under **Versions**.

### What the program records

The plugin includes [hooks](../integrations/chat-plugin/plugins/agent-canvas/hooks) for Codex and Claude Code. Codex skips them until you review and trust them, in the app under **Settings → Hooks** or with `/hooks`, and again after each plugin update. Without them everything else still works.

| | Codex | Claude Code |
| --- | --- | --- |
| Tool names and counts per role | Yes | Yes, with failures |
| Model and tokens per request | Yes | Not given to hooks |
| Interrupted, or ended its turn early | Yes | Yes |
| Stop the chat from Canvas | No. Canvas refuses further reports. Stop the chat itself | Same |
| Continue | Ask in the same chat | Same |

- Recording starts after the chat's first report, which proves with its receipt that the run is its own. Work before that, and by helpers that never report, is not assigned to a role.
- The hook receives the whole event from the program. It stores time, tool name, model and counts beside the run, never commands, files, messages or results. Other chats are ignored.
- When a role ends, recorded tokens and model replace what the chat claimed and appear under **Compare**. Subscription use is not turned into money, and Canvas never switches a model or account.

A hook log covers only the reporting window. Calls before it starts and after the final report are excluded. Some model usage occurs between roles and cannot be assigned to a specific role. For a full turn, use the host’s usage record. Missing counts do not mean zero.

Runs dispatched by the Mac app already read the official `codex exec --json` and Claude Code `stream-json` output.

## Move a workflow

**Export** writes one `.workflow.json` file. **Open a file** adds it as a separate copy.

| Travels with the file | Chosen again in the new place |
| --- | --- |
| Roles, duties, reporting lines, order, inputs, acceptance checks, skill needs, calculation rules | Accounts, models, material, files, permissions, recipients, schedule |

Under **Executors**, change one role, several or the whole team. Roles, order and checks stay the same. Earlier runs keep the executor they used. A choice that is not available here is marked and never replaced. Accounts, models and costs are checked again before each run. Required skills are listed, not installed or verified.

## Import a template or steps

**Import a template or steps** reads an Agent Companies package (`COMPANY.md` and `agents/<name>/AGENTS.md`) from a folder or zip, or steps you paste. You see every role, reporting line, open question and unread file before saving.

- Reporting lines never become a run order. Confirm the order yourself.
- Pasted steps run in the order written until you change it. Links are not opened.
- Links to other files, unsafe paths, repeated keys, YAML aliases and oversized files are refused with the file and line.

To start from agents on the canvas, select them and choose **Save as workflow**. Type each duty. Chats, names, sessions and accounts are not saved.

### Turn a tutorial into a repeatable review

Paste your own notes from a tutorial you have permission to reuse. Split the method into roles, confirm which steps depend on others, and save a copy. For example, in a historical session review, one role summarizes dated observations, a second checks the opening window, a third flags missing evidence, and a final reviewer reconciles the notes. Use fictional data and keep observations separate from guesses. The workflow neither connects to a broker nor submits orders. Export the structure and use fresh inputs for the next review.

**从教程复现流程** 可粘贴自己整理、获准使用的笔记。例如把日内复盘拆成盘前记录、开盘观察、证据核对和复盘汇总，先核对步骤依赖，再保存副本。只用虚构数据演示，标明哪些信息缺失。复用时替换输入。这个练习不接券商、不下单。

## Daily shop report

**Connect a chat → Add the daily report** adds a four role example. Paste the tables as CSV:

```text
date,shop,sku,orders,sales,ads,currency
2026-12-15,Shop A,A17,10,500,132,USD
```

```text
date,shop,sku,cost,currency
2026-12-15,Shop A,A17,280,USD
```

Canvas calculates ads per order (13.20) and contribution (500 − 132 − 280 = 88) in whole cents before anything runs. Roles explain the figures and cannot change them. Results show which figures each reply quotes.

A missing cost, another date, another currency or a repeated row leaves the contribution unknown. One run covers one shop, and a cost table with another shop's rows is refused. [Rules](../src/dailyReport.ts).

A [narrow interface](../src/serviceCalls.ts) can ask an outside service for one cost. It sends shop, date and SKU only, needs a grant for that shop and uses one key per question, so a lost reply is looked up before anything is sent again. Only a simulated service uses it. No real service is connected and the app has no setting for one.

## Compare ways of running

**Compare** groups runs of the same method by executor and shows accepted results, attempts, known cost, model time and your own minutes. Cost per accepted result includes rework and failures.

- Canvas explains a ranking only when each way has three judged results on the same material and no unknown cost. Otherwise it shows the facts.
- Add results from Claude, Codex or manual work by hand to compare them.
- **Export comparison** writes seller code, date, plan, outcome, time and cost. Material, replies and accounts are left out.
- Subscription quota is not converted to dollars. Canvas never switches an account or model.

## Limits

- A run dispatched by the desktop app supports up to 4 roles, and a run in a chat up to 12. Larger teams can be stored, viewed and edited. Canvas never drops roles to make one fit.
- Roles dispatched by the Mac app return text. They cannot browse, search for papers, send messages or change files. In a chat, a role can do only what that chat is allowed to do.
- A chat can save a workflow, run it in itself, or request a run in the desktop app. It cannot start a Mac app run, choose an account, approve a cost or set a schedule.
- Workflows and runs are stored unencrypted in the Canvas data folder on this computer. Any program running as you can read them.
- If Canvas closes during a run, the run is marked interrupted and is not retried.

ChatGPT and Claude on the web cannot reach this local server. Remote access needs separate sign-in and a relay, which are not built.

## Tools

| Tool | Effect |
| --- | --- |
| `canvas_client_use` | Tie this chat to one client's library |
| `canvas_workflow_list`, `canvas_workflow_get` | Read saved workflows |
| `canvas_workflow_preview` | Check a draft without saving |
| `canvas_workflow_save` | Save a new version. Requires the version it was based on |
| `canvas_workflow_run` | Request a run. A repeated request ID does not create a second one |
| `canvas_workflow_status` | Read progress, plus results you chose to share |
| `canvas_workflow_open` | Show a workflow in the Mac app or the browser |
| `canvas_workflow_run_here` | Start a run that this chat performs, by workflow ID or template code |
| `canvas_workflow_report` | Report a role's state, reasoning summary, result and applied settings |
| `canvas_template_search`, `canvas_template_use` | Find a template by code or words, or add it to the library |
| `canvas_template_online` | Find current agent workflows and chart their main steps from the n8n catalog |

[Server](../src-tauri/src/workflow_mcp.rs) · [Storage](../src-tauri/src/workflow_store.rs) · [Editor](../src/WorkflowStudio.tsx) · [End-to-end test](../tests/workflows.spec.ts) · [Component decisions](REUSE.md#workflows)
