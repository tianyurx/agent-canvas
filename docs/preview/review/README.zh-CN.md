# 这次 CSV 修复可以验收了吗？

[English](README.md) · [体验任务交接](https://canvas.playrill.app/#demo) · [查看当前下载版本](https://canvas.playrill.app/#downloads)

**0.41.0**　本例需要 Mac 上的本机 Conductor 和 0.41.0。当前 Mac 下载不含这项功能，需要从源码构建。

图中使用模拟数据。真实的 Conductor 接续和关联文件对比需要 macOS。网页演示展示的是交接前的准备步骤。

Claude Code 清理 CSV 到一半时额度用完了。你让 Codex 接手，去掉标签两端多余的空格，同时保留引号内的空格。收到回复后，先核对它来自哪一轮，再看代码有没有把需要保留的数据一起删掉。

[![本地记录吻合。第一次测试通过两项、失败一项、跳过一项。返工后四项都通过，最后由用户验收。](images/review-flow-zh.png)](images/review-flow-zh.png)

## 先核对回复

从 Claude Code 导入 Codex 并实际发送后，查看 **Reply received** 下方的说明。Canvas 收到回复时，会把发出的消息、模型和最终回复与本机 Codex 历史里新增的轮次核对一次。

![示例中的回复与本机 Codex 记录吻合](images/matched.png)

**另一种情况。** [如果记录未能匹配](images/unmatched.png)，先在 Codex 里核对原线程和轮次，再决定是否重试。记录写入延迟也可能触发提示。Canvas 会保留回复，不会自动重发。

## 找出遗漏的测试

在 **Handoffs** 选择一条已有回复的 Conductor 交接记录。若是导入的 Codex 会话，从 **Show on canvas → Latest Codex turn** 进入。在 **Your review** 下展开 **Review files & tests**。文件和测试可以分别选择。

1. **看文件改动。** 在 Mac 上，发送之前先从 **Artifacts** 把文件关联到接收方，用 **Git history** 保存基线。收到回复后选中文件，点 **Load Git history → Compare changes**。加载历史会在本机私有 Git 中保存版本并开始监视文件，差异中也可能有其他人的改动。
2. **找出失败原因。** 用自己的测试工具运行测试，点 **Choose report** 打开本机 UTF-8 编码的 JUnit XML 报告，最大 1 MiB。第一版对所有标签调用 `trim()`，误删了引号内的空格。四项测试中一项失败，一项跳过。可以选 **Needs rework** 记录返工决定，反馈需要另外发送。
3. **验收修正结果。** 再次对比文件，打开新的测试报告。修复后引号内的空格得到保留。确认报告对应当前文件和任务，勾选确认框，满意后再点 **Checks passed**。Canvas 无法验证生成报告时用的是哪次提交。

新一轮测试结束后，用 **Replace report** 换入新报告。若所选检查不完整或已过期，可以刷新或清除选择，回到手动审核。清除选择并不代表检查通过。

| 第一次测试 · 通过 2 项，共 4 项 | 返工后 · 通过 4 项，共 4 项 |
| --- | --- |
| [![所有标签都会去掉空格。引号内空格测试失败，制表符测试跳过。](images/failed.png)](images/failed.png) | [![已保留引号内的空格。用户核对报告并勾选确认后，可以记录验收决定。](images/passed.png)](images/passed.png) |

Conductor 的验收决定随交接记录保存在本机。导入 Codex 后，最新一轮的决定只在当前窗口内保留。记录决定不会改动项目文件或 Git 暂存区。
