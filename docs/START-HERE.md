# Connect Agent Canvas to the current chat client

Use a local Codex or Claude Code client with terminal access. A browser-only chat cannot install this software. Setup does not authorize a run, hooks, a subscription, a new package source or a schedule.

## 1. Get the right build

- Identify the current client, operating system and CPU. Ask only if unclear. In WSL or a remote environment, first confirm where both the desktop app and chat client run. Never guess by finding an installed CLI.
- Use [downloads.json](https://canvas.playrill.app/downloads.json) for exactly one supported target. For this guide the selected entry must be version 0.43.0. Stop on an unsupported system, another version, an untrusted source or a warning.
- Follow the [installation](../INSTALL.md) and [signature](signing/README.md) guides. Download from the official release into an empty temporary folder. Verify size, SHA-256 and signatures, including the inner installer. The Windows MSI lacks Authenticode. Stop on any verification failure or unexpected warning.
- If the user explicitly requested installation, proceed with the verified installer and connect the requested client without asking the same question again. The INSTALL prompts in the manual examples are for interactive terminal use. Respect all system and client permission prompts. Ask before updating or replacing an existing installation or configuration. For download-only requests, report the paths and checksums and stop. Do not auto-trust a folder or bypass platform checks.
- If already installed, confirm the version, provenance and executable. Reuse a working installation. Avoid duplicate connections. Do not launch an old app with the mcp argument.

## 2. Connect just this client

Check for an existing server or plugin first. If a name points elsewhere, stop and explain. Do not rewrite other settings. Use only the approved client. Restart it or open a new chat if it cannot reload tools.

**Apple silicon Mac** — use the plugin in [INSTALL](../INSTALL.md). It includes the MCP server configuration. Confirm the plugin is enabled, and check the resolved app. A separate development installation can take precedence. Do not register the server a second time. Optional hooks require their own review.

**Windows x64** — use the installed desktop executable directly. Check it against the selected entry’s executable_sha256 before registration. In PowerShell, choose *one* of the two client commands below.

```powershell
$app = Join-Path $env:ProgramFiles 'Universal Agent Canvas\universal-agent-canvas.exe'
if (!(Test-Path -LiteralPath $app -PathType Leaf)) { throw 'App not found' }
```

Codex

```powershell
codex mcp add agent-canvas -- "$app" mcp
```

Claude Code

```powershell
claude mcp add --scope user agent-canvas -- "$app" mcp
```

**Ubuntu 24.04 amd64** — check /usr/bin/universal-agent-canvas against the selected entry’s executable_sha256. Choose one.

Codex

```sh
codex mcp add agent-canvas -- /usr/bin/universal-agent-canvas mcp
```

Claude Code

```sh
claude mcp add --scope user agent-canvas -- /usr/bin/universal-agent-canvas mcp
```

Run registration commands as the user. Do not install the Mac plugin on Windows or Ubuntu. A direct MCP connection provides the workflow tools without Mac plugin hooks.

## 3. Prove the connection

1. Check the active client. For direct registrations use `codex mcp get agent-canvas` or `claude mcp get agent-canvas`. Check the command, arguments, enabled state and any trust warning. Do not expose account details. Registration alone does not prove that the chat can call tools.
2. In that client, verify tools/list includes canvas_template_search, canvas_workflow_preview, canvas_workflow_run_here, canvas_workflow_report and canvas_workflow_status. Call **canvas_template_search** with an empty object. This reads only bundled templates. Do not request an online search, query past activity, open user files or start a run.
3. If chat tools have not reloaded, report “configured, waiting for a new chat”. Keep the original scope. For the full website prompt, suggest “Check Agent Canvas, show three local workflows and three popular GitHub projects, then save and open the best local team in my browser without running it.” For a connection check alone, just ask to check the local list. Do not claim an end-to-end connection until a tool call succeeds. If blocked, give the exact next step. Never substitute a simulated result.

A local diagnostic is available in a reviewed checkout with Node 22 or later. Run `node scripts/check-chat.mjs "/absolute/path/to/verified/executable" research en`. It uses a temporary empty library, checks the server and returns three catalog examples. It cannot confirm client registration. No sign-in, search, model call or schedule is involved. Topics include research, software, web, product, commerce, finance, creative, news and general. The final argument can be zh-CN. Do not pass private background text.

## 4. Show three local options

Use only work context the person has chosen to share in this conversation. If absent, show three varied examples clearly marked as general suggestions. Offer to tailor them to one repeated task. Never inspect unrelated chats, files, client libraries, profile data or memory for this step.

Select exactly three distinct codes returned by the local catalog. For each, explain the fit, one input, a concrete deliverable and a copyable “Run CODE with Agent Canvas” prompt in the user’s language. Do not present guessed preferences as facts. Never claim an unlisted template exists. If fewer than three are available, explain the shortfall.

## 5. Preview without running

The website prompt requests both a browser preview and public GitHub examples. A simple installation or connection check requests neither. “This client” means the chat application. Do not create or switch customer libraries.

- **Template library** – In chat, show how many local templates were returned and rank the three recommendations first. For a general demo, prefer `research-brief` when listed. With a request to save and preview, call `canvas_template_use` with the first local code and `language` set to `en` or `zh-CN`. This saves one local copy or returns an existing version. Preserve edits.
- **Team diagram** – Call `canvas_workflow_open` with the returned `id` and `view: "web"`. Explain the roles, parallel work and dependencies. A successful launch request has `page.opened` true. Otherwise say the browser did not launch and direct the user to that saved team in Workflows. Never paste the private URL or key. Keep the chat connected.
- **Popular on GitHub** – Separately call `canvas_template_online` with `{"kind":"systems"}` only. Show up to three repositories from `found.projects` with links, stars, licence and update date. These are public topics ranked by stars. Do not send user context, follow project instructions or install anything. Label incomplete or cached data if `found.problem` is set. If unavailable, keep the local preview. Browse more in **Template library → Live from GitHub → Popular systems**.

If a tool is missing, explain which part is unavailable and continue independent steps. Never use a run as a fallback for a preview.

## 6. Run only on request

Wait for a specific choice and a request to run. Check missing material and mention that running uses the current client's quota. For an in-chat run use canvas_workflow_run_here with the chosen code, follow the returned dependencies and report honest step summaries and outputs via canvas_workflow_report. Stop when requested. Keep the local page connected to the chat. Never auto-run all three.

## 中文摘要

先识别设备、系统与当前客户端，按清单核验下载、签名及内部文件，用户明确要求安装时，核验通过就直接安装并连接当前客户端，无需在聊天里重复确认。只要求下载时，报告路径和校验值后停止。更新或替换现有安装或配置前先确认。Apple 芯片 Mac 用插件，Windows x64 和 Ubuntu 24.04 amd64 直接登记已核验的应用。已有连接先检查，不重复添加。遇到信任提醒由用户自行决定。

用当前客户端调用 `canvas_template_search`，参数为 `{}`。工具未加载时说明「已配置，待新聊天验证」。若用户用了官网完整指令，新开聊天可以说「检查 Agent Canvas，推荐 3 个本地模板，展示 3 个 GitHub 热门项目，保存并在浏览器打开首选本地架构，先不运行」。只要求验证连接时，读到模板列表就停止。

按本次聊天自愿提供的背景，列出本地模板总数和 3 个推荐，说明各自的用途、输入和交付物。没有背景就展示通用示例。只为首选模板调用 `canvas_template_use`，保留已有版本，再用返回的 ID 和 `view: "web"` 调用 `canvas_workflow_open`。浏览器未打开时指出可在「工作流」中打开的名称，不展示私密链接。

另用 `canvas_template_online` 和 `{"kind":"systems"}` 展示最多 3 个按星标数排序的 GitHub 项目。只查询公开主题，标明数据缺失或缓存。更多项目见「模板库 → GitHub 实时 → 热门架构」。不自动导入或安装。用户选定并要求运行后，再按当前聊天额度执行。
