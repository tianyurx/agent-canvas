# Before first launch · 首次启动前

- In 0.42.11, **Auto-link outputs** can read a bounded portion of earlier local session history when you select a session. File references can appear in Artifacts. Check a link before opening it. Optional Mac Accessibility access lets Agent Canvas (listed as Universal Agent Canvas before 0.44.0) control other apps. You can use drafts without granting it.
- The desktop app can read local session history, project paths, agent settings, scheduled tasks and extension declarations. Titles, messages and file references can appear on screen. Local preferences, recent model samples and optional receipts can remain on disk under your OS account. Use a separate OS profile for shared devices.
- Automatic setup checks start enabled in 0.41.0. They can run installed Codex and Claude Code status commands and query Ollama on loopback while the window is visible. Those clients may contact their providers. Choose **Turn off** in the setup message to stop these checks. Closing the message alone leaves them enabled. This setting is separate from session discovery. Check it again after upgrading from 0.16.0.
- Standard builds have no Canvas cloud service configured. Imports can copy a transcript. Sending a task can share a prompt, context or files through the selected client, using its own tools, account, network, billing and retention policies. Review the destination, branch, access and contents first. Check uncertain results before retrying.
- Share only synthetic data in feedback. Discord, GitHub, email and external tools are separate services. Never publish tokens, identifying screenshots or unredacted logs.

## Team runs and tool access · 团队运行与工具权限

In 0.43.2, check **Tool mode** before sending. Eligible Codex and Claude Code chats start in **Agent** mode. Codex can edit files and run commands in its workspace sandbox. Claude Code can request permission to edit or run a command. Select **Read only** for inspection, or **Chat** where offered. A managed branch uses a separate Canvas folder.

A locked team can store the brief, prompts, model choices and any examples you select on this device. A scheduled run can send them to the selected providers, share reply excerpts between roles and incur charges. Confirm the destinations before enabling. Restarting Canvas requires a new approval. Pausing prevents future starts while current work continues. Exported plans and examples can contain private text. Review them before sharing.

0.43.2 中，发送前请核对「执行模式」。支持的 Codex 和 Claude Code 对话默认使用 Agent 模式。Codex 可在工作区沙箱内修改文件和执行命令。Claude Code 可申请修改文件或运行命令。仅需检查文件时请选择「只读」，也可在支持的客户端选择「聊天」。托管分支使用独立 Canvas 目录。

锁定团队会在本机保存任务说明、提示词、模型选择和你勾选的范例。定时运行可能把这些内容发给选定的模型服务商，并在角色间共享回复摘录，可能产生费用。启用前请核对接收方。重启后需重新授权，暂停定时不会终止已经开始的工作。分享导出方案和范例前，请检查是否包含隐私信息。

## Cloud sessions · 云端会话

Cloud sources start off. Connecting a source can contact its provider immediately and when you open the panel again. Codex uses the default CLI account. Claude Managed Agents uses the API key from the app environment. Disconnect a source to clear its live results from memory. Check the account before connecting or replying.

Canvas parses selected export files on your device. It saves directory information such as session IDs, titles, projects and parent links in local app storage. It does not save message bodies from the export. Use **Remove from this device** to remove a saved entry. This leaves the provider's copy in place. Opening an original link sends its address to the provider through your browser.

A confirmed reply can send your text through Claude Code or the Managed Agents API and may incur provider charges. If delivery is uncertain, check the original session before trying again. Importing an entry alone sends no reply.

云端来源默认关闭。启用时和再次打开面板时，应用可能联系对应服务商。Codex 使用默认命令行账号，Claude Managed Agents 使用应用环境中的 API 密钥。断开来源会清除内存中的实时结果。连接及回复前请核对账号。

应用在本机解析所选导出文件，在本机应用存储中保存会话编号、标题、项目与父子关系等目录信息，不保存导出文件中的消息正文。选择「从本机目录移除」可删除本机条目，服务商处的原记录保留。打开原链接会通过浏览器向服务商发送该地址。

确认回复后，文本可经 Claude Code 或 Managed Agents API 发出，可能产生服务商费用。如果结果不明，请先到原会话核实再决定是否重试。单独导入条目不会发送回复。

## Local workspace controls · 本机工作区设置

Workspace notes are plain text in this app profile's local storage. Clearing site or app data removes them, the model lists and the duplicate-delivery records. Notes do not enter Git or model prompts automatically. Sharing a checked section includes its text in the reviewed handoff, which can then appear in the receiving client's history. Loading a plan reads only the selected workspace's root plan.md. Sending shares the displayed text. Canvas keeps a per-recipient digest and delivery state for duplicate checks. Other applications may keep their own records.

Project rules apply at Canvas dispatch. They run in this app profile and do not change operating system permissions. A model running in another app or an already active request can continue independently. Account checks and local discovery are separate from submitting model prompts.

