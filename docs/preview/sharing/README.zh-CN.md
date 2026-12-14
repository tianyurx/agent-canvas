# 下一位 Agent 会看到什么？

[English](README.md) · **0.41.0** · Windows x64 和 Ubuntu 24.04 amd64 已发布 0.41.0 EA1。Mac 上的 0.41.0 功能仅供源码预览，Apple 芯片 Mac 仍提供已签名并公证的 0.17.0 EA2。

两位 Agent 分头准备注册表单和欢迎邮件，第三位负责核对上线清单。在第三位开始前，你可以先读一遍准备发给它的任务和回复摘录，再决定是否转交。

![两份回复先交给用户审核。用户可以把摘录转给核对清单的 Agent，也可以停止计划。最终验收单独进行。](images/sharing-flow-zh.png)

## 1. 为这次计划打开审核

在 **Next up → Projects** 选择可分配的项目。演示模式可以直接粘贴下面的示例。

> Design the signup form and write the welcome email, then review the launch checklist

也就是设计注册表单、撰写欢迎邮件，最后核对上线清单。勾选 **Review before sharing replies**，再点 **Assign 3 tasks**。有前后依赖的计划才会显示这个选项。默认不勾选，按原流程自动转交。每位接到任务的 Agent 都会收到项目简述，请先移除敏感信息。演示使用模拟回复，连接真实服务后可能产生费用。

![前两步互相独立，第三步依赖两者。已经勾选转交前审核。](images/opt-in.png)

## 2. 查看两份回复

关掉面板后，通过 **Next up** 可以回到等待审核的项目。点 **Read reply** 阅读具体内容。示例里第一步有测试没通过，第三步仍在等待。

![已收到两份回复，第一步提示需要检查。第三步尚未开始，转交按钮暂不可用。](images/waiting.png)

**Check tests** 可以跳过。需要核对时，先用自己的工具运行测试，再选择一份不超过 1 MiB 的 JUnit XML 报告。报告包含失败、跳过的用例，或已过期、无效、尚未确认时，转交会暂缓。可以替换为最新的全通过报告，确认它对应当前任务和文件。也可以清除所选报告，改为自行审核。报告保留在本机。

## 3. 核实接收方和消息

在 **Where the replies will go** 下展开 **Preview message to step 3**，滚动查看任务正文和回复摘录。核对平台、账号、模型，以及接收方是新建还是复用的 Agent。摘录可能跨平台，长回复可能被截短。请检查回复本身是否含有敏感信息。

![转交预览显示接收方和消息正文。图中已滚动到一段模拟回复。](images/share.png)

点 **Share replies and continue** 只会批准当前一组。Canvas 会再次核对任务和发送目标，若有变化，请查看中断原因。选择 **Stop plan** 可以停止计划，等待中的步骤不会发出。退出应用会结束当前窗口的审核。

## 4. 分别验收

计划结束后，对照每一步的要求查看回复。这里注册表单已经通过，欢迎邮件需要修改，上线清单还没验收。选择 **Needs work** 会暂时禁用全部通过，也不会自动发起下一次调用。

![三份回复已验收一份。第二步需要修改，第三步仍可单独判断。](images/rate.png)

本例使用模拟会话、样例报告和文本任务。演示没有发送邮件、运行测试、修改文件或上线网站。也可以看看另一种工作流程，[如何验收 Codex 接手后的文件改动](https://github.com/tianyurx/agent-canvas/blob/main/docs/preview/review/README.zh-CN.md)。
