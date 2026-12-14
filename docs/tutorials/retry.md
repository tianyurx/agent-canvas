# Check a stopped send before retrying

[Agent Canvas tutorials](README.md) · [简体中文](retry.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions) · [Short demo on X](https://x.com/opswitness/status/2132249300151435286)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

You stopped a task that asked another agent to update a changelog. Sending it twice could create two entries. Check the first attempt before retrying.

## Read the receipt

Open **Handoffs → Managed forwards**. Match the source and target sessions. In this example, **Submitted** came before **Stopped**.

![A simulated timeline moves from Queued through Submitted to Stopped. Provider cancellation is still unconfirmed.](../forward-history.png)

| Status | What to do |
| --- | --- |
| **Stopped** | The local attempt ended. Check whether the provider already started. |
| **Canceled** | The client acknowledged cancellation. Look for earlier edits. |
| **Unconfirmed** | Check the destination directly. Delivery is still uncertain. |

## Make a decision

1. Choose **Open target**. Check the last message, the relevant file and any test result. If a job is still active, wait.
2. If the changelog entry exists and is correct, stop here. If it is incomplete, use **Review draft** to prepare a narrower request.
3. Check the revised target and message, then approve a new send only when needed. Canvas does not automatically resend unresolved requests.

> Read the current changelog first. If the CSV fix already has an entry, quote it and stop. Otherwise propose one line for review. Leave the file unchanged.

Receipt history starts in memory. On desktop you can opt in to storing future receipt metadata locally. Keep an independent record if the operation matters.

---

[Continue · Choose a model when Codex hits a limit](plan.md) · [All tutorials](README.md)
