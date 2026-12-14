# Coding agents and harnesses

[Overview](../README.md) · [简体中文](HARNESSES.zh-CN.md) · [User guide](USER_GUIDE.md) · [Profile definitions](../src/harnesses.json)

**Early Access** includes **35 launch profiles**. A harness is the client or adapter that runs an agent. Some agents have several ways to connect. Codex, for example, has a direct CLI profile and a separate ACP adapter. Install and sign in to the clients you want to use.

## Choose the right connection

Windows x64 and Ubuntu 24.04 amd64 are on 0.41.0 EA1. Mac features in 0.41.0 are a source preview. The signed and notarized Apple Silicon download remains at 0.17.0 EA2. In 0.41.0, review eligible one-time permission requests from ACP clients in Canvas. Check the tool and scope before granting access.

| What you want to do | Where to start |
| --- | --- |
| Review a conversation | Enable **Filter → Standalone sessions**. The six local history sources are Claude Code, Codex, Google Antigravity, Meta Muse Code, GitHub Copilot CLI and VS Code Chat. |
| Ask a different agent to review a result | Select **Forward**, inspect the text and approve one send to a managed agent. The original editor keeps its chat. |
| Start a new agent | Open **Settings → New agent → Harness inventory**. Search by name or command. **Installed only** filters by detected commands. Check your account and permissions separately. |
| Continue a Claude Code task in Codex | On a Mac with local Conductor, [check the receiving tools and review the import](USER_GUIDE.md#claude-code-to-codex). This route can share an entire transcript. |

Conductor supplies workspace and session context on macOS. VS Code Chat provides local history. WorkBuddy desktop can be detected on Mac. These roles are separate from the 35 launch profiles.

## Direct connections

| Harness | Connection | What a managed turn uses |
| --- | --- | --- |
| Codex | CLI | An ephemeral run with a read-only sandbox. |
| Claude Code | CLI | 0.41.0 requests only `AskUserQuestion` for replies in Canvas. MCP is disabled. In 0.17.0 built-in tools are disabled. Client hooks may run. |
| Pi | CLI | Print mode with tools and extensions disabled. |
| Ollama | Local API | An installed chat model served by your local Ollama instance. |

## The 31 ACP profiles

Agent Client Protocol (ACP) gives Canvas a common way to start different clients. Select an installed profile and choose **Check protocol** to test initialization. The check starts the client without sending a model prompt. A successful handshake leaves authentication, tool access and actual task completion to verify.

The table records prior macOS checks with specific client builds. The 20 entries marked **Listed** are present in the catalog and have no successful local initialization result recorded here. Client versions, adapters and operating systems can change the outcome.

| Agent or adapter | Executable | macOS initialization |
| --- | --- | --- |
| Google Antigravity | `agy` | Passed |
| Meta Muse Code | `muse` | Passed |
| OpenCode | `opencode` | Passed |
| Google Gemini CLI | `gemini` | Passed |
| GitHub Copilot CLI | `copilot` | Passed |
| Qwen Code | `qwen` | Passed |
| Kimi Code | `kimi` | Passed |
| Hermes Agent | `hermes` | Passed |
| OpenClaw | `openclaw` | Passed |
| Tencent CodeBuddy CLI | `codebuddy` | Passed |
| Amp · community adapter | `amp-acp` | Listed |
| Augment Code | `auggie` | Listed |
| Claude Agent ACP | `claude-agent-acp` | Listed |
| Cline CLI | `cline` | Listed |
| Codex ACP | `codex-acp` | Listed |
| Cursor CLI | `cursor-agent` | Listed |
| Devin CLI | `devin` | Listed |
| Factory Droid | `droid` | Listed |
| GitLab Duo CLI | `duo` | Listed |
| GLM · community adapter | `glm-acp-agent` | Listed |
| Goose | `goose` | Listed |
| Grok Build | `grok` | Listed |
| JetBrains Junie | `junie` | Listed |
| Kilo Code | `kilo` | Listed |
| Kiro CLI | `kiro-cli` | Listed |
| MiniMax Code | `code-acp` | Listed |
| Mistral Vibe | `vibe-acp` | Listed |
| Pi ACP · community adapter | `pi-acp` | Listed |
| Qoder CLI | `qoder` | Listed |
| TRAE Code | `traecli` | Listed |
| Tencent CodeBuddy Code | `codebuddy-acp-server` | Rejected on 2.191.0 |

**10 profiles passed initialization in earlier Mac checks.** OpenClaw required a reachable Gateway. With Tencent CodeBuddy 2.191.0, choose **Tencent CodeBuddy CLI**. The separate `codebuddy-acp-server` entry rejected initialization on that version.

A managed turn starts in a separate working directory. Check the client’s account, permissions and network settings before sharing code. Review third-party adapters before installing them. The [desktop checks](https://github.com/tianyurx/agent-canvas/actions/runs/49260157341) exercised six synthetic history sources on three platforms. They did not run model tasks with every harness.

[Launch implementation](../src-tauri/src/runtime.rs) · [ACP implementation](../src-tauri/src/managed_acp.rs) · [Inventory UI tests](../tests/profiles.spec.ts) · [Privacy](PRIVACY.md)
