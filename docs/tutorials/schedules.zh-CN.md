# 排查两项定时任务是否重复

[Agent Canvas 实战教程](README.zh-CN.md) · [English](schedules.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions) · [X 英文图解](https://x.com/opswitness/status/2132249235198554331)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

五分钟内收到了两条构建消息。一项可能负责检查构建，另一项可能负责汇总。修改排期前先核对任务指令。

## 复现示例

打开 **Canvas chat**。也可以在[本地浏览器演示](../README.zh-CN.md#本地演示)中打开 `/#chat-zh` 或 `/#chat`。排期指令在本机处理，支持有限的中英文句式。

1. 输入 **按主题整理定时任务**。十一项模拟任务被分成五组。
2. 输入 **第一类有哪些**。本例的 **Build & development** 有三项任务，其中两项开启。重新分组后编号可能变化。
3. 打开 **Schedules → Review**。对比指令、预期输出和下一次开始时间。文字相似和时间接近是两条不同的线索。

![Canvas chat 把十一项演示任务分成五组，第一组有三项，其中两项启用。](../chat-groups.png)

## 决定保留哪些任务

负责构建和负责汇总的任务都有保留价值。如果两项任务向同一目标发送相同摘要，先确认哪一项应当继续运行。

**Hide in chat** 只改变列表的显示。对于支持的 Mac 任务，使用 **Review pause** 核对名称，点 **Confirm pause** 才会修改任务。系统排期只读。练习时停在预览页即可。

---

[继续阅读 · 找出卡住发布的分支](release-map.zh-CN.md) · [教程目录](README.zh-CN.md)
