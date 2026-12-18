# Agent Canvas 使用指南
**用模拟数据试一遍。** [30 笔订单，只导出 29 行，能发版吗？](https://canvas.playrill.app/release-check-zh.html?utm_source=github) · [每单广告费更低，为什么反而亏了？](https://canvas.playrill.app/shop-daily-zh.html?utm_source=github) 网页上可以直接体验。想试跑时，再复制指令到已连接的聊天。

**[0.43.2 · 测试过了，测的是这次提交吗？](review-evidence/README.zh-CN.md)** 给等待箭头加上报告要求，直接看到「缺测试报告」或「版本不符」，点一下就能找到负责的任务。Mac 版还可以在 Conductor 交接时分别记录原有默认值和新增例外。


**[运行团队、锁定版本与定时重跑](team-runs/README.zh-CN.md)** · 用四个角色研究 Alphabet。查看每位助手会拿到哪些资料，确认后再运行。

**[云端会话 →](cloud-sessions/README.zh-CN.md)** 把 Claude 或 Codex 的链接按项目放在一起，给追问选一个上级线程。需要回复时再打开原对话。

**[团队模板库](https://canvas.playrill.app/templates-zh.html)** · 选案例、看分工，复制简报到 **Next up → Projects**。[试试 AI 美股研究团队](https://canvas.playrill.app/templates-zh.html#canvas/equity-lab) · [通过 PR 投稿自己的模板](../templates/README.zh-CN.md) · [Opus 规划，Astra 分工](https://canvas.playrill.app/templates-zh.html#canvas/opus-astra)（手动选模型）

**[短视频开头预审 · 前 2 秒](https://canvas.playrill.app/templates-zh.html#canvas/opening-review)** · 原片和三个新开头，哪一个值得保留？先盲看，再用真实留存核对。0.42.20 EA1 请下载并导入 JSON，片段和后台数据由你提供。

**[一个做，一个审](https://canvas.playrill.app/templates-zh.html#canvas/dual-review)** · 一份去重结果没有重复项，却改了顺序。你会让它通过吗？先在浏览器里试做，再把两步简报粘到桌面版。 [0.42.19 EA1 图解 · 在 Canvas Chat 组队和添加监督者](preview/reviewer/README.zh-CN.md)

**0.42.19 EA1** · 在 Chat 中展开执行进度和服务商提供的思考摘要。

选中一个 Agent 或子 Agent，打开右侧 **Chat**。展开答复上方的「思考摘要」，查看手机和平板布局检查，以及中间的一条进度。再单独展开 **1 tool call**，看看它读了哪个文件。 [对照五种界面](preview/steps/README.zh-CN.md)

**[交接（合并上下文）](multi-select/README.zh-CN.md#combine)** · 选中至少两个来源时显示新名称。逐段核对摘录，确认后交给一个接收方。只选一个时仍叫「交接」。

**0.42.19 EA1** · 用任务标题或原名查找子 Agent。点「多选」选中几个会话，再点「交接（合并上下文）」核对摘录，预览完整消息后确认。 [**查看四步图解、队列控制和归档恢复 →**](multi-select/README.zh-CN.md)

**0.42.19 EA1** · 打开「当前概况」查看哪个会话需要你，再从「协作时间线」查到等待或交接的依据。 [**查看结账页上线示例 →**](collaboration/README.zh-CN.md)

## 新手指引

[逐张查看七张完整截图](quick-start/README.zh-CN.md) · **[在浏览器中体验七步指引](https://canvas.playrill.app/quick-start-zh.html)** · [English](https://canvas.playrill.app/quick-start.html)

发布前，团队要核对 12 份 CSV 文件。文件都通过了检查，但默认导出格式还没定。点每页的示意图查看结果，用「下一步」「上一步」、圆点或方向键翻页，随时可以切换中英文。点「跳过」或「完成」后都可以重新体验。

手机和电脑都能用，免安装、免登录。会话和文件都是模拟数据，不会发送消息、修改排期或消耗模型额度。

| 步骤 | 动手试试 |
| --- | --- |
| [1 · Chat 和 Artifacts](https://canvas.playrill.app/quick-start-zh.html) | 点 Codex 会话卡片，在 **Chat** 读最新回复，在 **Artifacts** 找关联文件。 |
| [2 · Message](https://canvas.playrill.app/quick-start-zh.html#step-2) | 追问当前 Codex 还要检查什么。示例回复会区分已经通过的 12 份文件和待定的默认格式。 |
| [3 · Canvas chat](https://canvas.playrill.app/quick-start-zh.html#step-3) | 给整个团队一个目标，预览分工。Codex 核对文件，Claude Code 复核结果。 |
| [4 · Next up](https://canvas.playrill.app/quick-start-zh.html#step-4) | 打开待复核项，先读最新回复，再决定是否继续派活。 |
| [5 · Wait](https://canvas.playrill.app/quick-start-zh.html#step-5) | 点箭头查看证据。发布检查曾请求等待导出设计，是否仍在等要回原对话确认。 |
| [6 · Hand off](https://canvas.playrill.app/quick-start-zh.html#step-6) | 保留「默认使用 CSV」「验证全部 12 份文件」，去掉无关的图标修改要求。核对接收方和交接全文。 |
| [7 · Schedules](https://canvas.playrill.app/quick-start-zh.html#step-7) | 在 **Calendar** 查看上午 9 点同时启动的两项任务，到 **Review** 判断是否冲突。 |

[![开发版模拟示例。Claude Code 向 Codex 交接 CSV 验证任务，排除了无关的图标调整。](quick-start/handoff-zh.png)](https://canvas.playrill.app/quick-start-zh.html#step-6)

*第 6 步，桌面开发版截图，使用模拟数据。点图直接体验交接预览。*

**桌面版适用范围** · 当前安装包尚未包含应用内指引。在开发版中，新用户首次打开主窗口时会看到指引，也可以从 **Settings → General → 新手指引** 重看。使用当前下载版请看[首次启动](#首次启动)。

## 另开分支，还是交给已有的 Agent？

**0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。**

右键点击 Agent，或者打开详情。想单独试一个方案，选 **Branch**，检查起始背景和文件位置。创建时不发送消息，点 **Start** 才把背景随第一条消息发出。想让已有的 Agent 接着做，选 **Hand off**，点选接收方并复核。

[![Web 工作区里 Codex 节点的分支和交接菜单](branches/node-menu.png)](branches/README.zh-CN.md)

模拟数据。分支保留在当前窗口，长对话可能只带入摘录。选择 **View source** 返回原对话。

[查看三步图解](branches/README.zh-CN.md) · [在官网放大查看](https://canvas.playrill.app/zh.html#branches)

<!-- workspace-preview -->
**0.42.19 EA1 · [先处理哪个工作区？](preview/workspace/README.zh-CN.md)** · [查看配图](https://canvas.playrill.app/zh.html#workspace-preview)

区分同名的 Codex 主对话和侧对话，给工作区分组、核对 Token 统计范围，选择交给下一个 Agent 的早期决定和文件位置。0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。示例使用模拟数据。

**0.42.19 EA1 · [找回 Agent 回复里的截图](preview/artifact-paths/README.zh-CN.md)** · [路径示意图](https://canvas.playrill.app/zh.html#artifact-paths)

目录多写了一层、同一行省略了截图目录，或只写了编号范围的末尾？选择 **Rescan outputs** 重新扫描。Canvas 先核对原路径，无法确认就跳过，已有收藏保持不变。

[中文首页](README.zh-CN.md) · [English](USER_GUIDE.md) · [Harness 与 Agent 清单](HARNESSES.zh-CN.md) · [安装](INSTALL.zh-CN.md) · [隐私](PRIVACY.md) · [构建](BUILD.md)

**0.42.19 · 抢先体验版 1 · [最后一笔订单是 850 还是 900？](preview/last-order/README.zh-CN.md)**

核对技能文件，选择验收规则，检查简报后再发送。 0.42.19 EA1 已提供这些功能。Conductor 集成限 Mac。

**[8 篇实战教程](tutorials/README.zh-CN.md)** · [社区讨论](https://github.com/tianyurx/agent-canvas/discussions) · [提问](https://github.com/tianyurx/agent-canvas/discussions/categories/q-a)

**抢先体验版** · 可以在浏览器里[跟进一次模拟发布](#跟进一次发布)，也可以在桌面端[查找自己的会话](#查找会话)。浏览器演示使用模拟数据，发送操作也会模拟。桌面端的真实客户端可能把上下文发给服务商并产生费用。

**[0.42.19 · 抢先体验 · 导出结果是谁核对的？](preview/reports/README.zh-CN.md)** 母 Agent 关联 4 项成果。切换到子 Agent，核对两种屏幕尺寸的结果，打开 `review.md`。 在 **Chat** 阅读最新回复，遇到失败可展开工具组，或用 **Activity → Tools only** 筛选。**Copy** 保留 Markdown 原文。记录超过 2 MiB 或有内容缺失时，请回原应用核对。 0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

**查看引用文件** · **Chat** 和 **Next up** 里的 Codex 文件引用会显示为文件名。点文件名可查看或复制路径，Canvas 不会读取文件。展开 **Memory sources** 可查看引用位置和说明。默认点 **Copy** 保留正文与文件名，省略已识别的引用标记。点 **Original** 可查看并复制带路径和来源记录的原文，点 **Formatted** 返回。代码示例和不完整的标记仍保留在正文中。

**阅读自己的消息** · **Chat** 里的 **You** 支持 Markdown。能识别的 Conductor 附件会显示在正文下方。默认点 **Copy** 复制正文 Markdown。点 **Original** 可查看和复制带附件说明和路径的记录，点 **Formatted** 返回。超过 6,000 字符的用户消息请回原应用核对。

**只转交本轮问答** · 可选取最新问题和对应答复。来源变动时先复核草稿。通过实时回执可以单独撤回排队消息，或请求在本机停止已提交的这一轮。远端可能仍在执行。 [对照两种回执](preview/forwarding/README.zh-CN.md)

Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64 均已在 0.42.19 EA1 中提供此功能。

**设置反馈 · 0.42.19**　两个 Agent 都改了同一个网页，想并排看看差异？在 **Settings → Feedback** 写下建议，点 **Copy draft**，再到 GitHub 粘贴、检查并决定是否发布。打开链接不会发送草稿。[看示意图或直接反馈](preview/feedback/README.zh-CN.md)

## 在 Canvas chat 创建主任务

在底部输入框或 **Canvas chat** 问「你能创建task么」，可以先起个名字。也可以直接说「找个搭档帮我整理展览清单」。核对任务名、目标和主 Agent。展开草稿提示可查看原话，分支可以以后再关联。

- **创建并对话** 会保存任务并打开右侧对话。任务名和目标先填入草稿，核对账号、模型和内容后点 **Start** 才会发给选中的客户端，可能产生模型费用。
- **仅保存任务** 会先建任务卡。连接客户端后可从任务页点 **Main agent** 发起对话。同一窗口内点 **Continue chat** 可以接着聊，未发送的草稿也会保留。桌面端任务保存在本机，刷新或关闭窗口后需要重新建对话。
- 桌面端优先用本机 Ollama Agent 理解本条消息。在 Canvas chat 的自动修复菜单可关闭本次对话的解析。没有合适的本地模型时，可用「创建任务」或任务按钮。浏览器演示使用本地指令和模拟对话。

## 所有工作区，按项目归组

找到绿色工作台，点右上角数字就能原地展开工作区，点卡片主体进入完整分支。独立会话仍有自己的入口。 搜索或筛选时仍能看到所属项目。连线表示归属，消息记录请到 Interactions 核对。

[所有工作区，按项目归组](preview/workbenches/README.zh-CN.md) · [切换两种视图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#workbenches)

在 **Next up** 中先看回复和共享成果，再决定是否分配任务。分配前先核对摘录。**Sort nodes** 可以使用七天内的本地打开记录。**Edit canvas name** 可设置本地别名，也可选用 Ollama 建议。

**Mac 实验性直发**需要系统辅助功能权限和经核验、空闲的本地 Conductor 主会话。点击发送可产生真实消息和费用。Canvas 优先复用目标会话，必要时请求在后台打开。Conductor 仍可能短暂切到前台。选择 **Open chat** 会主动打开 Conductor。选择 **Use drafts only** 保持手动发送。结果不明确时先到原会话核实。[隐私与权限](PRIVACY.md)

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

## 工作区便签

选中工作区，打开 **便签**，分栏记录决定、待办和待验证项。保存后侧栏只显示便签图标。清空三栏再保存即可删除。便签留在本机应用存储中，不写入项目 Git。清除应用数据会删除便签，共用同一本机应用配置的人也能看到。

默认不向模型提供便签。需要交接时，点击 **交接**，选中 B，展开 **工作区便签**，逐栏勾选后预览完整消息。取消或改选 B 会清空勾选。如果已选内容发生变化，需要重新预览。

## 向多个工作区共享计划

1. 选中 Conductor 工作区，点击 **共享计划**，粘贴摘录或 **载入 plan.md**。读取工作区根目录的当前文件，包含未提交的改动。仅接受 256 KiB 以内的普通 UTF-8 文件。整条消息超过 8,000 字符时，请先删减。
2. 勾选其他工作区的空闲会话，点击 **预览交接**，逐个核对会话、目标分支和完整原文。只发送文字，接收方无需访问源文件。
3. **确认发送** 使用 macOS 上的 Conductor 直发，可能消耗每个接收方的模型额度。每次发送前都会复核来源文件和待发目标。发生变化需重新预览，先前已发出的消息仍然保留。**已发送** 仅表示消息已出现在目标会话，执行结果需另行核对。
4. 本机会记录摘要，阻止同一目标重复收到同一条消息。回执不确定时请先查看原会话，Canvas 不会自动重发。关闭窗口前请复制需要保留的未发摘录。

## 按项目限制模型

在项目身份明确的工作区中打开 **模型限制**，勾选限制，选择服务商，填写准确的模型 ID 或本机标签。逐项点击 **允许**，最后 **保存限制**。空列表会拦截全部模型。点击 **已限制模型** 可修改或停用。同一仓库的工作区共用设置，仅名称相同的项目不会共用。

Canvas 会按所有相关项目的许可检查实际选出的模型，转交、切换账户和队列开始执行时也会核对。可使用近期核实且身份匹配的 Codex 或 Claude 账户，也可用本机 Ollama 对话模型。默认模型不明确、账户无法核实、目标不受支持或外部交接无法核实时，消息保留为草稿。启用限制后，无法归属到具体项目的全局模型请求也会暂停。重试前请核对草稿、项目、服务商、模型和登录状态。

限制仅覆盖本设备上经 Canvas 界面发起的模型请求与交接。已在执行的请求、外部客户端、独立命令行、手动复制粘贴、登录检查和其他设备不受控制。需要组织级强制限制时，还需配置服务商侧的权限。

## 找到 Codex 主对话

> 0.42.19 EA1 · [三条对话同名，哪一条正在工作？](preview/workspace/README.zh-CN.md)

两个 Codex 节点可能同名。标有 **Side chat** 的节点是单独的侧对话。选中后，点击 Chat 页签上方的 **View main chat**，就能在画布中定位对应的主对话。按钮同时显示主对话状态。两边的消息和草稿各自保留。如果缺少主对话或无法唯一确定，检查 **Standalone sessions** 筛选或回到原客户端查看。Canvas 不会按同名猜测。

空的侧对话还没有自己的消息。选 **Open in Codex** 可回原客户端继续聊。**New agent** 会带着草稿另开对话。

Codex 可能把长会话分成多个文件。如果这些文件属于同一条分段链，且本机索引确认了当前文件，Canvas 只显示一个会话并读取当前文件。更早的分段可回 Codex 查看。无法核实的重复记录继续隐藏。

## 查看不同平台的用量

> 0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

点击顶部 **Usage**，窄窗口下是仪表盘图标。选中单个会话，展开右侧 **Session details → Token usage**，点 **View platform usage** 也能打开用量总览。**Context** 表示该会话的上下文占用率，**Est.** 表示会话记录提供的估算费用。

- **Account limits** 分账号列出额度。点 **Refresh limits** 会通过已配置的命令行工具检查账号，可能连接服务商，不发送聊天请求。Codex 返回有效数据时，会显示各时间窗口的剩余比例和重置时间。五分钟后或窗口重置后请重新刷新。API 账号按量计费。Claude Code 未提供额度时，可在原工具中查看 **/usage**。
- **Tokens by platform** 按平台汇总本机当前索引中的主会话，跨账号统计，排除归档和子会话。点 **Refresh local** 只读取本机记录。要包含独立会话，请开启 **Filter → Standalone sessions**。
- **Session totals** 汇总有累计值的会话。对于没有累计值的会话，Canvas 最多补查 48 个受支持会话的最新一页，并检查可用的 Canvas 对话记录。**Latest pages only** 单列局部输入或输出，输入已包含报告的缓存读取。每项旁边标明覆盖的会话数。横线表示缺少数据，这些数字不能推算订阅余额或实际账单。

## 整理侧边栏

> 0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

工作区旁的脉冲、沙漏、红色叹号和空心圆分别表示运行、等待输入、出错和空闲。悬停可查看各状态数量。折叠后仍能看到需关注的数量。月亮表示近期安静，主任务仍由你手动标记完成。

1. 点击 **Workspaces → Organize**，输入名称并点 **Create group**。铅笔用于改名，侧栏组名可折叠或展开。
2. 在 **Whole projects** 选择整组项目的去向，以后新发现的工作区也会跟随。用单个工作区的下拉菜单可以单独换组，选 **Ungrouped** 可移出自定义组。重新选择整个项目的去向会覆盖例外，选 **Automatic** 恢复项目自动归属。
3. 拖动手柄或点击上下箭头调整组和组内工作区的顺序。勾选 **One list for ungrouped workspaces** 可跨项目自由排序，无需先建组。**Reset order** 恢复默认排序，保留分组。
4. 点击解散图标并确认 **Dissolve group** 后，组员回到所属项目的分组设置。布局只保存在本机 Canvas 中，任务、工作区归属、Conductor Sections、磁盘目录和 Git 分支均保留。

## 在画布上把任务交给另一个 Agent

> 0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

选中 A，展开右侧 **Session details** 或 **Subagent details**，点 **交接**（英文为 **Hand off**，Conductor 来源为 **Hand off on canvas**）。顶部会显示 A 的名字。可以切换工作区或展开分支，直接点接收方 B，或用键盘选中 B 后按回车。按 Esc 可取消。

1. 核对双方的名称、工具、工作区和 ID 尾号。**项目背景** 默认列出工作区、已知任务目标、A 的早期对话摘录和最近一轮。Canvas 在本机回看最多 32 页，读到累计 200 万字符的那一页也会停止。界面显示已查看的消息数。有节选时，可用 **查找早期消息** 搜索读到的背景，把遗漏的内容补入正文。切到 **仅最近一轮** 可单独编辑另一份草稿。
   - 在 **文件位置** 核对规划、成果、引用和附件。勾选的路径会以文字列出，相对路径会标明。列表中的手动书签和网址默认不勾选。列出路径不代表文件仍在或 B 有权访问。
   - 请一起检查正文里的来源目录和文件清单，删去不想分享的信息。整条消息含问题和格式在内上限为 8,000 字符。交接不上传文件，也不转授权限。
2. 填写给 B 的问题或下一步任务。留空时会请 B 简短确认，等你继续提问。点 **预览完整消息** 核对原文，再点 **确认交接**。直发会使用 B 的模型额度，随后打开 B 的聊天。能执行哪些操作取决于 B 的工具权限。子 Agent 只有报告时，可用选定的模型创建独立的 Canvas 对话，后续交接会回到该对话。
3. 如果只显示 **在 B 打开草稿**，需要在 B 核对草稿并使用可用的发送或复制选项。目标忙碌、已有草稿或会话发生变化时会暂停。投递结果不明时，请先核对原始会话，Canvas 不会自动重发。

独立客户端和 Conductor 沿用原有的桌面端发送检查。确认发出或收到回复后，当前窗口会显示连线，完成情况还要看 B 的回复。Canvas 管理的对话沿用托管转发记录。要追踪 Conductor 交接简报，仍可使用消息输入框旁的 **Hand off**。

## 打开原来的对话

在桌面版选中会话，点右侧 **Session details** 顶部的 **Open in Codex**、**Open in Claude** 或 **Open in Conductor**。折叠详情后也能点。标题旁的准星只在画布上定位节点。这两个操作都不会复制或发送草稿。

- Codex 按完整会话 ID 定位，包括有独立线程的子 Agent。Claude Code 需要能唯一匹配到一条未归档的 Claude 桌面会话。Mac 上由 Conductor 管理的会话在 Conductor 打开。子 Agent 没有独立窗口时，**Open parent in…** 指向父对话。具体用哪个窗口由原应用决定，打开后请核对会话。
- Mac 上的 **Open Antigravity**、**Open Antigravity IDE** 和 **Open VS Code** 只能打开对应应用。要找准确的会话记录，点 **Show in Finder**。其他桌面平台可以用 **Show log folder** 打开已索引记录所在的目录。Canvas 内创建的 Agent 用 **Focus chat** 回到输入框。
- 点按钮旁的小箭头，可以定位记录、复制会话 ID，部分命令行会话还可以选 **Copy resume command**。需要时请核对命令，回到原项目目录自行执行。Canvas 不会自动运行复制的命令。

## 跟没有独立会话的子 Agent 继续聊

选中子 Agent，即使状态是 **Done** 也能在右侧底部看到 **消息 · Canvas chat**。点开旁边的模型栏可以检查账号与模型。打开节点和输入草稿不会调用对话模型。没有可用模型时，连接客户端后点 **重新检测**。

1. 输入问题。需要上下文时点 **引用回复**，可以把最近一条可用回复的前 2,000 个字符加入草稿，发送前可修改。首轮只发送输入框内的内容，不自动附上父会话、原始日志或项目文件。
2. 点 **发送** 或按 Command / Control + 回车，Canvas 会自动创建关联对话并发出第一条消息。Codex 或 Claude Code 使用所选账号额度，可能产生费用。Ollama 使用本机模型。浏览器演示使用模拟回复。
3. 新回复显示在原报告下方。切回同一个子节点就能继续聊，也能点 **Canvas chat** 标题打开关联节点。两个入口共享草稿和最近已完成的对话。原报告保留。发送失败时请先查看状态，系统不会自动重试。

新对话在空目录中运行，仅在当前窗口保留，关闭或重新加载窗口后结束。首次发送前，如果有 **转到父对话**，点它只会带草稿去父会话核对，不会发送。

## 从工作台或工作区分配任务

打开项目工作台（Workbench）或选中工作区（Workspace），在右侧底部的 **Message · Canvas chat** 输入目标。工作台可以跨成员工作区分配，工作区只在本区内分配。这里的草稿与底部全局对话相互独立。

1. 展开模型栏，核对账户、模型和将要发送的内容。点 **分析** 或按回车才会请求一次分析，使用你选择的 Codex 或 Claude Code 账户额度，可能产生费用。也可选择本机 Ollama。Shift + 回车换行。
2. 输入包含本次要求、名称、分支、服务商和状态，不附带历史对话或文件内容。请检查名称中有无敏感信息。最多列出 24 个工作区和 32 个可用 Agent，在各工作区之间轮流选取最近的候选。提示「部分候选」时，可进入具体工作区。
3. 核对分工、假设和限制条件。一次最多建议 6 项。需要补充信息可点 **修改要求**，重新分析会另计用量。**准备全部草稿** 只在本地准备对话，不会启动执行。若其中一项无法准备，已准备的草稿会保留。
4. **打开草稿** 会进入已有对话。**创建并查看草稿** 会在指定父节点下新建 Canvas 子 Agent。没有可用候选时可在该工作区新建顶层 Agent。新 Agent 使用分析账户，在空目录中启动，不继承父节点聊天记录或工作区文件权限。核对每份草稿后再点 **Send** 或 **Start**，执行另计用量。

方案、草稿和新 Agent 只在当前窗口保留。已有草稿不会被覆盖，目标变化需重新核对。如果原分支消失，可到 **My agents** 找到新建的 Canvas Agent。分析失败后不会自动重试或切换服务商。浏览器演示使用模拟分工。

## 给独立 Agent 发消息

选中节点，在右侧 **Session details** 底部的 **Message** 输入消息。同一窗口内切换节点会保留各自的草稿。回车换行，点 **Send** 或按 Command/Ctrl + 回车向原会话发起一轮对话。使用本机命令行客户端的默认账号，可能将上下文发给服务商并产生费用，请先核对账号。

- **0.42.20 源码** · 发送前核对模型、账号和执行模式。支持的 Codex、Claude Code 对话默认使用 Agent。Codex 可在项目沙箱中改文件和执行命令，Claude Code 可请求单次授权。仅检查文件选「只读」。Claude Code 的「聊天」模式关闭文件工具。0.42.19 的原会话仍分别使用只读沙箱和禁用工具模式。
- **Antigravity、Muse Code、Copilot CLI** 需要安装相应的命令行客户端，并支持通过 ACP 加载原会话。Antigravity App 和 IDE 还要核对客户端回放的最后一条用户消息。部分记录无法续接，已配置的工具可能运行。
- **Copy draft** 方便把草稿粘贴回原客户端，适用于 VS Code Chat、归档记录或缺少命令行客户端的情况。**New agent** 只把草稿带到新的独立对话，启动前请核对客户端和账号。子 Agent 可点 **Message parent** 到父会话核对，已有的草稿不会被覆盖。

写草稿期间会话有更新时，先核对最新消息。结果不确定时先到原客户端检查，Canvas 会保留草稿，不会自动重发。客户端返回的回复可能比本地记录先到。Conductor 和 Canvas 托管会话沿用原有发送方式。

## 查找会话

按住 **More nodes** 或 **More workspaces** 卡片上的文字、数字或空白处即可单独拖动。单击、按回车或空格仍可展开下一页。当前视图会记住卡片位置，剩余数量变化时也会保留。点 **Layout** 可清除当前视图的所有手动位置。

Mac 上按 **⌘K**，Windows 和 Linux 上按 **Ctrl K**。展开工作区，选择会话或子 Agent 查看消息和工具活动。拖动画布背景可以平移，滚动可以缩放，点 **Fit** 可显示已展开的节点。

| 目标 | 操作 |
| --- | --- |
| 查找已有对话 | 打开 **Filter → Standalone sessions**。默认列出最近 48 小时内更新的最多 60 个根会话。查找较早的编辑器记录时，可尝试 **Older VS Code & Copilot**。 |
| 查看可用客户端 | 打开 **Settings → New agent → Harness inventory**，用命令名或服务商搜索。能读取日志、能找到命令、能够真正接收任务，三项需要分别确认。 |
| 查阅编辑器对话 | 搜索 VS Code Chat 或 GitHub Copilot CLI，选择可用的 **View recent sessions**。原编辑器仍然控制原对话。 |
| 启动新会话 | 选择已安装的客户端，或先规划任务。对于支持 Agent Client Protocol（ACP）的客户端，**Check protocol** 会启动命令并测试初始化。登录状态和实际任务需另行确认。 |

独立会话支持读取 Claude Code、Codex、Antigravity、Muse、VS Code Chat 和 Copilot CLI 的部分记录。仅凭最近更新时间，无法判断对应进程是否还在运行。[Windows 和 Ubuntu 安装测试](https://github.com/tianyurx/agent-canvas/actions/runs/49722432692)使用了六组模拟会话。实际读取范围取决于客户端版本和本地格式。

> 0.42.19 EA1 · [三条对话同名，哪一条正在工作？](preview/workspace/README.zh-CN.md)

顶部 **Working** 统计当前视图中的执行中 Agent，包含折叠分支。Conductor 提供自己的状态。独立 Codex 会话和原生子 Agent 依据近 90 秒的回合开始或执行记录判断。如果本机历史与日志末尾一致，并且同一回合仍在进行，静默时最多保留到最后一次执行记录后 5 分钟。完成、最终回复或中断会清除运行标记。

独立 Claude Code 会话需有唯一、有效的忙碌记录。Antigravity 需在日志末尾报告规划仍在运行，Copilot CLI 则需报告工具启动。这些信号在 90 秒后过期。**Recent** 和 **Quiet** 只说明日志新旧，不能推断任务完成。长时间没有新记录或客户端缺少运行信号时可能漏报，重试前请核对原会话。

## 跟进一次发布

下面的例子可以直接在[浏览器演示](README.zh-CN.md#本地演示)中操作。桌面端对应的工作台使用 Mac 上的本地 Conductor 项目数据。

1. 点击侧栏中的 **studio/relay**。这个工作台包含 `feat/session-graph` 和 `feat/export`。点 **Create task** 后，两个分支都已选中。
2. 给任务取名“发布评审”。搜索 `signal`，加入 **Release Engine** 下的 **main**，再点 **Save task**。现在一个主任务关联了两个项目。
3. 在 **Main tasks** 里选择新任务。从 **Review release checklist** 沿等待关系找到 **Design release exports**，点击连线查看原始事件。点 **Map** 可查看工作区之间的往来，点 **Session tree** 可回到会话视图。
4. 打开 **Next up**，选择 **Review child results**。负责导出的两个子 Agent 已完成工作。点 **Open source** 核对各自结果，再编辑分派说明。只在接收方需要时附上最近的对话。

主任务把现有分支放在一起查看。移除任务会保留原分支。桌面端在本地保存分组，浏览器演示刷新后重置。

## 共享文件和网站

当子 Agent 在 `.context` 下工作，回复中又提到相对图片路径时，Canvas 先检查原路径。遇到重复目录、同一行的截图命名模式或省略前缀的范围尾号，会核对具体文件，跳过无法核实的缩写。Canvas 不遍历文件夹，也不会改动已保存的路径。文件移动后，自动识别的条目可用 **Rescan outputs** 重新扫描，或用 **Save and edit links** 保存正确路径。已保存的书签可用 **Edit links** 修改。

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

本例需要在 Mac 上安装 Conductor。请使用 0.42.20 Apple 芯片版。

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
