# 两个同名任务，哪一个在等你？

[English](README.md) · [官网](https://canvas.playrill.app/zh.html#sessions) · [使用指南](../../USER_GUIDE.zh-CN.md)

**0.41.1** · Windows x64 和 Ubuntu 24.04 amd64 已更新。Mac 仅提供源码预览，签名公证下载仍为 0.17.0 EA2。

Claude Code 和 Codex 可能使用相同的会话编号。旧版打开一个节点时，可能显示另一个会话的文字。0.41.1 会在显示问题和准备转交摘录时核对来源。使用旧版时，发送前请回原会话逐条核对摘录和接收方。内容不符就取消草稿。

*演示使用模拟会话和回复。截图内的 0.39.3 是开发构建编号，公开修复从 0.41.1 开始。*

## 1. 哪条会话在等你？

打开 **Filter → Standalone sessions**，选中 Codex 的 **Review release**，点击 **Review request** 查看布局问题。切换到同名的 Claude Code 卡片，这个问题仍留在 Codex。

[![两张卡片都叫 Review release。Codex 在等布局选择，Claude Code 显示安静。](local-identity-codex.png)](local-identity-codex.png)

## 2. 核对摘录和接收方

选中 Claude Code 卡片，点击 **Forward → Include latest reply**。草稿里应该只有补测过期链接的建议，没有布局问题。点 **Open draft** 继续核对接收方。此时消息还没发出。

[![转交草稿仅包含 Claude Code 给出的过期链接测试建议。](local-identity-draft.png)](local-identity-draft.png)

## 3. 沿连线回看来源

核对账号和文字后，选择新建的托管 Codex，再点 **Start**。沿 **Forward** 连线从 Claude Code 找到新接收方。原来的 Codex 仍在等回答。回执只说明收到了回复，验收前还要核对测试报告。

[![Claude Code 转交给新建的 Codex，原来的 Codex 仍在等待。](local-identity-result.png)](local-identity-result.png)

## 升级注意事项

升级前请彻底退出旧版。同一工具的多份日志如果使用同一个编号，Canvas 会隐藏有冲突的日志，直到冲突解除，不按新旧时间猜测归属。旧回执如果缺少平台标识，请先核对来源。旧书签和自定义位置可能需要重新关联。
