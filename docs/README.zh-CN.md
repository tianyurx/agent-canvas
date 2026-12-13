[English](../README.md) · [三步导览](https://canvas.playrill.app/zh.html#handoff) · [Discord](https://discord.gg/HWZ74q8RAe) · [反馈邮箱](mailto:jamestianyuzhou@gmail.com)

# Universal Agent Canvas

**换个 Agent，接着上次的工作。**

Agent Canvas 是一款本地桌面应用，适合用 Conductor、Claude Code、Codex 和其他编程工具并行开发的人。即使中途换了工具，你仍能在一张画布上跟进同一项任务的分支、会话和共享文件。

- **找到工作停在哪里。** 沿等待关系查看原始消息。点开共享网站或图片，看哪些会话与它有关、关联依据是什么。
- **交接前发现工具缺口。** 在 Mac 的本地 Conductor 中将 Claude Code 的任务交给 Codex 时，先检查缺少的 MCP 服务或有差异的技能，再决定只发简报还是导入完整会话。
- **发出后追踪结果。** 从原任务查看接手方的回复。投递结果不明时，先核对记录再决定是否重试，最后按任务要求验收。


![演示任务经过三个分支，评审会话正在等待导出工作](branch-task.png)

*截图使用 macOS 本机 Conductor 的演示数据。* 沿着等待箭头，从 **Review release checklist** 找到 **Design release exports**。复制简报前先[检查工具差异](handoff-tools.png)。如需导入完整对话，请分别[核对接收账号与下一条消息](codex-continue.png)。

## Early Access 抢先体验

[**macOS · Apple Silicon DMG**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-macOS-arm64.dmg) · [**Windows x64 · ZIP 内含 MSI**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-Windows-x64.zip) · [**Ubuntu 24.04 amd64 · ZIP 内含 DEB**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-Ubuntu-24.04-amd64.zip) · [终端安装](INSTALL.zh-CN.md) · [校验值](../SHA256SUMS.txt)

Mac 版已完成 **Developer ID 签名和 Apple 公证**，Windows 和 Ubuntu 安装包**未签名**。可直接下载，无需登录、申请或加入社区。请核对下载文件的校验值。Mac 打开 DMG 后将应用拖到“应用程序”，Windows 和 Ubuntu 解压 ZIP 后再核对安装文件。保留附带声明并留意系统警告。[发布详情](https://github.com/tianyurx/agent-canvas/releases/tag/v0.17.0-ea.2) · [Agent 指南](../llms.txt) · [下载清单](../downloads.json)

Windows 和 Ubuntu 支持独立会话及托管 Agent 界面。Conductor 操作和限定范围的 Agent 文件编辑需要 macOS。

**首次打开桌面程序前**，请阅读[本机发现与隐私说明](PRIVACY.md)。自动设置检查默认开启，已安装的客户端可能连接服务商。本版未开放 Canvas 云端登录与同步。

## 从源码运行

准备 Node.js 24、当前稳定版 Rust、[对应系统的 Tauri 2 依赖](https://v2.tauri.app/start/prerequisites/)及 Tauri 2 CLI。在仓库根目录执行以下命令。

```sh
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

运行 `npm run dev` 可在浏览器中查看演示数据。运行 `npm run desktop` 会启动可访问本地文件的桌面程序。涉及敏感项目时，建议使用独立测试账号。参见[构建与验收](BUILD.md)。

## 开源致谢

[React Flow](https://github.com/xyflow/xyflow) 用于绘制画布。[Vercel Skills](https://github.com/vercel-labs/skills) 提供技能目录映射。[Croner](https://github.com/Hexagon/croner) 和 [rrule](https://github.com/jkbrzt/rrule) 计算重复排期。[BlockRun router-core](https://github.com/BlockRunAI/router-core) 负责任务分类，[Switchboard](../vendor/switchboard/README.md) 提供路由规则，[Models.dev](MODELS_DEV_LICENSE.txt) 提供参考价格。

[Armadra](https://github.com/AMA-Link/Armadra)、[Synapse](https://github.com/VishiATChoudhary/synapse) 和 [Showagent](https://github.com/aytzey/showagent) 分别启发了画布、会话关联与交接设计。中断恢复及独立设备表现仍在验证。

项目原创部分按 [Apache-2.0](../LICENSE) 发布，外部依赖及改编材料保留原许可。[署名](../NOTICE) · [参与贡献](../CONTRIBUTING.md) · [安全报告](../SECURITY.md)
