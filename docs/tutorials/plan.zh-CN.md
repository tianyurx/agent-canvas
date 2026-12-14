# Codex 触及限额后如何选择模型

[Agent Canvas 实战教程](README.zh-CN.md) · [English](plan.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions) · [X 英文图解](https://x.com/opswitness/status/2132249124691116403)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

一个 CSV 导入器在末行没有换行符时会丢掉最后一条记录。你已经有最小复现，接下来需要回归测试。先比较可选客户端。

## 一次只改变一个条件

1. 启动[本地演示](../README.zh-CN.md#本地演示)，打开 `/#planner`。桌面端路径是 **Settings → New agent → Plan a task**。
2. 输入 *Debug a failing CSV import and propose a regression test.*，将 **Planning priority** 设为 **Balanced**。
3. 在演示中切换 **Simulate Codex limit**，保持任务文字不变。勾选时查看 Claude Code 建议和推理强度，再取消勾选进行比较。

![模拟 Codex 限额后，调试任务建议改用 Claude Code、Sonnet 和中等推理强度。](../task-planner.png)

想换成其他可用选项时，打开 **Compare or override**。演示限额不反映真实账户配额。模型建议也无法证明哪一个实际表现更好。

## 给新会话一个能复现的例子

新计划从空目录开始。把下面这样的小样本放进任务里，避免带入敏感数据。

> 解析字符串 `"id,name\n1,Ada\n2,Lin"`，最后一个字符是 n。表头不计入记录数，预期得到两条记录。修改解析器前先给出一个能复现错误的测试。

发送前检查客户端、模型和推理强度。发生切换时，展开 **Run note** 看原因。分别测试末尾有换行和无换行的样本，再记录是否需要返工。

---

[继续阅读 · 用 Ollama 本地模型审阅草稿](ollama.zh-CN.md) · [教程目录](README.zh-CN.md)
