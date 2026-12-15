# Agent 说「可以验收了」，它检查了什么？

[English](README.md) · [在官网切换示例图](https://canvas.playrill.app/zh.html#steps)

**源码预览** · 当前 0.42.18 EA1 安装包尚未包含新的思考摘要和进度折叠功能。

选中一个 Agent 或子 Agent，打开右侧 **Chat**。展开答复上方的「思考摘要」，查看手机和平板布局检查，以及中间的一条进度。再单独展开 **1 tool call**，看看它读了哪个文件。

以下截图使用模拟数据。点击对应行，或聚焦后按 **Enter** 或空格键展开，再按一次即可收起。

## 收起

先看最新答复。收起时，答复上方仍显示本轮有几条摘要、几条进度。

<img src="closed-zh.png" width="365" alt="折叠后的摘要与进度计数和最新答复">

## 思考摘要

两条摘要分别提到手机和平板布局。中间的「正在检查预览页面」是 Codex 发出的进度更新。

<img src="open-zh.png" width="365" alt="答复上方的两条 Codex 摘要和一条进度">

## 工具调用

展开「1 tool call」，可以看到 Read 读取了 preview.css。读过样式文件，还需要实际打开页面确认布局。

<img src="tools-zh.png" width="365" alt="Read 工具读取的 preview.css 和返回内容">

## 只有进度

这一轮只有进度，展开「进度更新」就能阅读。执行中的进度也可能直接显示在对话里。

<img src="progress-zh.png" width="365" alt="只有一条进度更新">

## 无可读摘要

这一轮有思考记录，但平台没有提供可读摘要。Canvas 标明「无可读摘要」，保留已有进度，不会自行补写。

<img src="hidden-zh.png" width="365" alt="无可读摘要时仍显示已记录的进度">

## 显示范围

Canvas 从本机 Codex、Claude Code 记录及兼容的 Conductor 导入记录中读取可显示的摘要。能看到哪些内容取决于工具、版本和已经加载的记录。用 **Load earlier** 查看更早的消息。没有思考或进度记录时，不额外添加摘要行。

Canvas 不解密隐藏内容，也不调用模型补写。最新答复的 **Copy** 和自动交接摘录都会排除摘要行。分享屏幕前请先检查敏感信息。[隐私说明](../../PRIVACY.md)
