# 把 Claude Code 的工作交给 Codex

[Agent Canvas 实战教程](README.zh-CN.md) · [English](claude-to-codex.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

Claude Code 在发布检查中途停下。Codex 要核对剩余事项，先决定它需要知道多少上下文。

**先体验** · 打开[三屏导览](https://canvas.playrill.app/zh.html#handoff)查看模拟数据。实际操作需要 Mac、本机 Conductor、符合条件且已空闲的 Claude Code 会话和已安装的 Codex CLI。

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

---

[继续阅读 · 查清哪个 Agent 改过文件](file-evidence.zh-CN.md) · [教程目录](README.zh-CN.md)