便签以明文保存在本机应用配置中。清除应用数据也会移除便签、许可列表和防重复记录。默认不写入 Git 或附加到模型请求。勾选并确认分享的内容会进入交接消息，接收端可能保存记录。载入计划只读取所选工作区根目录的 plan.md。发送时分享预览文字，Canvas 按接收方保留摘要和投递状态。

模型限制在 Canvas 发起请求时生效。它是本机偏好设置，不控制操作系统、其他应用或已在运行的请求。登录检查和本机发现功能仍然独立运行。

## Local intent agent

Submitting a message in Canvas chat or its dock can send that message and a fixed classification prompt to an installed Ollama model on loopback. This is enabled by default on desktop for the current chat. It is separate from periodic setup checks. Turn it off in the chat’s auto repair menu. No history, attachments, workspace details or job lists are added. A missing model, invalid response or timeout falls back to local commands. There is no online retry. Creating a task stores the approved task fields. The main agent receives a draft only when you choose **Start**.

桌面端默认使用本地解析。提交 Canvas chat 或底部输入框里的消息时，Canvas 可以把本条消息和固定的分类提示交给本机 Ollama，不附加聊天历史、文件、工作区信息或排期清单。可在聊天的自动修复菜单关闭本次对话的解析，该选项独立于定期设置检查。缺少模型、结果无效或超时时使用本地指令，不会改用在线模型重试。创建任务会保存确认后的任务字段。只有点击 **Start** 才会向主 Agent 发送草稿。

## 简体中文

- 在 0.42.11 中，启用 **Auto-link outputs** 后，选中会话可回查有限范围内的较早本地记录。文件引用可能显示在 Artifacts，打开前请核对链接。Mac 辅助功能权限允许 Agent Canvas（0.44.0 之前在列表里叫 Universal Agent Canvas）控制其他应用。你可以不授权，继续使用草稿。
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

## User messages in Chat

Canvas formats the loaded message locally. Attachment labels use recorded metadata and never read files. **Copy** copies the request with its Markdown. **Original** can include private attachment paths when you copy. Forwarding and handoffs still use their existing excerpts.

## Chat 中的用户消息

Canvas 在本机渲染已读取的消息。附件标签来自记录中的信息，不会读取文件。默认点 **Copy** 复制正文 Markdown。在 **Original** 里复制可能包含私人附件路径。转发和交接仍沿用原来的摘录范围。

## Agent reports · 0.42.1

The selected node can show longer replies and links from local records. Chat can read up to three additional pages of tool-only history to find a reply. Markdown images appear as links and do not load automatically. Copy places the original reply on the system clipboard. Review it for private text and file paths before pasting. Forwarding keeps its existing excerpt limits.

## Agent 汇报 · 0.42.1

选中节点后可以查看更多本地回复正文和关联链接。遇到整页工具记录时，Chat 最多会向前再查 3 页。Markdown 图片以链接显示，不会自动加载。复制会把回复原文放入系统剪贴板，粘贴前请检查敏感内容和文件路径。转交仍沿用原来的摘录限制。

## Chat summaries · 思考摘要

The desktop inspector can read supported display summaries from local session records. It renders them as plain text in Chat. Summary rows stay out of Activity, copied replies and automatically prepared handoff excerpts. Canvas does not decrypt hidden text or request a new summary from a model. A summary can mention files or private work. Review it before sharing a screenshot.

桌面详情面板可读取本机会话记录中受支持的摘要，在 Chat 中以纯文本显示。摘要行不进入 Activity、答复复制内容或自动生成的交接摘录。Canvas 不解密隐藏内容，也不请求模型生成新摘要。截图前请确认摘要中的文件名或工作内容是否适合分享。

## Workbenches and message review · 0.42.11

- **Sort nodes** remembers explicit opens on this device by default. It stores scoped identifiers and timestamps for up to 4,096 opens over seven days. Identifiers can include repository and session IDs. Expired entries can remain on disk while Canvas is closed. Turn off **Remember opens for 7 days** to clear that history. Pins, manual positions, sort order and local aliases are separate preferences.
- **Edit canvas name** can display titles from Conductor, the Codex name index and Claude session metadata. A title could contain sensitive text. Review it before sharing your screen. **Use original** removes a local alias. **Suggest with local AI** looks up Ollama models on loopback. Selecting **Suggest name** submits the shown excerpts to the selected model. Review the excerpts and model configuration first.
- **Next up** can read the newest local page for the selected session and any subagent you expand. Reading a reply or listing shared artifacts does not attach them to the assignment. Opening a site can contact that site. Check the title, status, excerpt and destination before assigning work.
- **Direct send** is experimental on Mac. Only grant macOS Accessibility to an app you trust. Granting permission alone sends nothing. On eligible idle local Conductor main chats, an authorized app defaults to clicking **Send**. An existing Enter preference can still apply. Choose **Use drafts only** to disable direct sending and revoke system access under **Privacy & Security → Accessibility** if no longer needed.
- When you send, Canvas verifies the signed Conductor app, checks the target and editor, enters plain text and asks Conductor to send. It may change the selected tab in the background. If Conductor takes focus, Canvas may request a return. To avoid interrupting you, it compares temporary counts of key presses, clicks and scrolling. It reads no key values or click locations and saves no counts. It checks the local event log for a matching new user message. Your provider may receive and retain the message and charge for usage. An interrupted action can leave a draft or an unconfirmed delivery. Check the target before retrying. Manual copy replaces your clipboard.

