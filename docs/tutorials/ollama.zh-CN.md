# 用 Ollama 本地模型审阅草稿

[Agent Canvas 实战教程](README.zh-CN.md) · [English](ollama.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

草稿写着“所有测试均已通过”。你手头的证据只有两项单元测试通过。用这个小例子观察模型能否识别证据的边界。

## 让当前计划只选 Ollama

1. 打开 **Settings → New agent → Plan a task**，先设置 **Planning priority → Local only**，再点 **Check available models**。真实运行需要本机已启动 Ollama 服务，并安装可对话的模型。
2. 核对建议的模型标签。没有可用选项时，先检查本机服务和模型列表。若任务必须留在本地，请保持原来的优先级。
3. 没有安装模型也可以先在[浏览器演示](../README.zh-CN.md#本地演示)里打开 `/#planner`，选择 **Local only**。下图是模拟的候选方案。

![模拟演示中，选择 Local only 后，Ollama 模型将检查测试通过的说法。](planner.png)

## 用一句话测试审阅能力

> 草稿写着“所有测试均已通过”，证据是“两项单元测试通过”。请引用缺少依据的词，并仅根据证据把结论改写成一行。

在桌面端确认客户端和模型，再点 **Start with Ollama**。合适的答案应指出“所有”缺乏依据，并改写为“两项单元测试通过”。如果模型凭空增加了集成测试，就需要返工。

**隐私范围** · Local only 只限制当前计划的模型选择。自动设置检查有独立开关，已安装的客户端仍可能联系服务商。处理私人资料前请先查看[发现与隐私设置](../PRIVACY.md)。

---

[继续阅读 · 排查两项定时任务是否重复](schedules.zh-CN.md) · [教程目录](README.zh-CN.md)
