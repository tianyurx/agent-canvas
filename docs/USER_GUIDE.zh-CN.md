# Agent Canvas 使用指南

[中文首页](README.zh-CN.md) · [English](USER_GUIDE.md) · [Harness 与 Agent 清单](HARNESSES.zh-CN.md) · [安装](INSTALL.zh-CN.md) · [隐私](PRIVACY.md) · [构建](BUILD.md)

**0.42.10 · 抢先体验版 1 · [最后一笔订单是 850 还是 900？](preview/last-order/README.zh-CN.md)**

核对技能文件，选择验收规则，检查简报后再发送。 0.42.10 EA1 已提供这些功能。Conductor 集成限 Mac。

**[8 篇实战教程](tutorials/README.zh-CN.md)** · [社区讨论](https://github.com/tianyurx/agent-canvas/discussions) · [提问](https://github.com/tianyurx/agent-canvas/discussions/categories/q-a)

**抢先体验版** · 可以在浏览器里[跟进一次模拟发布](#跟进一次发布)，也可以在桌面端[查找自己的会话](#查找会话)。浏览器演示使用模拟数据，发送操作也会模拟。桌面端的真实客户端可能把上下文发给服务商并产生费用。

**[0.42.10 · 抢先体验 · 导出结果是谁核对的？](preview/reports/README.zh-CN.md)** 母 Agent 关联 4 项成果。切换到子 Agent，核对两种屏幕尺寸的结果，打开 `review.md`。 在 **Chat** 阅读最新回复，遇到失败可展开工具组，或用 **Activity → Tools only** 筛选。**Copy** 保留 Markdown 原文。记录超过 2 MiB 或有内容缺失时，请回原应用核对。 0.42.10 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

**只转交本轮问答** · 可选取最新问题和对应答复。来源变动时先复核草稿。通过实时回执可以单独撤回排队消息，或请求在本机停止已提交的这一轮。远端可能仍在执行。 [对照两种回执](preview/forwarding/README.zh-CN.md)

Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64 均已在 0.42.10 EA1 中提供此功能。

**设置反馈 · 0.42.10**　两个 Agent 都改了同一个网页，想并排看看差异？在 **Settings → Feedback** 写下建议，点 **Copy draft**，再到 GitHub 粘贴、检查并决定是否发布。打开链接不会发送草稿。[看示意图或直接反馈](preview/feedback/README.zh-CN.md)

## 所有工作区，按项目归组

找到绿色工作台，点右上角数字就能原地展开工作区，点卡片主体进入完整分支。独立会话仍有自己的入口。 搜索或筛选时仍能看到所属项目。连线表示归属，消息记录请到 Interactions 核对。

[所有工作区，按项目归组](preview/workbenches/README.zh-CN.md) · [切换两种视图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#workbenches)

在 **Next up** 中先看回复和共享成果，再决定是否分配任务。分配前先核对摘录。**Sort nodes** 可以使用七天内的本地打开记录。**Edit canvas name** 可设置本地别名，也可选用 Ollama 建议。

**Mac 实验性直发**需要系统辅助功能权限和经核验、空闲的本地 Conductor 主会话。点击发送可产生真实消息和费用。选择 **Use drafts only** 保持手动发送。结果不明确时先到原会话核实。[隐私与权限](PRIVACY.md)

## 0.41.1 · 哪个 Agent 在等你回答？

已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

Claude Code 和 Codex 可能使用相同的会话编号。旧版打开一个节点时，可能显示另一个会话的文字。0.41.1 会在显示问题和准备转交摘录时核对来源。使用旧版时，发送前请回原会话逐条核对摘录和接收方。内容不符就取消草稿。 [查看两张卡片、转交草稿和回执](preview/session-identity/README.zh-CN.md)

## 整理协作与队列

Claude Code 在写欢迎邮件，Codex 在检查注册表单。在 Canvas chat 输入「整理协作」。活动变化后，**Review changes** 只刷新提案，核对后再点 **Apply grouping**。[查看两张界面对照图](preview/organize/README.zh-CN.md)。

展开 **View members** 核对任务名。日志显示 quiet 无法证明任务已经完成。同名托管 Agent 可单独暂停和恢复队列。Codex 结果待核实时先查原会话，Canvas 不会自动重发。

### 找不到回执怎么办？

如果分配前已开启本地回执保存，历史记录发生变化时，待发送的转交可能会暂停。先到原会话核实。**Retry save** 只重试保存记录。重新开启保存仅对之后的任务生效，无法恢复已清空的历史。延迟回复仍可能出现在当前窗口。

## 回顾 0.40.0

[看示例画面](preview/README.zh-CN.md) · [跟做 12 个案例](USE_CASES.zh-CN.md)

1. 打开 **Tasks → Waiting**，找到导出项目，选 **canvas.png**。对照文件变更和文字提及，回到对应会话确认结果。
2. 在 **Next up** 核对同一目标下的设计、文案和实现任务。检查每一步的依赖、账号、模型、共享片段与验收条件。分派后先看实际产物，再接受结果。
3. 新建 Ollama Agent 时选择 **Suggest a model**。部分 ACP 客户端也会提供兼容的模型选项。检查本地可用模型再启动。至少两名候选在同类任务中各有三条可比评分时，历史才可能影响排序。
4. 在底部问小枝早报排期，调整时间看冲突。默认只提醒，使用本地模型起草需另行授权。请自行提供实时数据。启用 macOS 后台运行后关窗可以继续，完全退出后停止。外部通知请在接收端核对。
5. 在 **Questions** 确认接收者能回复。换账号时选 **Continue elsewhere** 核对待发草稿。已保存的文件可通过 **Agent files → History** 比较和恢复。
6. 在分支图检查小枝建议的审查顺序。查看冲突与审批状态，核实 GitHub 上的最新提交后逐项确认合并。

## 首次启动

桌面端默认开启自动设置检查。Canvas 可能运行已安装的 Codex 和 Claude Code 状态命令，查询本地 Ollama，并汇总排期与扩展。窗口可见时约每五分钟重新检查一次，客户端可能因此访问网络。

- 选择 **查看设置** 检查连接状态。安装工具后，可以点 **Check now**。已登录不代表还有可用额度，状态未确认时请在原客户端核实账号。
- 选择 **关闭自动检查** 可停止自动设置检查。点 **×** 只收起提示。从 0.16 升级时，即使以前关闭过，也请再次确认。
- 分别检查 **Filter → Standalone sessions** 和 **Artifacts → Auto-link outputs**，它们控制独立会话发现和输出文件的自动关联。
- 打开 **Settings → Accounts & usage → Canvas account → Preferences & local history** 查看本机偏好。本版偏好保存在当前设备，模型表现记录由 **Canvas assistant** 中的独立选项控制。

想先看看启动提示，可以在[本地演示服务器](README.zh-CN.md#本地演示)打开 `/#welcome`。演示不会扫描你的设备。

## 查找会话

Mac 上按 **⌘K**，Windows 和 Linux 上按 **Ctrl K**。展开工作区，选择会话或子 Agent 查看消息和工具活动。拖动画布背景可以平移，滚动可以缩放，点 **Fit** 可显示已展开的节点。

| 目标 | 操作 |
| --- | --- |
| 查找已有对话 | 打开 **Filter → Standalone sessions**。默认列出最近 48 小时内更新的最多 60 个根会话。查找较早的编辑器记录时，可尝试 **Older VS Code & Copilot**。 |
| 查看可用客户端 | 打开 **Settings → New agent → Harness inventory**，用命令名或服务商搜索。能读取日志、能找到命令、能够真正接收任务，三项需要分别确认。 |
| 查阅编辑器对话 | 搜索 VS Code Chat 或 GitHub Copilot CLI，选择可用的 **View recent sessions**。原编辑器仍然控制原对话。 |
| 启动新会话 | 选择已安装的客户端，或先规划任务。对于支持 Agent Client Protocol（ACP）的客户端，**Check protocol** 会启动命令并测试初始化。登录状态和实际任务需另行确认。 |

独立会话支持读取 Claude Code、Codex、Antigravity、Muse、VS Code Chat 和 Copilot CLI 的部分记录。仅凭最近更新时间，无法判断对应进程是否还在运行。[Windows 和 Ubuntu 安装测试](https://github.com/tianyurx/agent-canvas/actions/runs/49406888320)使用了六组模拟会话。实际读取范围取决于客户端版本和本地格式。

## 跟进一次发布

下面的例子可以直接在[浏览器演示](README.zh-CN.md#本地演示)中操作。桌面端对应的工作台使用 Mac 上的本地 Conductor 项目数据。

1. 点击侧栏中的 **studio/relay**。这个工作台包含 `feat/session-graph` 和 `feat/export`。点 **Create task** 后，两个分支都已选中。
2. 给任务取名“发布评审”。搜索 `signal`，加入 **Release Engine** 下的 **main**，再点 **Save task**。现在一个主任务关联了两个项目。
3. 在 **Main tasks** 里选择新任务。从 **Review release checklist** 沿等待关系找到 **Design release exports**，点击连线查看原始事件。点 **Map** 可查看工作区之间的往来，点 **Session tree** 可回到会话视图。
4. 打开 **Next up**，选择 **Review child results**。负责导出的两个子 Agent 已完成工作。点 **Open source** 核对各自结果，再编辑分派说明。只在接收方需要时附上最近的对话。

主任务把现有分支放在一起查看。移除任务会保留原分支。桌面端在本地保存分组，浏览器演示刷新后重置。

## 共享文件和网站

点击 Agent 卡片上的回形针计数，或选择 **Artifacts** 下的条目。逐项查看关联依据。

| 标签 | 能说明什么 |
| --- | --- |
| **File change recorded** | 会话记录了文件变动。请打开实际文件或差异核对结果。 |
| **Mentioned in reply** | 回复中出现了这个地址。仅凭提及，无法确认文件被修改或网站已部署。 |
| **Linked manually** | 有人手动把该条目关联到了 Agent。 |

选择 **Preview image** 可预览支持的本地图片。打开网站前请检查地址。**Keep in library** 会在本机保存地址和关联。找不到某次输出时，可以选择较早的会话，再试 **Rescan outputs**。

## 从 Claude Code 转到 Codex

这条路径需要 macOS、本地 Conductor、符合条件且空闲的 Claude Code 会话，以及已安装的 Codex CLI。

1. 打开 **Hand off**。只需分享简报时选 **Another chat**。需要新建本地 Codex 线程时选 **Codex CLI**。先确认目标分支和目录。
2. 点 **Check tools**，展开缺失的服务或有差异的技能。Canvas 会比较本地配置和可用的历史使用记录。即使主文件 `SKILL.md` 一致，配套文件、权限和服务可用性仍需另行确认。
3. 只有接收端可以读取整段对话时才选 **Import into Codex**。这一步创建本地线程，不会发送新的模型请求。
4. **Review next turn** 会启动已安装的客户端，可能加载钩子或插件。核对显示的账号、服务商、模型、工作目录和会话。如有不符，请丢弃草稿。
5. 点 **Send** 确认一个回合。服务商可能收到导入的上下文。点 **Show on canvas** 查看 **Latest Codex turn**。检查文件并实际运行测试后，再记录验收结果。

![模拟的 Codex 发送前检查界面，包含目标账号、会话、模型和可编辑的下一条消息。](codex-continue.png)

例如，可以让接收方对照导出规范，列出 CSV 表头缺少的字段。收到回复说明有了投递结果，验收前还要拿一份实际导出样本核对。

### 验收接续结果 · 0.41.0

本例需要在 Mac 上安装 Conductor。请使用 0.42.10 Apple 芯片版。

在 Mac 上用本地 Conductor 接续后，查看 **Reply received** 下方的提示。若本地记录未匹配，重试前先核对 Codex 原线程。在 **Handoffs** 或 **Latest Codex turn** 中展开 **Your review → Review files & tests**，对比关联文件的基线，或打开自己运行测试生成的 JUnit XML 报告。[查看失败用例与修复结果](preview/review/README.zh-CN.md)。

## 交接中断后

打开 **Handoffs → Managed forwards**，核对来源、目标和最新状态，再查看接收端的实际对话与文件。

- **Stopped** 表示本机已停止本次尝试。服务商可能已开始执行。
- **Canceled** 表示客户端确认了取消。此前的修改仍可能保留。
- **Unconfirmed** 表示 Canvas 尚无可靠结果。重试前先检查目标。需要重新发送时，点 **Review draft** 修改副本，再确认发送。

![模拟的转发记录显示本地已停止，尚未收到服务商的取消确认。](forward-history.png)

回执默认保存在内存中。桌面端可选择在本机保存后续回执的元数据，记录不含消息正文和重试草稿。投递结果未确认时，Canvas 不会自动重发。

### 转交前审核 · 0.41.0

在 **Next up → Projects** 中，给有依赖的计划分配任务前勾选 **Review before sharing replies**。核对接收方和回复摘录，再决定转交或停止。可选的测试报告留在本机。[查看四步图解](preview/sharing/README.zh-CN.md)。

## 模型与验收

打开 **Settings → New agent → Plan a task**。新计划在空目录中创建独立对话。接收方需要测试用例或样本时，请把必要内容写进任务说明，发送前检查客户端的权限。

1. 如果只希望规划器考虑 Ollama，在检查模型前选择 **Local only**。该选项用于本次计划，自动设置检查另行控制。
2. 核对 **Task type** 和 **Planning priority**。可以点 **Compare or override** 改选其他可用方案。低费用或快速回复属于偏好，实际效果取决于任务和服务商。
3. 查看建议的模型和推理强度，确认一次请求。若接收客户端或模型改变，请重新检查。展开会话中的 **Run note** 可查看改用其他方案的原因。
4. 打开 **Settings → Canvas assistant → Model insights**，比较验收通过和需要返工的样本。本机模型表现记录默认开启，可以关闭并清空本机样本。参考价格和客户端报告的用量可能与实际账单不同。

## 定时任务

进入 **Canvas chat**，依次试试“按主题整理定时任务”“第一类有哪些”“把这一类都去掉”。每次重新分组后都要查看名称，序号以当前列表为准。排期指令在本机解析，支持一组中英文表达。

- **仅在对话中隐藏** 会改变当前列表，原任务继续运行。
- 支持修改的 Mac 任务可以点 **预览暂停** 逐项核对，只有 **确认暂停** 才会修改定义。保持面板打开，在刷新或修改文件前，可在十分钟内用 **撤销暂停** 恢复最近一批通过核验的修改。
- **Schedules → Review** 会分别标出指令相似和启动时间接近的任务。核对接下来几次运行时间，再预览建议的修改。本地系统任务只读。

## 技能和 Agent 文件

打开 **Settings → Extensions → Compare only** 比较不同客户端，检查 **Sources** 是否有读取不完整的情况。某个插件即使在本机有缓存，也可能在接收项目中被禁用。

在支持的 Mac 上，从本地 Conductor 工作区或会话打开 **Agent files**。多个 Agent 可能共用同一份指令，保存前请核对路径和范围。**Draft copy** 会准备一个 `SKILL.md`，请同时检查它引用的其他文件。预览差异后再保存。恢复旧版本时，核对内容后选择 **Restore as new revision**。

**New skill → Plan and delegate** 和 **New subagent** 可以为宿主准备指令或配置。你可以建议角色、模型和推理强度，实际执行能力由宿主决定。

## 本地数据

| 来源 | Canvas 的用途 |
| --- | --- |
| `~/Library/Application Support/com.conductor.app/conductor.db` | 在 macOS 上读取工作区、会话关系和交互记录。 |
| `~/.claude/projects/` | 读取支持的 Claude Code 对话、子会话日志和父级信息。 |
| `$CODEX_HOME/sessions/` 或 `~/.codex/sessions/` | 读取 Codex 会话元数据、父线程和活动。 |
| Codex 主目录下的 `external_agent_session_imports.json` | 开启独立会话后，把历史导入记录匹配到唯一可见的会话。只处理不超过 2 MiB 的普通文件。导入后原对话可能已有变化。 |

桌面端约每五秒刷新一次索引。Claude 和 Codex 的工具索引从每份日志末尾最多 12 MiB 开始，每次刷新共用 48 MiB 额度。部分连线需要多次刷新才会出现，缺失、过大或指向不明确的记录可能一直无法显示。若没有找到预期的关系，请回到原客户端核实。

消息、文件名和工作区路径可能包含敏感信息。公开报告请使用模拟案例。参见[隐私说明](PRIVACY.md)和[私下报告安全问题](../SECURITY.md)。

## 源码导航

| 模块 | 入口 |
| --- | --- |
| 会话与历史 | [会话索引](../src-tauri/src/discovery.rs) · [详情读取](../src-tauri/src/detail.rs) · [导入匹配](../src-tauri/src/import_links.rs) |
| 交互依据 | [数据库关系](../src-tauri/src/relations.rs) · [工具事件](../src-tauri/src/tool_links.rs) · [交互查看器](../src/Connections.tsx) |
| 画布 | [数据类型](../src/types.ts) · [布局](../src/layout.ts) · [关系图](../src/Graph.tsx) |
| 交接与规划 | [目标解析](../src-tauri/src/handoff.rs) · [回执](../src/forwardJournal.ts) · [下一步](../src/NextUp.tsx) · [任务规划](../src/TaskPlanPanel.tsx) |
| 设置与排期 | [自动检查](../src/useAutoSetup.ts) · [模型表现](../src/canvasInsights.ts) · [排期对话](../src/ScheduleChat.tsx) |

## 开发者可选检查

在 macOS 上测试导入功能时，将 `UAC_TEST_CODEX` 设为可信的本地 Codex 可执行文件的绝对路径。测试把可执行文件复制到临时环境，用模拟的 Claude 日志导入两次，并检查原文件保持不变。测试不会发起模型回合。

```sh
UAC_TEST_CODEX="$HOME/Library/Application Support/com.conductor.app/bin/codex" cargo test --release --locked --manifest-path src-tauri/Cargo.toml official_import_round_trip -- --ignored
```

对打包后的可执行文件使用 `--check` 可查看汇总的发现指标，在已有本地数据的 Mac 上使用 `--ui-check` 可检查 WebView 交互。这些诊断可能读取实际历史。需要模拟数据时，请在独立系统账号下运行[桌面交互测试](BUILD.md)。
