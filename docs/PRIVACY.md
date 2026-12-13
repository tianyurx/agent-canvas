# Before first launch · 首次启动前

- The desktop app can read local session history, project paths, agent settings, scheduled tasks and extension declarations. Titles, messages and file references can appear on screen. Local preferences, recent model samples and optional receipts can remain on disk under your OS account. Use a separate OS profile for shared devices.
- Automatic setup checks start enabled in 0.17.0. They can run installed Codex and Claude Code status commands and query Ollama on loopback while the window is visible. Those clients may contact their providers. Choose **Turn off** in the setup message to stop these checks. Closing the message alone leaves them enabled. This setting is separate from session discovery. Check it again after upgrading from 0.16.0.
- Standard builds have no Canvas cloud service configured. Imports can copy a transcript. Sending a task can share a prompt, context or files through the selected client, using its own tools, account, network, billing and retention policies. Review the destination, branch, access and contents first. Check uncertain results before retrying.
- Share only synthetic data in feedback. Discord, GitHub, email and external tools are separate services. Never publish tokens, identifying screenshots or unredacted logs.

## 简体中文

- 桌面版可以读取本机会话、项目路径、Agent 配置、排期和扩展声明，窗口可能显示标题、消息和文件引用。偏好、近期模型样本及可选回执可保存在系统账号下。共用设备建议使用独立系统账号。
- 0.17.0 默认开启自动设置检查。窗口可见时，程序可能定期调用已安装的 Codex 和 Claude Code 状态命令及本机 Ollama。客户端可能联系服务商。在首次提示中选择 **Turn off** 可关闭这类检查，直接关闭提示会保留检查。本地会话发现另行控制。从 0.16.0 升级后请再次确认。
- 标准版未配置 Canvas 云服务。导入可能复制完整对话，派发任务可能通过目标客户端共享提示、上下文或文件。工具权限、计费与留存由该客户端和服务商决定。操作前请核对目标、分支、权限和内容。结果不明确时先检查再重试。
- 反馈请用模拟数据。Discord、GitHub、电子邮件和外部工具各自独立。请勿公开令牌、个人截图或原始日志。
