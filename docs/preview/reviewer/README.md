# One builds, one reviews

[简体中文](README.zh-CN.md) · [Try the two-role exercise](https://canvas.playrill.app/templates.html#canvas/dual-review)

**Source preview.** The exercise works in your browser. Build from source to try team selection in Canvas Chat and **Add reviewer**. The 0.42.18 EA1 installers do not include these controls. Screenshots use sample sessions and simulated models.

## What would you send back?

The task is to remove duplicate IDs while keeping the first appearance of each one. The first agent takes `[3, 1, 3, 2]` and returns `[1, 2, 3]`. Each ID appears once, but sorting moved 3 to the end. A useful review asks for one correction. Keep 3 first, so the result is `[3, 1, 2]`.

## Start with a new task

In **Canvas Chat**, type “One builds, one reviews. Remove duplicate IDs in first-seen order.” Check the proposed roles and make sure the second waits for the first result. You can also select **One builds, one reviews** in **Library**.

![Two proposed roles and their order in Canvas Chat. Sample data.](team-en.png)

- For a larger task, add a child to a role. Open **Execution order** to check who goes first and who reviews. One agent can take more than one turn.
- You can choose to remember a skill for a role. Verify local availability and permissions each time. Read-only assignments do not install or invoke skills.
- Type `Save as “Order check”` to keep the roles, links and any skill names you chose to remember locally. Next time try “Use the last team, check the empty list.” Supply a fresh goal and check the accounts and models again. The web v1 file format cannot preserve a full nested team.

Choose from all eight examples in **Next up → Team library**. The two-role template sets the order of work. For a decision on a specific delivery, use **Add reviewer** on its node.

## Check an existing delivery

1. Right-click the source agent, press **Shift+F10** on its node or open its details. Choose **Add reviewer**. If the work is still in progress, keep the checks and reopen the review after the next delivery.
2. Write one to eight acceptance checks, one per line. Select the exact excerpt you want a second agent to see. Leave out unrelated messages, credentials and private details.
3. Check the reviewer, account, model and draft. Use a verified Codex account and model or a local Ollama model when available. If the route is unavailable, keep a draft for manual review. Sending may use model credits.
4. Approve the excerpt and checks. **Send for review** starts a separate read-only session. Open the review again to compare the reply with the same revision.

![Add reviewer with a first-seen order check and the original excerpt. Simulated session.](reviewer-en.png)

## Decide one requirement at a time

| What you can verify | What to do |
| --- | --- |
| A check is met | Quote supporting evidence. Confirm the real test record when the check calls for one. |
| A requirement failed | Quote the mismatch, explain the observed result and give the smallest correction. Share only the confirmed blockers with the builder. |
| Evidence is missing or the revision changed | Hold the decision. Obtain the missing evidence or reopen the current delivery. |

Confirm the evidence before recording a decision. A bare “PASS” does not establish that the work meets the checks. Naming suggestions can stay optional. Set the correction limit from zero to two. A repeated blocker or an exhausted limit calls for human review. You decide whether to send a rework draft, close the task or publish. Review history stays in the current window. Check receipts before leaving. Restarting the app does not resume a review.

**Using 0.42.18 EA1?** Copy the brief from the web exercise into **Next up → Projects → Project brief** for a saved project. Verify that step 2 waits for step 1. Check both model choices and enable **Review before sharing replies**. The brief carries instructions only. It does not force two different models or start an automatic revision loop.

## Bring in a larger team

Try these two messages in a fresh Canvas Chat.

1. Check a coupon with Opus and Astra
2. Add two agents per group, compare after pseudocode

This example has ten roles on three levels. Solid lines show who reports to whom. The two dashed links show who needs a result from another group. Planning and review bring the total to 14 planned calls. Check the model and excerpts before approving each batch of up to two agents. Model names in a sample are suggestions. Inspect receipts before closing the view. This example uses simulated calls.

![A coupon plan with three levels and two dependencies between groups. Sample data.](tree-en.png)

## Check a suggested skill

In **Canvas Chat → Skills**, replace or skip a suggestion, or disable matching for a task. Here the art role found imagegen, but session access still needs checking. Choose **Remember for this role** before saving the template. It keeps the skill name without carrying over an account or permission.

![Suggestions for four roles and their availability in a simulated host.](roles-en.png)
