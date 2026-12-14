# 编程 Agent 与 Harness 接入清单

[中文首页](README.zh-CN.md) · [English](HARNESSES.md) · [使用指南](USER_GUIDE.zh-CN.md) · [配置原文](../src/harnesses.json)

**抢先体验版** 收录 **35 个启动配置**。Harness 是运行 Agent 的客户端或适配器。同一个 Agent 可以有多种接入方式，例如 Codex 既能通过命令行直连，也有单独的 ACP 适配器。使用前请自行安装所需客户端，并按客户端要求登录。

Windows x64 和 Ubuntu 24.04 amd64 已发布 0.41.0 EA1。Mac 上的 0.41.0 功能仅供源码预览，Apple 芯片 Mac 仍提供已签名并公证的 0.17.0 EA2。0.41.0 可在 Canvas 中审核兼容 ACP 客户端发来的一次性权限请求。批准前请检查工具和操作范围。

## 按任务选择接入方式

| 想做什么 | 从哪里开始 |
| --- | --- |
| 查阅已有对话 | 开启 **Filter → Standalone sessions**。6 类本地会话来源包括 Claude Code、Codex、Google Antigravity、Meta Muse Code、GitHub Copilot CLI 和 VS Code Chat。 |
| 请另一个 Agent 复核结果 | 选择 **Forward**，核对要分享的文字，确认后交给托管 Agent。原对话仍由原编辑器管理。 |
| 启动新 Agent | 打开 **Settings → New agent → Harness inventory**，按名称或命令搜索。**Installed only** 会按本机检测到的命令筛选。账号和权限需要单独确认。 |
| 把 Claude Code 的工作交给 Codex | 在使用本地 Conductor 的 Mac 上，[检查接收方工具并审阅导入内容](USER_GUIDE.zh-CN.md#从-claude-code-转到-codex)。这条路径可能分享整段对话。 |

Conductor 在 macOS 上提供工作区和会话上下文。VS Code Chat 提供本地历史，WorkBuddy 桌面端在 Mac 上仅做应用检测。这三种用途都不计入 35 个启动配置。

## 直接接入

| Harness | 连接方式 | 托管回合如何运行 |
| --- | --- | --- |
| Codex | 命令行 | 在只读沙盒中临时运行。 |
| Claude Code | 命令行 | 0.41.0 仅请求 `AskUserQuestion`，可以在 Canvas 中回答问题。MCP 已关闭。0.17.0 关闭内置工具。客户端钩子仍可能运行。 |
| Pi | 命令行 | 使用打印模式，关闭工具和扩展。 |
| Ollama | 本地 API | 调用本机 Ollama 服务中已安装的对话模型。 |

## 31 个 ACP 启动配置

Agent Client Protocol（ACP）让 Canvas 可以通过统一协议启动不同客户端。选中已安装的配置，点击 **Check protocol** 检查初始化。检查会启动客户端，不会发送模型提示。握手通过后，登录、工具权限和实际任务仍需分别验证。

下表记录此前在 macOS 上对特定客户端版本做过的检查。标为 **已收录** 的 20 项有启动配置，目前没有记录到本机初始化成功的结果。客户端版本、适配器和操作系统都会影响可用性。

| Agent 或适配器 | 可执行命令名 | macOS 初始化记录 |
| --- | --- | --- |
| Google Antigravity | `agy` | 通过 |
| Meta Muse Code | `muse` | 通过 |
| OpenCode | `opencode` | 通过 |
| Google Gemini CLI | `gemini` | 通过 |
| GitHub Copilot CLI | `copilot` | 通过 |
| Qwen Code | `qwen` | 通过 |
| Kimi Code | `kimi` | 通过 |
| Hermes Agent | `hermes` | 通过 |
| OpenClaw | `openclaw` | 通过 |
| Tencent CodeBuddy CLI | `codebuddy` | 通过 |
| Amp（社区适配器） | `amp-acp` | 已收录 |
| Augment Code | `auggie` | 已收录 |
| Claude Agent ACP | `claude-agent-acp` | 已收录 |
| Cline CLI | `cline` | 已收录 |
| Codex ACP | `codex-acp` | 已收录 |
| Cursor CLI | `cursor-agent` | 已收录 |
| Devin CLI | `devin` | 已收录 |
| Factory Droid | `droid` | 已收录 |
| GitLab Duo CLI | `duo` | 已收录 |
| GLM（社区适配器） | `glm-acp-agent` | 已收录 |
| Goose | `goose` | 已收录 |
| Grok Build | `grok` | 已收录 |
| JetBrains Junie | `junie` | 已收录 |
| Kilo Code | `kilo` | 已收录 |
| Kiro CLI | `kiro-cli` | 已收录 |
| MiniMax Code | `code-acp` | 已收录 |
| Mistral Vibe | `vibe-acp` | 已收录 |
| Pi ACP（社区适配器） | `pi-acp` | 已收录 |
| Qoder CLI | `qoder` | 已收录 |
| TRAE Code | `traecli` | 已收录 |
| Tencent CodeBuddy Code | `codebuddy-acp-server` | 2.191.0 拒绝初始化 |

**此前有 10 个配置在 Mac 上通过初始化检查。** OpenClaw 需要可连接的 Gateway。使用腾讯 CodeBuddy 2.191.0 时，请选 **Tencent CodeBuddy CLI**。该版本的另一个入口 `codebuddy-acp-server` 拒绝了初始化。

托管回合会从独立目录开始。分享代码前请核对客户端的账号、权限和网络设置，使用社区适配器前请先检查来源。[桌面端测试](https://github.com/tianyurx/agent-canvas/actions/runs/49260157341)在三个平台上验证了六组模拟会话的读取和交互，未逐一用所有 Harness 执行真实模型任务。

[启动实现](../src-tauri/src/runtime.rs) · [ACP 实现](../src-tauri/src/managed_acp.rs) · [接入界面测试](../tests/profiles.spec.ts) · [隐私说明](PRIVACY.md)
