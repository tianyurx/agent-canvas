# Review a draft with a local Ollama model

[Agent Canvas tutorials](README.md) · [简体中文](ollama.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

Your draft says “All tests passed.” The only evidence you have is two passing unit tests. Use this small example to check what a model does when evidence runs out.

## Limit this plan to Ollama

1. In **Settings → New agent → Plan a task**, choose **Planning priority → Local only** before **Check available models**. You need a running local Ollama service and an installed chat model for a real run.
2. Check the proposed model tag. If no option is eligible, stop and check the local service and installed models. Keep the priority unchanged if local execution matters.
3. To rehearse without a model, open `/#planner` in the [browser demo](../../README.md#run-the-demo) and set **Local only**. The image below shows a simulated proposal.

![In the demo, Local only selects an Ollama model to check a claim about passing tests.](planner.png)

## Try a one-sentence review

> The draft says “All tests passed.” The evidence says “Two unit tests passed.” Quote the unsupported word. Rewrite the claim in one line using only that evidence.

On desktop, confirm the client and model before choosing **Start with Ollama**. A useful answer flags “All” and says “Two unit tests passed.” Reject a response that invents an integration test.

**Privacy scope** · Local only limits this plan’s model choices. Automatic setup checks have separate controls. Installed clients may contact providers. Review [discovery settings](../PRIVACY.md) before using private material.

---

[Continue · Check whether two scheduled jobs overlap](schedules.md) · [All tutorials](README.md)
