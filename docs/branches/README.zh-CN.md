# 自己试个新思路，还是交给另一个 Agent？

[English](README.md) · [官网](https://canvas.playrill.app/zh.html#branches) · [下载](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.18-ea.1)

**0.42.18 EA1 已支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。** · 想换个思路检查发布清单？选 Branch，另开一条对话。想让已有的 Agent 接着做？选 Hand off，点选接收方，核对后再发送。

以下截图使用模拟会话。两张名为 Release checklist 的卡片位于不同工作区。

## 1. 选中对话

右键点击 Web 工作区里的 Agent，也可以在详情里操作。遇到同名对话，先核对工作区。

![Web 下的 Codex 节点右键菜单显示 Branch 和 Hand off。](node-menu.png)

## 2. 只留需要的背景

选 Branch，编辑背景摘录和文件位置，也可以清空后从头开始。点 Create branch 只创建对话。

![分支窗口已选择 Codex，可修改起始背景。](branch-review.png)

## 3. 在新分支里提问

在新分支里问「哪些测试能发现升级失败？」第一条消息会带上核对过的文字。选 View source 回到原对话。

![Release checklist (2) 显示确认后的摘录和返回来源按钮。](branch-node.png)

## 分支保留什么？

**Release checklist (2)** 是当前 Canvas 窗口内的独立托管对话。同工作区的同名对话如果最大编号为 (4)，下一条就是 (5)。原对话和草稿保持原样。长历史可能只有摘录。请逐行核对文字、路径和敏感信息。分支操作只带入文件位置，不上传文件本身。

关闭窗口后，Canvas 不再保留这个分支。发送后，所选客户端可能另行保存历史。分支不会创建 Git 分支或复制工作区，两个 Agent 仍能改动同一批文件，请避免同时编辑同一文件。

## 什么时候选 Hand off？

如果另一个 Agent 已搭好测试环境，选 **Hand off**，点击那个 Agent，核对接收方、正文和文件位置后确认。如果只能生成草稿，请到目标客户端复核并发送。[交接指南](../USER_GUIDE.zh-CN.md)

## 本次更新还包括

- 空白 Codex 侧聊能在主会话唯一明确时只读预览最新消息，预览文字不会进入侧聊草稿。
- macOS 可先查看缺失的 Codex 或 Claude Code 命令行工具版本和来源，再决定是否安装。Canvas 单独下载并校验文件和发布者签名，登录与计费仍由所选客户端决定。
- 通过[工作区便签和项目设置](../USER_GUIDE.zh-CN.md)核对计划，只分享希望接收方看到的内容。

Apple 芯片 Mac 请使用 [0.42.18 EA1 安装包](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.18-ea.1/Agent-Canvas-0.42.18-macOS-arm64.dmg)。下载后先验证签名和校验值，再退出旧版并更新。
