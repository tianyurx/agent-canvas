# 检查缺失的 MCP 服务和不同版本的技能

[Agent Canvas 实战教程](README.zh-CN.md) · [English](check-tools.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

Claude Code 能读工单。换到另一个工作区后，Codex 要起草发布说明。接收方实际能用哪些工具？

在 macOS 的本地 Conductor 会话里选择 **Hand off**，指定目标会话，再展开 **Check tools**。[示例图](https://canvas.playrill.app/handoff-tools.png)给出三种不同信号。

![检查结果中 issues 未找到，release-notes 的 SKILL.md 有差异，design 有配置记录但还要验证权限。](../handoff-tools.png)

1. **issues · Not found**。检查接收项目和用户设置，确认当前工作区已启用该服务。暂时无权访问时，可改用经批准、脱敏后的工单编号清单。
2. **release-notes · Different SKILL.md**。对比两边的指令，尤其留意谁能批准发布。即使主文件相同，也需要检查配套文件。
3. **design · Entry found**。用一项确认无敏感内容的记录验证读取能力。找到配置并不能说明当前账号有权限。

## 交办前做一次小范围测试

在 **Settings → Extensions → Compare only** 中查看 **Sources** 是否读取完整。不要跨工作区复制凭据。预览不会自动安装工具。

> 只在测试项目中读取第 42 号工单的标题。没有权限就说明原因，不修改或发布任何内容。

把示例编号换成你有权使用的测试工单。先对照原始记录核实回复，再扩大任务范围。

---

[继续阅读 · 发送中断后，先核对再重试](retry.zh-CN.md) · [教程目录](README.zh-CN.md)
