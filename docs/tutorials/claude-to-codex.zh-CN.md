# 把 Claude Code 的工作交给 Codex

[Agent Canvas 实战教程](README.zh-CN.md) · [English](claude-to-codex.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions)

0.42.0 EA1 · Windows x64 和 Ubuntu 24.04 amd64 已更新。Mac 仅提供源码预览，签名公证下载仍为 0.17.0 EA2。

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

Claude Code 在发布检查中途停下。Codex 要核对剩余事项，先决定它需要知道多少上下文。

**先体验** · 打开[三屏导览](https://canvas.playrill.app/zh.html#handoff)查看模拟数据。实际操作需要 Mac、本机 Conductor、符合条件且已空闲的 Claude Code 会话和已安装的 Codex CLI。

**0.41.1 · 哪个 Agent 在等你回答？** Claude Code 和 Codex 可能使用相同的会话编号。旧版打开一个节点时，可能显示另一个会话的文字。0.41.1 会在显示问题和准备转交摘录时核对来源。使用旧版时，发送前请回原会话逐条核对摘录和接收方。内容不符就取消草稿。 [查看两张卡片、转交草稿和回执](../preview/session-identity/README.zh-CN.md)

**只转交本轮问答** · 可选取最新问题和对应答复。来源变动时先复核草稿。通过实时回执可以单独撤回排队消息，或请求在本机停止已提交的这一轮。远端可能仍在执行。 [对照两种回执](../preview/forwarding/README.zh-CN.md)

Windows x64 和 Ubuntu 24.04 amd64 已在 0.42.0 EA1 中提供此功能。Mac 仅供源码预览，签名公证版 0.17.0 EA2 尚不包含这些操作。

## 决定传递哪些信息

| 接收方需要什么 | 选择 | 发送前确认 |
| --- | --- | --- |
| 文件位置、已作决定、下一步 | **Hand off → Another chat** | 目标分支已有文件和相关改动。 |
| 完整决策过程 | **Hand off → Codex CLI** | 目标账号有权读取整段对话及之前的工具输出。 |

如果只发简报，可以把下面的内容换成已核实的项目事实。

> 请复核 feat/export 分支的 CSV 发布清单。必填列是 id、date 和 total。列出未获批准的事项并引用依据。保持文件不变。

## 导入完整对话时分三步核对

1. 选中来源会话，核对目标目录并[比较工具](check-tools.zh-CN.md)。
2. **Import into Codex** 会创建本地线程。可以停在这一步，导入本身不会发出新指令。
3. **Review next turn** 会启动客户端，可能加载钩子或插件。检查账号、模型、工作目录和会话。任何一项不对，就丢弃草稿。

![模拟的 Codex 会话展示账号、工作目录和仍可修改的下一条消息。](../codex-continue.png)

发送新指令可能把导入的上下文交给服务商并产生费用。发送后选择 **Show on canvas**，用真实清单核对 **Latest Codex turn** 的回复。

## 把 Claude Code 会话导入 Codex 前

Canvas 会检查整份记录标明的会话和工作目录。发现混入其他会话时，可以改选接收方，手写一份简报。此时不会自动添加摘录。复制前请检查手动编辑的文字。

## 换了账号，刚才的消息发给 Codex 了吗？

**0.41.0 · 仅限 Mac 上的本机 Conductor 导入接续 · 模拟通知**

真实组织切换仍待验证。

你把 Claude Code 的对话导入 Codex，写好一句「还有哪些测试没跑？」，随后从工作账号切到了个人工作区。单独导入对话不会发送新消息。如果 Codex 报告账号或工作区发生变化，请查看 **Continue in Codex** 的提示。Canvas 不会自动重发。

### 未发送（Message not sent）

消息还没进入发送队列，Canvas 就已将它拦下。核对当前登录的账号和工作区，然后在 Codex 打开已导入的会话，无需重复导入。

![模拟账号变更后，Continue in Codex 显示 Message not sent，提示核对登录账号。](../preview/organize/codex-account-unsent.png)

### 结果待核实（Outcome unconfirmed）

Codex 可能已经收到消息，任务也可能仍在运行。先回到原账号查看原会话，核对文件改动和用量。如果有轮次编号，用它确认是哪一次请求，再决定是否继续发送。

![模拟工作区变更后，Continue in Codex 显示 Outcome unconfirmed 和示例轮次编号。](../preview/organize/codex-account-unknown.png)

Canvas 无法撤回已发出的消息。如果 Codex 返回的账号信息相同，又没有发出变更通知，Canvas 可能无法识别这次切换。

[从空白草稿重新核对账号](../preview/organize/README.zh-CN.md#切换-codex-账号后如何继续)

---

[继续阅读 · 查清哪个 Agent 改过文件](file-evidence.zh-CN.md) · [教程目录](README.zh-CN.md)
