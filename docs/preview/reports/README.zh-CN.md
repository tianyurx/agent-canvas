# 导出结果是谁核对的？

[English](README.md) · [交互对照](https://canvas.playrill.app/zh.html?utm_source=github&utm_campaign=repo#reports) · [使用指南](../../USER_GUIDE.zh-CN.md) · [源码构建](../../BUILD.md)

**0.42.10 EA1** · 支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。两张图均截自 macOS 预览版，使用 Conductor 模拟会话。官网只切换示例截图，不读取你的本机会话。

## 1. 查看母 Agent 做了什么

选中 **Prepare the release**。右栏默认打开 **Chat**，定位到最新回复。Claude 表示网站预览已经准备好。点击 **Artifacts** 旁的 **View all**，可以看到这条会话各轮关联的 4 项成果。其中 `home.html` 和 `theme.css` 有文件变更记录，预览网址只标为 **Mentioned**。请实际打开网页确认效果。

[![母 Agent 显示 Ready for review，工具调用已折叠，关联 4 项成果。](parent.png)](parent.png)

## 2. 检查子 Agent 的汇报

展开母 Agent 分支，选中 **Review the export**。Codex 用表格列出手机和桌面的核对结果。该节点只关联 `review.md`，打开文件核实后再验收。点回母 Agent，可以再次查看它的 4 项成果。

[![选中 Codex 子 Agent 后，右侧显示手机与桌面检查表及一份关联的 review.md。数据为模拟记录。](child.png)](child.png)

## 3. 分享前核实依据

- **Chat** 从长回复开头显示标题，支持列表、表格、代码和链接。点击 **Copy**，剪贴板中会保留回复的 Markdown 原文。
- **Activity → Tools only** 单独列出工具调用及结果。Chat 中的工具组默认折叠，有失败时仍显示次数。点击展开查看详情，或在 Activity 中选择 **Show all events** 查看完整时间线。
- **Artifacts** 区分已记录的文件变更（**File change**）、回复里提到的内容（**Mentioned**）和手动关联（**Linked**）。请打开实际文件或网页核实交付状态。
- **Forward** 沿用原来的摘录范围。可读内容变长后，转交草稿不会自动多带这部分正文。发送前请[核对实际摘录](../forwarding/README.zh-CN.md)。

## 回复显示不全时

Chat 可以读取原先 6,000 字符之后的可用回复。特别长的回复可能以纯文本显示。如果最新一页只有工具事件，Chat 最多会自动向前再查 3 页。有 **Load earlier** 时可以手动继续加载。单条记录超过 2 MiB 读取窗口，或上游缺少部分内容时，请回原应用核对。

[隐私与剪贴板](../../PRIVACY.md) · [第三方许可](../../THIRD_PARTY_NOTICES.txt) · [下载当前公开版](https://canvas.playrill.app/zh.html#downloads)
