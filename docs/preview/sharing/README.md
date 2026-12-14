# What will the next agent see?

[简体中文](README.zh-CN.md) · **0.41.0** · Windows x64 and Ubuntu 24.04 amd64 are on 0.41.0 EA1. Mac features in 0.41.0 are a source preview. The signed and notarized Apple Silicon download remains at 0.17.0 EA2.

Two agents prepare a signup form and a welcome email. A third will check the launch plan. Before it starts, you can read the exact task message and decide whether to share the first two replies.

![Two replies lead to an optional review. The user can share excerpts with the checklist writer or stop the plan. Ratings come later.](images/sharing-flow.png)

## 1. Turn on review for this plan

Open **Next up → Projects** and choose an eligible project. Try this brief in the demo.

> Design the signup form and write the welcome email, then review the launch checklist

Choose **Review before sharing replies** and **Assign 3 tasks**. The option appears for plans with dependencies. Leave it off for automatic forwarding. Every assigned worker receives the brief, so keep sensitive details out of it. The demo simulates replies. A connected desktop may use paid providers.

![The project shows two independent tasks and a third that depends on both. Review before sharing replies is checked.](images/opt-in.png)

## 2. Look at the two replies

**Next up** brings you back to the waiting project if you close the panel. Open **Read reply** to review the work. In this example, the first step has a failed check, so the third stays on hold.

![Two replies are in. Step 1 needs a check. Step 3 is waiting and the sharing button is disabled.](images/waiting.png)

**Check tests** is optional. You run the tests in your own tools. Choose a JUnit XML report up to 1 MiB. A failed, skipped, stale, invalid or unconfirmed report holds sharing. Replace it with a fresh passing report and confirm that it covers the task and files. You can also clear the selection to review manually. The report stays on your device.

## 3. Check the message and recipient

Under **Where the replies will go**, open **Preview message to step 3**. Scroll through the task text and excerpts. Check the provider, account, model and whether the agent is new or reused. Excerpts can cross providers and long replies may be shortened. Look for sensitive text in the replies themselves.

![The outgoing preview shows the receiving agent and the portion of the message containing a simulated reply.](images/share.png)

Choose **Share replies and continue** to approve just this group. Canvas rechecks the task and destination. If either has changed, review the interrupted plan. **Stop plan** leaves the waiting step unsent. Closing the app ends the in-window review.

## 4. Decide what meets the brief

When the plan ends, compare each reply with its acceptance check. In this example, the form is accepted, the email needs work and the checklist still awaits review. Marking a reply **Needs work** leaves bulk acceptance unavailable and sends no follow-up.

![One of three replies accepted. Step 2 needs work. The reviewer can still decide on step 3.](images/rate.png)

This example uses synthetic sessions, a sample test report and text assignments. It does not send an email, run tests, edit files or launch a site. For a different workflow, [see how to review changes after a Codex handoff](https://github.com/tianyurx/agent-canvas/blob/main/docs/preview/review/README.md).
