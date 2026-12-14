# 找出卡住发布的分支

[Agent Canvas 实战教程](README.zh-CN.md) · [English](release-map.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions) · [X 英文图解](https://x.com/opswitness/status/2132248517976744011)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

评审在等一份 CSV。负责校验样本和检查字段的两个子代理都显示 **Done**，但评审仍然没有进展。先从依赖关系找起。

## 把两个项目放在同一张图里

1. 进入[本地浏览器演示](../README.zh-CN.md#本地演示)，选择 **studio/relay → Create task**。保留已选的两个分支，将任务命名为 *Release review*。
2. 搜索 **signal**，加入 **Release Engine** 的 **main**，点击 **Save task**。现在一个主任务包含两个项目的三个分支。
3. 在 **Main tasks** 里打开 **Release review**。沿黄色 **Wait** 箭头，从 **Review release checklist** 找到 **Design release exports**。点击连线检查原始事件。

![三个分支共用一个发布任务，黄色 Wait 箭头从发布评审指向导出会话。](../branch-task.png)

## 确认还缺哪一步

进入 **Next up → Review child results → Open source**。一个子代理查了样本，另一个查了字段定义。先看两份回复，确认是否还缺一次交叉核对。

> 请对照必填字段，逐字引用最新 CSV 的表头并列出缺失列。找不到文件时请停止，说明缺哪份文件。

![Next up 展示两个已经完成的子会话，以及一项待审阅的任务。](../next-up.png)

拿到答复后，打开实际 CSV 对照，再判断能否解除等待。分组不改动 Git 历史。刷新会重置浏览器示例。连接真实 Conductor 需要 macOS。

---

[继续阅读 · 把 Claude Code 的工作交给 Codex](claude-to-codex.zh-CN.md) · [教程目录](README.zh-CN.md)
