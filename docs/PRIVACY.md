# Before first launch · 首次启动前

- The desktop app can read local session history, project paths, agent settings, scheduled tasks and extension declarations. Titles, messages and file references can appear on screen. Local preferences, recent model samples and optional receipts can remain on disk under your OS account. Use a separate OS profile for shared devices.
- Automatic setup checks start enabled in 0.41.0. They can run installed Codex and Claude Code status commands and query Ollama on loopback while the window is visible. Those clients may contact their providers. Choose **Turn off** in the setup message to stop these checks. Closing the message alone leaves them enabled. This setting is separate from session discovery. Check it again after upgrading from 0.16.0.
- Standard builds have no Canvas cloud service configured. Imports can copy a transcript. Sending a task can share a prompt, context or files through the selected client, using its own tools, account, network, billing and retention policies. Review the destination, branch, access and contents first. Check uncertain results before retrying.
- Share only synthetic data in feedback. Discord, GitHub, email and external tools are separate services. Never publish tokens, identifying screenshots or unredacted logs.

## 简体中文

- 桌面版可以读取本机会话、项目路径、Agent 配置、排期和扩展声明，窗口可能显示标题、消息和文件引用。偏好、近期模型样本及可选回执可保存在系统账号下。共用设备建议使用独立系统账号。
- 0.41.0 默认开启自动设置检查。窗口可见时，程序可能定期调用已安装的 Codex 和 Claude Code 状态命令及本机 Ollama。客户端可能联系服务商。在首次提示中选择 **Turn off** 可关闭这类检查，直接关闭提示会保留检查。本地会话发现另行控制。从 0.16.0 升级后请再次确认。
- 标准版未配置 Canvas 云服务。导入可能复制完整对话，派发任务可能通过目标客户端共享提示、上下文或文件。工具权限、计费与留存由该客户端和服务商决定。操作前请核对目标、分支、权限和内容。结果不明确时先检查再重试。
- 反馈请用模拟数据。Discord、GitHub、电子邮件和外部工具各自独立。请勿公开令牌、个人截图或原始日志。

## Optional actions in 0.40

Reading local files, opening an external preview, authorizing a provider, sending a task, publishing a notification and merging a pull request are separate choices. Check the destination and the proposed changes. A linked site or a service you configure can receive information as part of that action. Local recovery applies to retained versions. Closing a window can leave approved background work running on macOS if you enabled that option. Quit the app to stop local scheduling.

读取本地文件、打开外部预览、授权服务商、派发任务、推送通知和合并请求各有自己的操作入口。请先核对目标、共享内容及预期变更。外部网站或已配置的服务可能在操作时收到信息。恢复范围限已保留的版本。macOS 启用后台运行后，关窗仍可执行已授权的任务。彻底退出会停止本机排期。


## Account checks and local recovery in 0.41

- A normal launch keeps an empty `.desktop.lock` file in the local app data folder. Its timestamp can reflect a second launch. When you upgrade, fully quit older versions first.
- For a named account, automatic selection can store a local comparison value and a random salt to recheck your approval after a restart. Keep backups private. Recheck **Allow in Auto** on each named profile after upgrading. Turn it off or forget the profile to remove the comparison. The shared salt stays on disk.
- Clearing local receipt history cannot recall messages already sent. A delayed reply can still appear in the open window. Resuming receipt storage affects future work only. Check the original provider before repeating a request. Stopping local work cannot confirm that remote processing or charges ended.

## 0.41 的账号核对与本地恢复

- 正常启动会在本机应用数据目录保留空的 `.desktop.lock` 文件。修改时间可能反映重复启动。升级前请先彻底退出旧版。
- 具名账号的自动选择可在本机保存核对值与随机盐，用于重启后核对授权。请妥善保管备份，升级后逐个核对 **Allow in Auto**。关闭该选项或移除账号配置可删除核对值，共用的随机盐会保留。
- 清空本地回执无法撤回已发送的消息。延迟回复仍可能显示在当前窗口。重新开启保存只影响之后的任务。再次发送前请先到原工具核实。本地停止无法证明远端执行或计费已终止。

## Agent reports · 0.42.1 source preview

The selected node can show longer replies and links from local records. Chat can read up to three additional pages of tool-only history to find a reply. Markdown images appear as links and do not load automatically. Copy places the original reply on the system clipboard. Review it for private text and file paths before pasting. Forwarding keeps its existing excerpt limits.

## Agent 汇报 · 0.42.1 源码预览

选中节点后可以查看更多本地回复正文和关联链接。遇到整页工具记录时，Chat 最多会向前再查 3 页。Markdown 图片以链接显示，不会自动加载。复制会把回复原文放入系统剪贴板，粘贴前请检查敏感内容和文件路径。转交仍沿用原来的摘录限制。
