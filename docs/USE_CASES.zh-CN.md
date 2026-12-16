# Agent Canvas 的 12 个使用案例

**[云端会话 →](cloud-sessions/README.zh-CN.md)** 把 Claude 或 Codex 的链接按项目放在一起，给追问选一个上级线程。需要回复时再打开原对话。

**0.42.19 EA1** · 在 Chat 中展开执行进度和服务商提供的思考摘要。

**验收网页预览** · Agent 说可以验收了。先核对它提到的布局和实际读取的文件，再用手机和平板分别打开页面。 [查看示例对话](preview/steps/README.zh-CN.md)

网页组和测试组各有一张「发布清单」。选中两张卡片，把两边的发现一起交给设计组。 **0.42.19 EA1** · 用任务标题或原名查找子 Agent。点「多选」选中几个会话，再点「交接（合并上下文）」核对摘录，预览完整消息后确认。 [**查看四步图解、队列控制和归档恢复 →**](multi-select/README.zh-CN.md)

**核对结账页发布进度** · **0.42.19 EA1** · 打开「当前概况」查看哪个会话需要你，再从「协作时间线」查到等待或交接的依据。 [**查看结账页上线示例 →**](collaboration/README.zh-CN.md)

## 另开分支，还是交给已有的 Agent？

**0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。**

右键点击 Agent，或者打开详情。想单独试一个方案，选 **Branch**，检查起始背景和文件位置。创建时不发送消息，点 **Start** 才把背景随第一条消息发出。想让已有的 Agent 接着做，选 **Hand off**，点选接收方并复核。

模拟数据。分支保留在当前窗口，长对话可能只带入摘录。选择 **View source** 返回原对话。

