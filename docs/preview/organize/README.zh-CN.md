# 先看变化，再决定怎么分组

[English](README.md) · [使用指南](../../USER_GUIDE.zh-CN.md) · [下载](https://canvas.playrill.app/zh.html#downloads)

Windows x64 和 Ubuntu 24.04 amd64 已发布 0.41.0 EA1。Mac 上的 0.41.0 功能仅供源码预览，Apple 芯片 Mac 仍提供已签名并公证的 0.17.0 EA2。

桌面版 0.41.0 · 抢先体验 · 模拟会话与客户端。Conductor 案例仅限安装了本机 Conductor 的 Mac。

*0.41.0 · 浏览器实拍，使用模拟的 Claude Code 和 Codex 会话*

Claude Code 正在写欢迎邮件，Codex 正在检查注册表单。你在 **Canvas chat** 里输入「整理协作」。查看方案时，本地活动状态变了。两个会话都还在，Canvas 提醒你重新核对分组。

1. 点击 **Review changes（重新查看方案）** 只会刷新提案。原方案把两个会话都列在 **Independent work（独立工作）** 下。

   ![两个会话都标为 recent，重新查看方案按钮上方提示活动状态已变化。](workstreams-changed.png)

2. 展开 **View members（查看成员）**。同样两个任务现在归入 **Other threads（其他会话）**。**Quiet** 只表示本地日志近期没有更新。要确认任务是否完成，请回原工具查看。

   ![两个会话都标为 quiet，应用分组按钮已可用。](workstreams-updated.png)

3. 确认后单独点击 **Apply grouping（应用分组）**，或点 **Back（返回）** 保持原样。应用后可以用 **Undo（撤销）** 恢复原视图。本例只改变当前窗口的显示，不创建项目，也不向任何 Agent 发送指令。

## 消息撤回后，哪条线会消失？

在 Mac 的本机 Conductor 里，两个都叫 **Review** 的会话属于同一个项目。Conductor 将消息标为已撤回后，重新扫描会移除这条消息的连线，两个分支仍在同一工作台。下图对照两次扫描的结果。测试没有在 Canvas 中撤回消息，也没有测量实时刷新速度。

| 扫描结果 | 撤回前 | 撤回后重新扫描 |
| --- | --- | --- |
| 项目关系 | 项目 → main，项目 → review | 项目 → main，项目 → review |
| 消息记录 | Review（Claude）⇢ Review（Codex） | 消息连线消失 |

## 暂停一个队列，停止另一个任务

以下操作只适用于由 Canvas 托管的 Agent。两个 Agent 同名时，先核对卡片上的任务。暂停第一个队列，当前任务继续，后续任务等待。停止第二个 Agent 的当前任务，再核对发送状态。看到 **Stopped before sending a prompt** 才能确认这条提示词在发送前已被拦下。仅凭本地停止，无法确认远端执行或计费已经结束。准备好后，分别点击 **Resume queue（恢复队列）**。后续任务只继承已确认的回复。

![模拟托管界面显示提示词在发送前已被拦下，另有一个任务排队，队列可恢复。](managed-stop-queue.png)

## 找不到回执怎么办？

如果分配前已开启本地回执保存，历史记录发生变化时，待发送的转交可能会暂停。先到原会话核实。**Retry save** 只重试保存记录。重新开启保存仅对之后的任务生效，无法恢复已清空的历史。延迟回复仍可能出现在当前窗口。

## 把 Claude Code 会话导入 Codex 前

Canvas 会检查整份记录标明的会话和工作目录。发现混入其他会话时，可以改选接收方，手写一份简报。此时不会自动添加摘录。复制前请检查手动编辑的文字。

## 换了账号，刚才的消息发给 Codex 了吗？

**0.41.0 · 仅限 Mac 上的本机 Conductor 导入接续 · 模拟通知**

真实组织切换仍待验证。

你把 Claude Code 的对话导入 Codex，写好一句「还有哪些测试没跑？」，随后从工作账号切到了个人工作区。单独导入对话不会发送新消息。如果 Codex 报告账号或工作区发生变化，请查看 **Continue in Codex** 的提示。Canvas 不会自动重发。

### 未发送（Message not sent）

消息还没进入发送队列，Canvas 就已将它拦下。核对当前登录的账号和工作区，然后在 Codex 打开已导入的会话，无需重复导入。

![模拟账号变更后，Continue in Codex 显示 Message not sent，提示核对登录账号。](codex-account-unsent.png)

### 结果待核实（Outcome unconfirmed）

Codex 可能已经收到消息，任务也可能仍在运行。先回到原账号查看原会话，核对文件改动和用量。如果有轮次编号，用它确认是哪一次请求，再决定是否继续发送。

![模拟工作区变更后，Continue in Codex 显示 Outcome unconfirmed 和示例轮次编号。](codex-account-unknown.png)

Canvas 无法撤回已发出的消息。如果 Codex 返回的账号信息相同，又没有发出变更通知，Canvas 可能无法识别这次切换。

## 切换 Codex 账号后如何继续

在 Mac 上从本机 Conductor 导入 Claude Code 会话后，只有界面确认 **Message not sent（未发送）** 且提供 **Review account again（重新核对账号）** 时，才使用这个入口。核对原会话与新账号，再从空白草稿重新填写。审核可能加载 Codex 的钩子或插件。如果结果待核实，先回原账号检查原会话，暂时不要重发。真实组织切换仍待验证。

![模拟的未发送提示提供重新核对账号按钮，并说明新草稿为空。](codex-account-review-again.png)
