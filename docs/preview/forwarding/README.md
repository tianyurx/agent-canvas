# Forward a question and follow its progress

English · [简体中文](README.zh-CN.md)

> Simulated conversations. Available in 0.42.0 EA1 for Windows x64 and Ubuntu 24.04 amd64. Mac source preview only. The signed 0.17.0 EA2 Mac download does not include these controls. Live controls appear only for eligible forwards managed by Canvas in the current window.

A teammate asks whether an expired sign-up link shows a warning on a phone. The previous discussion was about billing. Pass the link question to a second agent, then check what actually happened.

## 1. Send just the question you want tested

Select the source card and choose **Forward**. Add “Try this on mobile.” Choose **Include latest request**. If your new question has no answer yet, the old billing reply stays out of the draft. Add **Include latest reply** when the matching answer arrives if you want the tester to see it.

![A new question about expired links with no earlier billing answer attached.](forward-waiting.png)

<details>
<summary>What if the log changes?</summary>

**Open draft** rechecks a local excerpt. If it changed or cannot be checked, compare the preserved text with the original conversation. Keep the reviewed copy or return to edit. Opening a draft sends nothing.

![The latest answer is now available for the current question.](forward-answered.png)
![Review the original excerpt after a source change.](forward-review.png)
</details>

Review the recipient and content in the composer. **Start** or **Send** submits the message. **Queue** authorizes it to run later. A paused queue waits for **Resume queue**.

## 2. Check the receipt before acting

Go to **Handoffs → Managed forwards**. Expand the matching route. Check the source, destination and short IDs, especially if two agents have the same name.

![Two different receipts. A queued message can be withdrawn. A submitted turn can be stopped locally.](choices.png)

| If you see | What you can do | What to check next |
| --- | --- | --- |
| **Queued** | Use **Show message** to verify the exact text, then **Withdraw from queue** to remove just that message. | **Cleared** means it left the queue before dispatch. Later work pauses for review. Open the target and resume when ready. |
| **Submitted** | Use **Stop this turn** to request a local stop and pause the queue. Wait for the result. | **Stopped** confirms only the local stop. Check the original tool for remote work or charges. **Canceled** means the provider acknowledged cancellation. |
| **Unconfirmed** | Look in the original tool before sending again. | An interruption can hide a successful delivery. |
| **Replied** | Open the target and inspect the result. | Verify the warning appears on a phone before accepting the task. |

<details>
<summary>See the two outcomes and review a draft</summary>

| Withdrawn before dispatch | Stopped locally |
| --- | --- |
| ![Cleared receipt with Review draft available.](cleared.png) | ![Stopped receipt with a warning about remaining work.](stopped.png) |

**Review draft**, when available, opens the text in this window. Closing it sends nothing. Removing a history entry only removes the record. Use the live action first if you want to change what runs.

</details>

**After a restart** · Saving future forwards is optional. The saved timeline omits the message body and account details. Restored receipts cannot control a new session or automatically send the message again.
