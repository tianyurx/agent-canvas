# 先处理哪个工作区？

[English](README.md) · 简体中文

> **开发预览** · 这些功能已进入公开源码，0.42.11 EA1 安装包和网页演示尚未包含。示例使用模拟数据。

[官网](https://canvas.playrill.app/zh.html#workspace-preview) · [使用指南](../../USER_GUIDE.zh-CN.md)

## 1. 辨认工作区状态

示例中 Reports 有 1 个错误、2 个等待输入、1 个运行中。悬停可看各状态数量。暂时没有新消息的会话可能还在运行。

![Demo project 下 Reports 同时显示三种状态](after-states.png)

## 2. 把相关分支排在一起

在 Workspaces → Organize 给项目分组，单独移动工作区，拖动或用箭头排序。布局仅保存在 Canvas，不改动 Conductor 分区和 Git 分支。

![Launch week 分组包含 orbit 和 atlas](organize.png)

## 3. 核对额度和 Token 用量

在 Usage 查看可用的剩余额度和重置时间。累计 Token 和近期片段分开列出，缺失的数据保留为未知。实际账单请向服务商核对。

Refresh local 仅读本地索引。Refresh limits 可能通过 CLI 联系服务商。平台汇总排除子对话和归档会话。

![模拟 Codex 额度和未提供额度的 Claude Code 账号](usage.png)

## 4. 检查项目交接摘要

选择画布交接和接收方，编辑摘要，逐项核对文件位置，再预览将发送的全文。接收方收到的是文字，文件和访问权限保持原样。

![交接预览中选中了三个文件位置](brief.png)

## 5. 核对即将发送的全文

确认接收方，在摘要和文件列表中都检查一遍敏感信息。长对话可能只显示摘录，可以搜索并加回遗漏的决定。消息上限为 8,000 个字符，含排版。

向符合条件的本地 Conductor 对话直接发送需要 macOS、辅助功能授权和确认。如果只支持草稿，请在目标对话中核对。

![项目交接正文和下一步问题](preview.png)
