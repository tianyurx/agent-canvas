# Agent Canvas

<a id="universal-agent-canvas"></a>

[![在线体验，7 步上手，无需安装](quick-start/demo-zh.svg)](https://canvas.playrill.app/quick-start-zh.html)

[12 项功能](#当前版本能做什么) · [下载](#下载) · [使用指南](USER_GUIDE.zh-CN.md) · [English](../README.md)

**搭建一次 AI 团队，让它持续为你工作。** 把最近的会话连成一张图，看清谁在等谁。让 Codex 和 Claude Code 分工，把跑通的团队留给下次用。桌面版免费开源。

**[0.43.2 · 测试过了，测的是这次提交吗？](review-evidence/README.zh-CN.md)** 给等待箭头加上报告要求，直接看到「缺测试报告」或「版本不符」，点一下就能找到负责的任务。Mac 版还可以在 Conductor 交接时分别记录原有默认值和新增例外。

**用模拟数据试一遍。** [30 笔订单，只导出 29 行，能发版吗？](https://canvas.playrill.app/release-check-zh.html?utm_source=github) · [每单广告费更低，为什么反而亏了？](https://canvas.playrill.app/shop-daily-zh.html?utm_source=github) 网页上可以直接体验。想试跑时，再复制指令到已连接的聊天。

## 在 Codex 或 Claude Code 里跑工作流

在 Apple 芯片 Mac、Windows x64 或 Ubuntu 24.04 amd64 上，先装好并连接一次，再挑团队。分成两句短指令，每一步都快，也方便确认权限。

**1. 安装并连接。** 复制给本机的 Codex 或 Claude Code。

> 按 https://canvas.playrill.app/#codex 给这台电脑安装 Agent Canvas，并连接到当前聊天。能读到模板列表就停下。

下载、核验和安装前，客户端会先征求你的同意。已经装过的话只做连接。工具没出现时请新开聊天。

**2. 挑一个团队。** 在新聊天里用一句话说明你的工作，再加上这句。

> 给我看 3 个合适的 Agent Canvas 工作流，保存最合适的一个并在浏览器打开，先不运行。

想和公开案例对比，可以加一句「再查 3 个 n8n 热门工作流」。

[连接并验证 MCP](https://github.com/tianyurx/agent-canvas/blob/main/docs/START-HERE.md)。Mac 上默认用插件（Claude Code 和 Codex 都支持）；手动添加 MCP 条目是备用方式，Windows 和 Ubuntu 没有插件，只能用它。两种方式只用一种。工具未加载时请新开聊天。

聊天会分别画出三个推荐团队的[架构图](https://github.com/tianyurx/agent-canvas/blob/main/integrations/chat-plugin/plugins/agent-canvas/skills/agent-canvas-workflows/references/diagrams.md)，无法渲染时用文字箭头，再从 n8n 实时查询热门工作流，另画三张图并提供原文链接。浏览器打开完整工作流编辑器。点「流程」改角色和依赖，点「运行与结果」看进度和产出，点「版本」查看历史修改。桌面版 0.43.3 支持实时查询工作流。缺少工作流查询能力时保留本地推荐，并说明原因。

试试说「交付前加一个复核员」或「按我的想法搭一个周报团队」。可以请聊天把工作流保存在本机，以后在「工作流」里复用，或点「导出文件」备份。无需登录 Agent Canvas。

准备好后，输入「用 Agent Canvas 跑 **research-brief**」并附上问题和材料。运行使用当前客户端的额度，保持聊天连接可看实时进度。

[双客户端工作流指南](WORKFLOWS.md)

**按需运行，定时复用** · 在 Mac、Windows 或 Ubuntu 上 [试用 Google 四角色案例](team-runs/README.zh-CN.md)。

<a href="https://canvas.playrill.app/zh.html?utm_source=github&amp;utm_campaign=repo#conductor"><img src="overview/wait-zh.png" alt="模拟发布评审。主分支的 Claude Code 曾等待导出分支的 Codex。点击打开交互示例。" width="534"></a>

Claude Code 曾暂停评审，等 Codex 给出导出方案。[打开互动示例](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#conductor)，切换查看等待、消息和共享文件。

**已经在用 Conductor？** 在 Mac 上可以直接查看已有工作区，无需迁移。macOS、Windows 和 Ubuntu 均支持独立会话。

## 打开完整版工作流编辑器

已经连接 MCP 时，在原聊天里补上工作流名称，然后说

> 用 Agent Canvas 在浏览器打开我已保存的工作流，进入完整工作流编辑器。调用 canvas_workflow_open，view 设为 "web"，先不运行。

已有运行记录时，点「流程」即可编辑架构。保持原聊天连接，无需另装预览插件。

## 下载

[**0.43.3 · macOS / Windows / Ubuntu**](https://github.com/tianyurx/agent-canvas/releases/tag/v0.43.3) · [终端安装](INSTALL.zh-CN.md) · [SHA-256 校验值](../SHA256SUMS.txt)

| 直接下载 | 验证状态 |
| --- | --- |
| [**macOS Apple 芯片**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-macOS-arm64.dmg) · 0.43.3 DMG | Developer ID 签名，已通过 Apple 公证 |
| [**Windows x64**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Windows-x64.zip) · 0.43.3 ZIP / MSI | 独立 OpenPGP 签名，MSI 无 Authenticode |
| [**Ubuntu 24.04 amd64**](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Ubuntu-24.04-amd64.zip) · 0.43.3 ZIP / DEB | 独立 OpenPGP 签名，另有签名 APT 源 |

[OpenPGP 验签与 Ubuntu 签名 APT 源](signing/README.zh-CN.md)

无需登录。安装前请先验签。首次启动会自动检查本机工具，已安装的客户端可能联系服务商。[查看隐私设置](PRIVACY.md)。

**[云端会话 →](cloud-sessions/README.zh-CN.md)** 把 Claude 或 Codex 的链接按项目放在一起，给追问选一个上级线程。需要回复时再打开原对话。

<details>
<summary>首次启动、平台限制和用 Agent 下载</summary>

[Windows](https://github.com/tianyurx/agent-canvas/actions/runs/50000621443) · [Ubuntu](https://github.com/tianyurx/agent-canvas/actions/runs/50000253356)

直接下载，无需申请、登录或加入 Discord。安装前请核对下载包及内部文件的校验值，保留随附声明，遇到意外系统警告请停止。Windows 和 Ubuntu 支持独立会话及托管 Agent 界面。Conductor 操作和限定范围的 Agent 文件编辑需要 macOS。

**想让 Agent 帮你下载？** 可以把下面这段话发给它。

> 阅读 <https://canvas.playrill.app/llms.txt>，对照 <https://canvas.playrill.app/downloads.json> 选择与本机系统和处理器完全匹配的版本。下载并校验安装包及内部文件，报告路径和校验值，在安装前停止。

### 首次启动

Canvas 会自动检查本机工具、登录状态、Ollama 模型、排期和扩展。已安装的客户端可能联系服务商。选 **查看设置** 可核对检查结果，选 **关闭自动检查** 可停止自动检查。点 **×** 只会收起提示。从 0.16 升级后请重新确认此项偏好。

偏好保存在本机，当前公开版未开放云登录和同步。打开敏感项目前，建议先读[隐私说明](PRIVACY.md)和[本地发现设置](USER_GUIDE.zh-CN.md#首次启动)。

</details>

## 用七步检查一次文件导出

在手机或电脑上[体验七步指引](https://canvas.playrill.app/quick-start-zh.html)。示例用的是模拟数据，不发消息，也不调用模型。

1. [找出卡点](https://canvas.playrill.app/quick-start-zh.html#step-5)。沿着 **Wait** 箭头从评审找到导出任务，查看最新回复。
2. [检查成果](https://canvas.playrill.app/quick-start-zh.html#step-1)。打开 Codex 卡片，对照 **Chat** 里的答复和 **Artifacts** 里的文件。
3. [只交接当前任务](https://canvas.playrill.app/quick-start-zh.html#step-6)。保留“核验 12 份 CSV”，去掉无关的图标讨论，确认接收方后再发送。

<details>
<summary>查看七步图解和交接练习</summary>

让 Codex 核对 12 份 CSV 文件，再请 Claude Code 复核。只想追问 Codex，就用 **Message**。需要两个助手一起做，就用 **Canvas chat** 预览分工。

[![新手指引七步图解。查看会话、追问、分工、处理待办、核实等待、交接任务和检查排期。示例使用模拟数据。](quick-start/overview-zh.png)](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#quick-start)

[打开图解，点任一步练习](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#quick-start) · [直接试试交接](https://canvas.playrill.app/quick-start-zh.html#step-6) · [在使用指南里按步骤查找](USER_GUIDE.zh-CN.md#新手指引)

手机和电脑都能试。无需登录。示例使用模拟数据，不发送消息，不消耗模型额度。应用内指引仍在开发预览中，当前安装包尚未包含。

[逐张看大图](quick-start/README.zh-CN.md) · [Harness 与 Agent 清单](HARNESSES.zh-CN.md) · [功能](#当前版本能做什么) · [免安装演示](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#demo) · [本地演示](#本地演示) · [Discord](https://discord.gg/HWZ74q8RAe)

</details>

## 当前版本能做什么

**12 项功能** · 项目变了就换目标，模型升级了就调整分工。把好用的交接方式和验收标准留给下个项目。

### Google 研报的主笔在等谁？

Alphabet 的自由现金流增速跟上营收了吗？负责人先确定年报年份。增长分析师对比搜索和云业务，估值分析师同时计算自由现金流。即使增长分析已经交付，主笔还在等估值结果。两份回复到齐，主笔再合写报告。

换家公司时，复制模板，更新问题和企业资料，沿用分工和验收标准。案例使用历史数据，网页预览不调用模型。

[在线查看四个角色](https://canvas.playrill.app/templates-zh.html#canvas/google-equity) · [操作图解](team-runs/README.zh-CN.md) · [查看 10 套模板](https://canvas.playrill.app/templates-zh.html) · [模拟回测](https://canvas.playrill.app/templates-zh.html#canvas/equity-lab)

网页模板库提供 10 套模板。在 Mac 0.43.3 或 Windows、Ubuntu 0.43.3 中打开 Google 模板，就能立即运行整支团队，或安排定时重跑。

**[短视频开头预审 · 前 2 秒](https://canvas.playrill.app/templates-zh.html#canvas/opening-review)** · 原片和三个新开头，哪一个值得保留？先盲看，再用真实留存核对。0.43.3 请下载并导入 JSON，片段和后台数据由你提供。

### 看清 Agent 之间的关系

1. **全局关系图** · 跨工作区展开主 Agent 和多层子任务，沿着有记录的消息和交接找到原始会话。
2. **追踪成果来源** · 从代码、图片、文档或网站回到关联会话，核对谁提交了成果、谁检查了哪一版。
3. **整理会话** · 按任务标题搜索，把相关分支分组、逐层展开，批量归档不再需要的节点。

[按任务整理分支](USER_GUIDE.zh-CN.md#跟进一次发布) · [查看协作时间线](collaboration/README.zh-CN.md)

### 找到卡点，知道谁在等谁

4. **查看任务依赖** · 顺着等待箭头找到原始请求，判断哪些步骤能并行，再去「下一步」处理待确认事项。
5. **集中查看运行状态** · 查看各会话的模型、消息队列、工具调用、执行进度和可用的用量数据，定位中断。

### 让 Codex 和 Claude Code 组队

6. **按角色选择模型** · 比如让 Codex 写代码，让 Claude Code 检查边界条件。为每个角色选可用模型，点开节点查看进度或追问。
7. **分支、委派与交接** · 开分支尝试另一种做法，委派子任务，或把多段会话摘录合成一份交接稿。发送前可编辑、预览。
8. **独立复核** · 指定另一位 Agent 按验收标准检查成果，区分已通过、需要修正和证据不足的部分。

[多选并合并交接](multi-select/README.zh-CN.md) · [试试一个做，一个审](https://canvas.playrill.app/templates-zh.html#canvas/dual-review)

> **仅限开发预览** · 整队复制到另一执行平台并保留父子层级，尚未包含在当前安装包中。

### 把跑通的团队存成模板

9. **对话创建团队** · 在 Canvas Chat 里描述目标，选推荐模板或起草新团队，再用对话调整角色和汇报关系。
10. **复用团队模板** · 保存角色、任务说明、模型偏好、依赖和验收条件。锁定版本还可保留选定的上下文、技能偏好和你同意加入的范例。

### 按需运行，定时复用

适用于 Mac、Windows 和 Ubuntu 的 0.43.3。

11. **整队运行** · 在团队节点点「运行团队」，核对模型、账号和共享摘录。确认后，符合条件的角色可并行工作并交接结果。可在批次之间暂停或继续。
12. **定时重跑** · 让锁定的团队每天、工作日或每周重跑。保持 Canvas 打开，错过不补跑，重启后需重新授权。运行可能产生模型费用。

> 模板不携带账号凭据、运行授权或整段旧会话。运行仍受宿主权限限制，使用前请复核结果。

<details>
<summary>文件、交接、排期和模型的七个常见问题</summary>

| 想解决的问题 | 从这里开始 |
| --- | --- |
| 哪个分支让发布停了下来？ | [把分支关联到主任务](USER_GUIDE.zh-CN.md#跟进一次发布)，沿消息或等待记录找到来源。 |
| 谁处理过这张图或这个网站？ | [查看关联文件和网站](USER_GUIDE.zh-CN.md#共享文件和网站)，区分文件变动、回复提及和手动关联。 |
| Claude Code 做到一半，Codex 能继续吗？ | [核对接收端工具](#把发布评审交给另一个-agent)，决定要共享多少上下文。 |
| 交接中断了，对方收到没有？ | [先检查回执和目标会话](USER_GUIDE.zh-CN.md#交接中断后)，再决定是否重发。 |
| 哪些定时任务可能撞在一起？ | [比较启动时间](USER_GUIDE.zh-CN.md#定时任务)，预览支持的 Mac 任务改动。系统任务只读。 |
| 为什么同一个技能只在某个项目里有效？ | [对比技能、插件和 MCP 服务](USER_GUIDE.zh-CN.md#技能和-agent-文件)，查看对应的工作区配置。 |
| 哪个模型更适合类似任务？ | [查看本机验收记录](USER_GUIDE.zh-CN.md#模型与验收)，比较返工、耗时和客户端报告的用量。 |

</details>

<details>
<summary>工作区、等待和共享文件图解</summary>

**0.43.3 · [所有工作区，按项目归组](preview/workbenches/README.zh-CN.md)** · [切换两种视图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#workbenches)

找到绿色工作台，点右上角数字就能原地展开工作区，点卡片主体进入完整分支。独立会话仍有自己的入口。

[![模拟总览。日常和程序开发下分别有五个和两个工作区，独立 Codex 入口位于下方。](preview/workbenches/workbench-all.png)](preview/workbenches/README.zh-CN.md)

**这次发布在等哪个分支？** 图中，`main` 分支的发布评审曾等待 `feat/export` 的导出设计。点开黄色 **Wait** 连线查看原始记录，判断这次等待是否已经结束。

![模拟发布任务横跨三个分支，Wait 箭头由核对发布清单指向设计发布导出功能。](branch-task.png)

*图为 macOS 上的 Conductor 模拟数据。一个主任务关联了两个项目、三个分支。下文使用的都是模拟会话。*

[体验交互关系图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#conductor) · [跟着示例操作](USER_GUIDE.zh-CN.md#跟进一次发布)

**一个文件，三条会话。** 两条会话记录了对 `canvas.png` 的改动，第三条只提到了它。[查看共享文件示例](preview/README.zh-CN.md#看谁动过同一份文件)。

### 谁在等？先看哪一步？

**0.43.3** · 打开「当前概况」查看哪个会话需要你，再从「协作时间线」查到等待或交接的依据。 [**查看结账页上线示例 →**](collaboration/README.zh-CN.md)

[![工作区时间线分别列出曾请求等待、送达未知、已收到消息和已记录回复。](collaboration/task-trail-zh.png)](collaboration/README.zh-CN.md)

*模拟会话。历史等待可能已经结束。*

### 找到下一步

打开 **Next up**。图中负责导出的两个子 Agent 已经完成工作，父会话仍在等待。点 **Open source** 查看原始结果，编辑任务说明，确认接收方。只有需要最近对话时才选 **Add recent exchange**。确认分派一次后，回到画布跟进回复。

![Next up 显示已完成的两个子任务，右侧可以编辑复核任务。](next-up.png)

</details>

<details>
<summary>分支、多选和交接图解</summary>

### 两个 Agent 的结果，合成一条交接消息

**[交接（合并上下文）](multi-select/README.zh-CN.md#combine)** · 选中至少两个来源时显示新名称。逐段核对摘录，确认后交给一个接收方。只选一个时仍叫「交接」。

**0.43.3** · 用任务标题或原名查找子 Agent。点「多选」选中几个会话，再点「交接（合并上下文）」核对摘录，预览完整消息后确认。 [**查看四步图解、队列控制和归档恢复 →**](multi-select/README.zh-CN.md)

[![交接预览按来源列出两份摘录，接收方为设计组。](multi-select/multi-brief-zh.png)](multi-select/README.zh-CN.md)

*模拟数据。目标无法直发时只留下草稿。*

### 另开分支，还是交给已有的 Agent？

**0.43.3 支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。**

右键点击 Agent，或者打开详情。想单独试一个方案，选 **Branch**，检查起始背景和文件位置。创建时不发送消息，点 **Start** 才把背景随第一条消息发出。想让已有的 Agent 接着做，选 **Hand off**，点选接收方并复核。

[![Web 工作区里 Codex 节点的分支和交接菜单](branches/node-menu.png)](branches/README.zh-CN.md)

模拟数据。分支保留在当前窗口，长对话可能只带入摘录。选择 **View source** 返回原对话。

[查看三步图解](branches/README.zh-CN.md) · [在官网放大查看](https://canvas.playrill.app/zh.html#branches)

### 把发布评审交给另一个 Agent

假设 Claude Code 已用完额度，导出文件准备好了，发布清单还没核完。

1. **找出最后确认的进度。** 核对分支、最近回复和导出文件。仅凭消息里提到文件名，无法判断是谁修改了文件。
2. **检查接收端。** 在 Mac 的本地 Conductor 中选择符合条件的会话，打开 **Hand off**，选择 **Check tools**。查看缺失的 MCP 服务、被禁用的插件和 `SKILL.md` 差异。
3. **选择交接范围。** 用 **Another chat** 分享简报，或[把符合条件的完整对话导入 Codex](USER_GUIDE.zh-CN.md#从-claude-code-转到-codex)。发送前核对目标账号、工作区和下一条消息。
4. **验收结果。** 沿回复回到原任务。实际运行相关检查后，再标记 **Checks passed** 或 **Needs rework**。

![接收项目缺少问题跟踪服务，发布技能的指令也有差异。](handoff-tools.png)

</details>

<details>
<summary>团队模板、排期与通过 PR 投稿示例</summary>

**[团队模板库](https://canvas.playrill.app/templates-zh.html)** · 选案例、看分工，复制简报到 **Next up → Projects**。[试试 AI 美股研究团队](https://canvas.playrill.app/templates-zh.html#canvas/equity-lab) · [通过 PR 投稿自己的模板](../templates/README.zh-CN.md) · [Opus 规划，Astra 分工](https://canvas.playrill.app/templates-zh.html#canvas/opus-astra)（手动选模型）

**[一个做，一个审](https://canvas.playrill.app/templates-zh.html#canvas/dual-review)** · 一份去重结果没有重复项，却改了顺序。你会让它通过吗？先在浏览器里试做，再把两步简报粘到桌面版。 [0.42.19 EA1 图解 · 在 Canvas Chat 组队和添加监督者](preview/reviewer/README.zh-CN.md)

### 根据任务选择 Agent

打开 **Settings → New agent → Plan a task**，试试“排查 CSV 导入失败的原因，并设计一个回归测试”。图中模拟了 Codex 达到用量上限的情况，建议改用 Claude Code。取消勾选 **Simulate Codex limit** 可以比较两种结果。选 **Local only** 可把本次计划限定为 Ollama。发送前核对客户端、模型和推理强度。

![模拟 Codex 额度用完时，规划器为调试任务推荐 Claude Code。](task-planner.png)

### 在对话里整理定时任务

打开 **Canvas chat**，试试“按主题整理定时任务”，接着问“第一类有哪些”。排期指令在本机处理，支持中英文。隐藏一组任务后，原任务仍会运行。对于支持暂停的 Mac 任务，选择 **预览暂停** 可逐项勾选，确认后才会修改排期。

![Canvas chat 将十一项模拟排期按主题分组，列出每组启用的任务数。](chat-groups.png)

</details>

## 可以接入哪些 Agent？

**[35 个 Harness 启动配置](HARNESSES.zh-CN.md)** 中有 **31 个使用 Agent Client Protocol（ACP）**，涵盖 Gemini CLI、GitHub Copilot CLI、OpenCode、Qwen Code、Kimi Code 等工具。还能查看包括 VS Code Chat 在内的 **6 类本地会话**。同一个 Agent 可以有多种接入方式。 [查看五个 Agent 在 Mac 上的初始化实测](https://github.com/tianyurx/agent-canvas/discussions/8)，也欢迎分享你的测试结果。

<details>
<summary>接入方式、本地记录和启动检查</summary>

在 Mac 上可以照常用 Conductor，跨工作区查看分支、消息和改过的文件。不用 Conductor 也能查看独立会话和编辑器对话，或让本地 Ollama 模型审阅简报。查看 [35 个 Harness 启动配置](HARNESSES.zh-CN.md)，了解每种工具的支持范围。

| 用途 | 示例 |
| --- | --- |
| 直接启动托管任务 | 用命令行调用 Codex、Claude Code、Pi，或通过 Ollama 使用本地模型。 |
| 接入 ACP 客户端 | Gemini CLI、Copilot CLI、OpenCode、Google Antigravity、Meta Muse Code、Qwen Code、Kimi Code、Hermes Agent 等。 |
| 查阅已有会话 | Claude Code、Codex、Google Antigravity、Meta Muse Code、GitHub Copilot CLI 和 VS Code Chat。 |

在 **Settings → New agent → Harness inventory** 里可以按名称或命令搜索。此前在 Mac 上有 **10 个 ACP 配置通过初始化检查**，能否完成具体任务还取决于本机客户端、账号和权限。[查看全部配置、测试状态和已知限制](HARNESSES.zh-CN.md)。

</details>

## 版本更新和开发预览

**从 0.42.19 EA1 起提供**云端会话、团队模板、添加监督者、交接（合并上下文）和 Chat 摘要。[查看发行说明](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.19-ea.1)。

[七步互动指引](https://canvas.playrill.app/quick-start-zh.html)可以在浏览器里体验。安装包尚未包含应用内向导。

<details>
<summary>预览 Chat 思考摘要与执行进度</summary>

### Agent 说「可以验收了」，它检查了什么？

**0.43.3** · 在 Chat 中展开执行进度和服务商提供的思考摘要。

选中一个 Agent 或子 Agent，打开右侧 **Chat**。展开答复上方的「思考摘要」，查看手机和平板布局检查，以及中间的一条进度。再单独展开 **1 tool call**，看看它读了哪个文件。

有思考记录却没有可读摘要时，Canvas 会显示「无可读摘要」（No summary），不会自行补写。

<img src="preview/steps/open-zh.png" width="365" alt="模拟会话 · 答复上方的两条 Codex 摘要和一条进度">

模拟会话 · [切换五种对话示例](https://canvas.playrill.app/zh.html#steps) · [查看图文指南](preview/steps/README.zh-CN.md)

</details>

<details>
<summary>版本记录、实操教程与早期更新</summary>

<!-- workspace-preview -->
**0.43.3 · [先处理哪个工作区？](preview/workspace/README.zh-CN.md)** · [查看配图](https://canvas.playrill.app/zh.html#workspace-preview)

区分同名的 Codex 主对话和侧对话，给工作区分组、核对 Token 统计范围，选择交给下一个 Agent 的早期决定和文件位置。适用于 Apple 芯片 Mac 0.43.3 和 Windows、Ubuntu 0.43.3。示例使用模拟数据。

**0.43.3 · [找回 Agent 回复里的截图](preview/artifact-paths/README.zh-CN.md)** · [路径示意图](https://canvas.playrill.app/zh.html#artifact-paths)

目录多写了一层、同一行省略了截图目录，或只写了编号范围的末尾？选择 **Rescan outputs** 重新扫描。Canvas 先核对原路径，无法确认就跳过，已有收藏保持不变。

**0.43.3 · 抢先体验版 1 · [最后一笔订单是 850 还是 900？](preview/last-order/README.zh-CN.md)**

发送简报前，核对 Claude Code 与 Codex 各自采用的验收规则。图解还包括关联 Agent、排期日历、早期看板和 Mac 授权。 0.43.3 已提供这些功能。Conductor 集成限 Mac。 [在手机或电脑上看交接示例](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#last-order)

[![两份模拟技能文件分别按流水号和订单号判定末笔订单。](preview/last-order/lo-review.png)](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#last-order)

**Claude Code 额度用完了，最后一行 CSV 还没核对。** [在浏览器里试试交给 Codex](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#demo)。先看接手方缺少哪些工具，再选任务简报或完整对话，预览将要共享的内容。演示只用模拟数据，无需登录，不调用模型。也可以[试试三道交接题](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#challenge)。

**[8 篇实战教程](tutorials/README.zh-CN.md)** · [社区讨论](https://github.com/tianyurx/agent-canvas/discussions) · [提问](https://github.com/tianyurx/agent-canvas/discussions/categories/q-a)

### 导出结果是谁核对的？

**[Agent 汇报](preview/reports/README.zh-CN.md)** · 导出结果是谁核对的？ [切换母子 Agent 示例](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#reports)

**0.43.3** · 支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。示例使用 macOS 上的 Conductor 模拟会话。

母 Agent 准备网站预览，子 Agent 核对手机和桌面布局。在画布上分别选中它们，打开 **Chat** 阅读各自的最新回复，再到 **Artifacts** 查看各自关联的成果。

[![选中 Codex 子 Agent 后，右侧显示手机与桌面检查表及一份关联的 review.md。数据为模拟记录。](preview/reports/child.png)](preview/reports/README.zh-CN.md)

复制回复时会保留 Markdown 原文。工具调用默认折叠，失败次数仍然可见。打开 **Activity → Tools only**，可单独核对调用及结果。 [对照两张原图](preview/reports/README.zh-CN.md) · [切换母子 Agent 示例](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#reports)

### 消息转交 · 刚转交的消息还能撤回吗？

Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64 均已在 0.43.3 中提供此功能。

测试手机注册流程时，你只想转交链接过期的问题。点 **Forward** 选择本轮摘录，再到 **Handoffs → Managed forwards** 查看回执。排队中可以单独撤回，已提交可请求在本机停止。远端可能仍在执行，重试前请检查原工具。[查看操作图解](preview/forwarding/README.zh-CN.md)。

[![模拟会话展示排队时撤回和提交后请求本机停止的区别。](preview/forwarding/choices-zh.png)](preview/forwarding/README.zh-CN.md)

**设置反馈 · 0.43.3**　两个 Agent 都改了同一个网页，想并排看看差异？在 **Settings → Feedback** 写下建议，点 **Copy draft**，再到 GitHub 粘贴、检查并决定是否发布。打开链接不会发送草稿。[看示意图或直接反馈](preview/feedback/README.zh-CN.md)

### 0.41.1 · 哪个 Agent 在等你回答？

已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

Claude Code 和 Codex 可能使用相同的会话编号。旧版打开一个节点时，可能显示另一个会话的文字。0.41.1 会在显示问题和准备转交摘录时核对来源。使用旧版时，发送前请回原会话逐条核对摘录和接收方。内容不符就取消草稿。 [查看两张卡片、转交草稿和回执](preview/session-identity/README.zh-CN.md)

### 整理协作与队列

Claude Code 在写欢迎邮件，Codex 在检查注册表单。在 Canvas chat 输入「整理协作」。活动变化后，**Review changes** 只刷新提案，核对后再点 **Apply grouping**。[查看两张界面对照图](preview/organize/README.zh-CN.md)。

展开 **View members** 核对任务名。日志显示 quiet 无法证明任务已经完成。同名托管 Agent 可单独暂停和恢复队列。Codex 结果待核实时先查原会话，Canvas 不会自动重发。

<a href="preview/organize/README.zh-CN.md"><img src="preview/organize/workstreams-changed.png" width="350" alt="模拟会话的活动状态发生变化，界面提示重新查看方案。"></a>

### 回顾 0.40.0

从一份共享文件回到改过它的 Agent。在 **Next up** 分开安排设计和文案，让实现步骤等待两份回复。小枝也能提示排期冲突，建议先审哪个合并请求。派发和合并前均需核对。

[![模拟画布中，三条会话关联同一张图片，两条有改动，一条只提到它。](preview/images/canvas.png)](preview/README.zh-CN.md)

[六组图解](preview/README.zh-CN.md) · [12 个使用案例](USE_CASES.zh-CN.md) · [新版操作指南](USER_GUIDE.zh-CN.md)

### 0.41.0 · CSV 修复可以验收了吗？

本例需要在 Mac 上安装 Conductor。请使用 0.43.3 Apple 芯片版。

Codex 在正确的线程回复了，但还有一项测试失败。这个 macOS 本地 Conductor [验收图解](preview/review/README.zh-CN.md)展示如何核对回复、找出改动并查看下一次测试结果。

[![第一次测试有一项失败、一项跳过。返工后四项全部通过，由用户决定是否验收。](preview/review/images/review-flow-zh.png)](preview/review/README.zh-CN.md)

### 0.41.0 · 下一位 Agent 会看到什么？

两位 Agent 分头准备注册表单和欢迎邮件。第三位核对上线清单前，可以[先看要发给它的消息](preview/sharing/README.zh-CN.md)。所选的本机测试报告有失败项时，转交会暂缓。此例使用模拟回复。

[![先审阅并行任务的回复，再决定是否转交给核对清单的 Agent。最终验收单独进行。](preview/sharing/images/sharing-flow-zh.png)](preview/sharing/README.zh-CN.md)

</details>

## 开发者入口

[参与开发](../CONTRIBUTING.md) · [构建桌面版](BUILD.md) · [提交团队模板](../templates/README.zh-CN.md)

<details>
<summary>运行本地演示、源码构建与测试</summary>

### 本地演示

你可以直接[模拟一次交接](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#demo)，也可以[查看桌面端截图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#handoff)。要在本地体验完整的演示工作区，请用 Node.js 24 在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 `http://127.0.0.1:1420/`。选择 **studio/relay → Create task**，加入 **Release Engine** 下的 **main**，保存任务。刷新页面即可重置演示任务。也可以在同一个开发服务器上打开下列路径。

| 路径 | 可以体验的操作 |
| --- | --- |
| `/#welcome` | 用模拟数据查看首次启动提示。 |
| `/#next` | 审阅两个已完成的导出子任务。 |
| `/#planner` | 比较模拟用量受限前后的模型建议。 |
| `/#artifacts` | 选择 **canvas.png**，对照文件改动和文字提及。 |
| `/#tasks` | 点 **Next up**，查看为什么第三步要等前两份结果。 |
| `/#settings` | 选择 **Ollama → Suggest a model**，核对推荐选项。 |
| `/#chat` 或 `/#chat-zh` | 用英文或中文检查排期冲突。 |
| `/#merge` 或 `/#merge-zh` | 比较可以先审、有冲突和缺少审批的合并请求。 |

### 从源码运行

桌面端需要较新的稳定版 Rust、[当前系统的 Tauri 2 依赖](https://v2.tauri.app/start/prerequisites/)和 Tauri 2 CLI。如果跳过了演示，请先在仓库根目录运行 `npm ci`。启动桌面端前先停止浏览器演示服务器。桌面应用可以读取本机文件，测试时建议使用独立的系统账号。

```sh
# 未安装 Tauri CLI 时执行一次
cargo install tauri-cli --version '^2' --locked
npm run desktop
```

### 运行测试

```sh
npm test
npm run build
cargo test --release --locked --manifest-path src-tauri/Cargo.toml
npx playwright install chromium
npm run test:ui
```

在 Mac 上运行 `npm run package` 后，可在 `src-tauri/target/release/bundle/macos/` 找到应用。本地构建不会继承发布版的签名和公证。

[构建与第三方声明](BUILD.md) · [本地数据与索引限制](USER_GUIDE.zh-CN.md#本地数据) · [源码导航](USER_GUIDE.zh-CN.md#源码导航) · [参与贡献](../CONTRIBUTING.md)

</details>

## 开源致谢

感谢维护这些开源项目的每一位贡献者。下表列出全部 40 个直接依赖包，涉及 31 个上游项目。[完整依赖与版本](DEPENDENCIES.md) 还列出了间接依赖和各平台专用库。

<details>
<summary>查看开源项目、维护者与许可说明</summary>

| 用途 | 上游项目与依赖包 |
| --- | --- |
| 画布与交互 | [React Flow (@xyflow/react, @xyflow/system)](https://github.com/xyflow/xyflow) · [@dagrejs/graphlib](https://github.com/dagrejs/graphlib) · [rbush](https://github.com/mourner/rbush) · [d3-drag](https://github.com/d3/d3-drag) · [d3-selection](https://github.com/d3/d3-selection) |
| 界面、图标和报告 | [React (react, react-dom)](https://github.com/react/react) · [Lucide (lucide-react)](https://github.com/lucide-icons/lucide) · [markdown-to-jsx](https://github.com/quantizor/markdown-to-jsx) |
| 本机工作区便签 | [idb-keyval](https://github.com/jakearchibald/idb-keyval) |
| 日期与排期 | [Croner (croner)](https://github.com/Hexagon/croner) · [rrule](https://github.com/jkbrzt/rrule) · [date-fns](https://github.com/date-fns/date-fns) · [chrono](https://github.com/chronotope/chrono) |
| 模型选择 | [BlockRun router-core (@blockrun/router-core)](https://github.com/BlockRunAI/router-core) |
| 桌面与系统集成 | [Tauri (@tauri-apps/api, tauri, tauri-build)](https://github.com/tauri-apps/tauri) · [libc](https://github.com/rust-lang/libc) · [plist](https://github.com/ebarnard/rust-plist) · [cc](https://github.com/rust-lang/cc-rs) |
| 本地存储与标识 | [rusqlite](https://github.com/rusqlite/rusqlite) · [uuid](https://github.com/uuid-rs/uuid) · [RustCrypto (sha2)](https://github.com/RustCrypto/hashes) |
| 配置和数据格式 | [serde](https://github.com/serde-rs/serde) · [serde_json](https://github.com/serde-rs/json) · [serde-saphyr](https://github.com/bourumir-wyngs/serde-saphyr) · [jsonc-parser](https://github.com/dprint/jsonc-parser) · [toml, toml_edit](https://github.com/toml-rs/toml) |
| 构建、类型与测试 | [vite](https://github.com/vitejs/vite) · [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) · [TypeScript (typescript)](https://github.com/microsoft/TypeScript) · [DefinitelyTyped (@types/d3-drag, @types/d3-selection, @types/rbush, @types/react, @types/react-dom)](https://github.com/DefinitelyTyped/DefinitelyTyped) · [Playwright (@playwright/test)](https://github.com/microsoft/playwright) |

**引用的代码与数据** · [Vercel Skills](https://github.com/vercel-labs/skills) 技能目录 · [Switchboard](https://github.com/ruban-24/switchboard) 路由规则 · [Models.dev](https://github.com/anomalyco/models.dev) 参考价格。

[Armadra](https://github.com/AMA-Link/Armadra)、[Synapse](https://github.com/VishiATChoudhary/synapse) 和 [Showagent](https://github.com/aytzey/showagent) 分别启发了画布、会话关联和对话交接设计。感谢各项目的维护者。

**平台组件和许可** · [SQLite](https://www.sqlite.org/copyright.html) · [Rust](RUST_STANDARD_LIBRARY_NOTICES.html) · [WebView2](webview2/NOTICE.txt) · [GStreamer](gstreamer/) · [NOTICE](../NOTICE) · [第三方许可](THIRD_PARTY_NOTICES.txt)

</details>

<details>
<summary>后续规划</summary>

### 后续方向

我们正在研究如何让团队在中断后从上一个已核实的步骤恢复，并计划用每项验收通过的任务所需的时间、费用和返工次数衡量效果。由你决定谁来接收、能看到哪些内容。

</details>

[反馈邮箱](mailto:jamestianyuzhou@gmail.com) · [Discord](https://discord.gg/HWZ74q8RAe) · [私下报告安全问题](../SECURITY.md)

项目原创部分按 [Apache-2.0](../LICENSE) 发布，外部依赖及改编材料保留各自许可。[署名](../NOTICE)