## 工作台与消息核对 · 0.42.11

- **Sort nodes** 默认将主动打开节点的时间和标识保存在本机，统计最近七天内最多 4,096 次打开。标识可能含仓库和会话编号。应用关闭期间，过期记录可能仍在磁盘上。关闭 **Remember opens for 7 days** 可清除打开记录。固定位置、手动布局、排序和本地别名分别保存。
- **Edit canvas name** 可显示 Conductor、Codex 名称索引和 Claude 会话元数据中的标题。共享屏幕前请检查敏感信息。选 **Use original** 可移除别名。展开 **Suggest with local AI** 会查询本机 Ollama 模型列表。点击 **Suggest name** 会将显示的摘录交给所选模型，请先核对内容和模型配置。
- **Next up** 可读取选中会话和展开的子 Agent 最新一页本地记录。阅读回复和列出共享成果不会自动把内容附到任务中。打开网站可能会访问该站。分配任务前请核对标题、状态、摘录和接收方。
- **Direct send** 是 Mac 实验功能。仅向可信应用授予系统辅助功能权限。授权本身不会发消息。符合条件的空闲本地 Conductor 主会话在授权后默认点击 **Send** 发送，已保存的回车发送偏好仍可能生效。选择 **Use drafts only** 可停用直发，不再需要时可在系统的「隐私与安全性 → 辅助功能」撤销权限。
- 发送时，Canvas 核验 Conductor 签名、目标会话和编辑框，填入纯文本并请求发送，再从本地事件记录核对新用户消息。Conductor 当前标签页可能在后台切换。若 Conductor 自行来到前台，Canvas 会尝试切回。为避免打断操作，Canvas 临时比较按键、点击和滚动次数，不读取按键内容或点击位置，也不保存这些次数。服务商可能接收、保存内容并计费。操作中断可能留下草稿，也可能已经送达。重试前请先回原会话核实。手动复制会替换剪贴板内容。

## Workflows on Mac · Mac 工作流

Running here uses your current chat, its permissions and quota. The live page is served on this Mac while the chat tool is connected. Keep its address private. Any client you connect locally can access the workflow library for its selected client space. Separate spaces help organize work on one Mac. Use separate OS accounts for mutually untrusted users. The chat can see its own activity and results. Desktop run results require an explicit choice to return them. Check excerpts and recipients before sharing.

Optional hooks record tool names and counts, timing, model and available usage for linked runs. Hook records exclude command bodies, messages and file contents. Run inputs, summaries and outputs may themselves contain sensitive text. Only send text you intend to share with the chat provider. Online template searches send search terms, repository names and paths to GitHub. Inspect imported instructions before use.

在当前聊天中运行会使用该聊天的权限和额度。本机网页在聊天工具连接期间可用，请勿转发地址。本机连接的客户端可以访问所选客户空间的工作流。空间用于整理资料，互不信任的用户请使用不同的系统账号。原聊天可见自己的执行摘要和结果。桌面运行需要明确选择交回结果。分享前请检查摘录和接收方。

可选的 hooks 记录关联运行的工具名称和次数、时间、模型和可用的用量信息。记录不含命令正文、消息或文件内容。任务输入、摘要及结果本身可能含敏感信息。请只提供愿意交给聊天服务商的文字。在线查找模板会把搜索词、仓库名和路径发送至 GitHub。使用前请检查导入的指令。

## Review evidence in 0.43.2

On a wait link, the report check reads a JUnit XML file you pick on this computer. The current window keeps counts, modification time, the revision comparison and your expected commit in memory. The check does not upload the report or accept a review. Rule-change notes enter an outgoing brief only when you add them. Review the brief before sharing. If the Conductor database read fails, the app may display its last complete list in memory for the same database and history setting. Those rows cannot authorize a handoff.

等待连线中的报告核对只读取你在本机选择的 JUnit XML。当前窗口在内存中保留统计、修改时间、版本核对信息和你填写的提交号。此操作不会上传报告或自动验收。规则变更记录需手动加入交接简报，分享前请核对正文。Conductor 数据库读取失败时，应用可能显示内存中同一数据库和历史范围上一次完整读取的列表。这些旧记录不能用于授权交接。
