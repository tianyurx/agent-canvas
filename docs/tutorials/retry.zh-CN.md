# 发送中断后，先核对再重试

[Agent Canvas 实战教程](README.zh-CN.md) · [English](retry.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions) · [X 英文图解](https://x.com/opswitness/status/2132249300151435286)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

你叫另一个 Agent 更新变更日志，随后点了停止。重复发送可能写出两条相同记录。先确认第一次操作进行到了哪里。

## 读发送回执

打开 **Handoffs → Managed forwards**，核对来源和目标会话。示例中，**Submitted** 在 **Stopped** 之前。

![模拟时间线从排队、提交到本地停止，服务商侧取消尚未确认。](../forward-history.png)

| 状态 | 接下来查什么 |
| --- | --- |
| **Stopped** | 本地发送已停。确认服务商是否已经开始工作。 |
| **Canceled** | 客户端确认了取消。检查此前是否已有改动。 |
| **Unconfirmed** | 投递结果仍不确定，直接检查接收方。 |

## 决定是否重发

1. 选择 **Open target**。查看最后一条消息、目标文件和测试结果。如果任务仍在运行，先等它结束。
2. 变更日志已经正确就到此为止。只完成了一部分时，用 **Review draft** 缩小请求范围。
3. 再次检查目标和消息，确有必要才批准新发送。Canvas 不会自动重发未确认的请求。

> 先读当前变更日志。如果已经记录了 CSV 修复，引用原文后停止。否则提出一行候选文案供审阅。保持文件不变。

回执历史默认在内存里。桌面端可以选择在本机保存此后产生的回执元数据。重要操作请另行保留记录。

---

[继续阅读 · Codex 触及限额后如何选择模型](plan.zh-CN.md) · [教程目录](README.zh-CN.md)