[查看三步图解](branches/README.zh-CN.md) · [在官网放大查看](https://canvas.playrill.app/zh.html#branches)

**0.42.19 EA1 · [找回 Agent 回复里的截图](preview/artifact-paths/README.zh-CN.md)** · [路径示意图](https://canvas.playrill.app/zh.html#artifact-paths)

目录多写了一层、同一行省略了截图目录，或只写了编号范围的末尾？选择 **Rescan outputs** 重新扫描。Canvas 先核对原路径，无法确认就跳过，已有收藏保持不变。

[English](USE_CASES.md) · [启动演示](README.zh-CN.md#本地演示) · [图解](preview/README.zh-CN.md) · [使用指南](USER_GUIDE.zh-CN.md)

**0.42.19 · 抢先体验版 1 · [最后一笔订单是 850 还是 900？](preview/last-order/README.zh-CN.md)**

两行数据颠倒后仍然是两行。试试用示例简报找出末笔订单错误。 0.42.19 EA1 已提供这些功能。Conductor 集成限 Mac。

**[所有工作区，按项目归组](preview/workbenches/README.zh-CN.md)** · 哪个工作区还在等回复？沿「日常」找到旅行安排分支，再看看独立的 Codex 入口。 [切换两种视图](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#workbenches)

**不登录就能试。** 启动当前源码演示，打开 **Canvas chat**，粘贴第一个例子。浏览器使用虚构的任务和模拟回复，刷新后重置。想直接进入某个场景，可以在本地服务地址后加上示例路径，用新标签页打开。

**0.40.0 使用示例**　0.42.19 EA1 · 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。本地 Conductor 需要 macOS。实际派发可能产生费用。

Claude Code 在写欢迎邮件，Codex 在检查注册表单。在 Canvas chat 输入「整理协作」。活动变化后，**Review changes** 只刷新提案，核对后再点 **Apply grouping**。[查看两张界面对照图](preview/organize/README.zh-CN.md)。

**消息转交 · 我转交的是这次的问题吗？** 上次在聊账单，这次要测试过期的注册链接。在 **Forward** 里只选最新问题。发现发错了就查看实时回执。排队中的消息可以单独撤回，已提交的任务可以请求在本机停止，远端仍可能继续执行。[对照两种回执](preview/forwarding/README.zh-CN.md)

**0.41.1 · 哪个 Agent 在等你回答？** Claude Code 和 Codex 可能使用相同的会话编号。旧版打开一个节点时，可能显示另一个会话的文字。0.41.1 会在显示问题和准备转交摘录时核对来源。使用旧版时，发送前请回原会话逐条核对摘录和接收方。内容不符就取消草稿。 [查看两张卡片、转交草稿和回执](preview/session-identity/README.zh-CN.md)

## 美股早报

**Canvas chat** · 演示路径 `/#chat-zh` · Mac [重复任务](preview/README.zh-CN.md)

> 每天早上分析美股市场，整理新闻、技术指标，然后生成报告。

1. 确认频率为 **每天**，建议时间为设备所在时区的 **08:00**。“每天”包含周末。只需要工作日时，可改为 **周一至周五**。这两种排期都不会自动排除休市日。
2. 在演示里把时间改为 **09:00**，看看有哪些任务在附近启动，例如 **Daily build report**。改回 **08:00** 后，提示会消失。Canvas 比较未来七天内已知任务的启动时间，相差五分钟以内就会提示。耗时较长的任务仍可能重叠。
3. 展开 **高级选项 → 验收标准**，填入“核对日期和来源，标出缺失的数据”。点 **设定提醒** 才会保存。点 **取消** 可以退出。
4. 想马上试一遍，可以点 **立即开始**。等到排期时间，也可以点铃铛里的 **Playbook due**，再点 **Create task**（创建任务）。从自己的数据源收集当天资料，完成报告后用 **Add deliverable** 关联文件。
5. 在 **Edit task → Task status** 选择 **Complete**，点 **Save task**。从铃铛打开 **Review result**，对照标准检查报告，再选 **Accept result**（验收通过）或 **Request changes**（需要修改）。本次处理完或跳过后，下一次才能开始。

!演示中把时间改到 09:00 后，出现了相近的构建排期

**哪些步骤可以自动完成？** 默认只在 Canvas 内提醒。单独开启本机 Ollama 起草后，模型根据目标和验收标准生成文本，无法获取实时新闻、行情或技术指标。请保持 Canvas 运行。Mac 可开启关闭窗口后继续运行排期。完全退出会停止调度。点 **Pause**（暂停）后，这项排期不会再自动启动。

**想在手机上收到提醒？** 在 Settings → General → Telegram & Discord 向自己的接收端发送测试消息。亲自确认收到后，按需勾选到点提醒、结果待审和验收通知，再点 **Received · Enable**。通知不含报告正文，是否送达以接收设备为准。

[如何识别时间](../src/playbookTime.ts) · Croner 排期计算和检查 · [浏览器测试](../tests/playbooks.spec.ts)

## 排期冲突

**演示或 Mac** · 两个构建任务差不多同时启动。在 **Canvas chat** 先问 `帮我分类定时任务`，再问 `第一类有哪些`。核对名称和来源，打开 **Schedules → Review** 对比任务目标，在 **Suggested change** 预览错峰方案。启动时间相近的任务可能各有用途。

**如何确认**　先检查调整后的时间。支持改期的 Mac 任务需要确认后才会写入。回原应用核对下次执行时间。在聊天中隐藏分类只会改变当前视图。

## 网站上线

**演示或 Mac** · 在 **Canvas chat** 输入 `帮我创建任务 发布网站，目标：交付首页`。检查名称、目标和分支，点 **Save task**。点 **Add deliverable**，演示里输入 `/demo/site/landing.tsx`，Mac 上可选择自己的文件，再点 **Link deliverable**。

**如何确认**　在 **Tasks** 搜索 `landing`，应能找到发布网站任务，文件显示为交付物。手动关联不会计入 Agent 的实际活动。

**[0.42.19 · 抢先体验 · 导出结果是谁核对的？](preview/reports/README.zh-CN.md)** 母 Agent 关联 4 项成果。切换到子 Agent，核对两种屏幕尺寸的结果，打开 `review.md`。 0.42.19 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。

## 并行分工

**演示或 Mac** · 把项目目标设为“创建一个徒步俱乐部首页，包括路线指南和会员注册表单”。英文示例为 “Build a landing page for a hiking club with a trail guide and a member sign-up form.” 打开 Plan subtasks，逐项核对指令、接收方和验收标准，再点 **Assign**。

**如何确认**　设计和文案可以同时开始，实现步骤要等两份回复到齐。逐项检查回复。缺少注册表单时点 **Needs work**，查看实际页面后再把项目标为完成。

**0.41.0**　第三位 Agent 开始前，先核对它会收到什么。用[注册表单和欢迎邮件](preview/sharing/README.zh-CN.md)试试在转交前检查一份本机测试报告。

## 模型选择

**演示或 Mac** · 想修复排序错误时，打开 **Settings → New agent → Plan a task**。写下“修复这个例子里的排序错误”，附一组简短的输入和预期结果。在 **Planning priority** 比较 **Lower cost** 和 **Faster replies**。如果示例只能留在本机，检查模型前先选 **Local only**。

**如何确认**　启动前核对账号、模型和支持的思考深度。任务规划会考虑 Codex、Claude Code 和符合条件的本机 Ollama 模型。同类任务至少有两个候选方案各积累三条可比评价后，反馈才会参与排序，顺序可能不变。更新的源码还可在选定的客户端内推荐模型。仅有启动配置无法确认是否支持自动选模。

## 等待中的任务

**演示** `/#next` · 打开 **Next up → Sessions**，找到 **Design release exports**。两个子 Agent 已标为完成。点 **Open source** 查看原消息，再决定是否分派下一步。Mac 上有实时提问时，可打开 Questions，核对接收方后点 **Reply**。权限请求需要单独复核。

**如何确认**　到接收会话检查后续回答。如果用了 Assign，沿转发连线核对回执。投递状态不明时，先查接收端再决定是否重试。

## 额度耗尽

**Mac 和本地 Conductor** · Claude Code 刚写完 CSV 导出就中断了。确认原会话停止后，选 **Hand off → Codex CLI → Check tools**。检查是否缺少 `issues` MCP 服务，或 `release-notes` 技能版本有差异。先核对工具对比和当前 Git 分支及提交。

- 只发简报可选 **Another chat**。需要完整上下文时，确认目标有权读取会话后再点 Import into Codex。选 **Review next turn**，核对账号、工作区和线程后再发送。
- Canvas 托管的 Agent 需要换账号时，选 Continue elsewhere。原会话保留草稿。核对新会话实际会收到的文本。

**如何确认**　可以先发“请检查已有的 CSV 导出功能，指出第一项缺失的检查并说明验证方法”。核对接收方的回复和导出文件。导入会创建线程，实际发送还需单独批准。

**0.41.0**　再加一个要求，去掉 CSV 标签两端多余的空格，同时保留引号内的空格。[看看为什么回复匹配后还要做测试](preview/review/README.zh-CN.md)。

## 共享产物

**演示** `/#artifacts` · 在 **Artifacts** 里选 **canvas.png**，查看关联的 Agent，再用 **Paths → Artifacts** 筛选路径。常看的站点可以点 **Keep in library**。在 Mac 上可用 Open in Canvas 打开，修改后刷新。

**如何确认**　检查哪些 Agent 有[文件改动记录](USER_GUIDE.zh-CN.md#共享文件和网站)，哪些只是在回复里提到了图片。要确认网站已发布，仍需打开实际部署地址核对。

## 文件恢复

**Mac** · 发布用的技能意外变了。在 Settings → Extensions → Compare only 对照来源。对于保存过的技能或记忆文件，打开 **Agent files → History**。文件已删除时，选 **File type → Deleted**，核对内容后选 **Restore as new revision**。

**如何确认**　重新检查文件正文和配套脚本。代码丢失时，先停下其他写入操作，在 **Artifacts → Code → Git history** 比较已保存的版本。没有留下历史版本的文件可能无法恢复。

## 合并顺序

**演示** · 演示路径 `/#merge` · 在聊天中问小枝 `哪些分支可以合并？`，点 **查看合并顺序**，也可直接打开示例分支图。PR #42 的目标是 #41 所在的分支。核对 #42 的冲突和 #41 的审查建议。

**如何确认**　在 GitHub 上核对目标分支、源提交、审批和必需检查。小枝每次建议先看一项，每次合并都要单独确认。

## 远程任务演练

用演示里的 **Remote tasks → Auto plan** 输入“今晚完成这个项目，尽量降低费用”。点 **Review plan**，逐项核对指令、设备和预计费用。检查模拟结果有没有覆盖目标。标准桌面版不包含远程派发服务，演练不会在其他设备上执行命令，也没有开放手机端下载。

## 换电脑时核对偏好

分别打开 `/#welcome` 和 `/#profile`。先选 **Review setup** 核对检测到的工具，再通过 **Set preferences** 选择较低成本，或选择 **Skip**。演示账号只用于理解流程。公开桌面版偏好保存在本机，换机后请核对本地设置。
