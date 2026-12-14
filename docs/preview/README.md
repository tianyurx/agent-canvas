# What happens after a handoff?

[简体中文](README.zh-CN.md) · [Try a handoff](https://canvas.playrill.app/#demo) · [Current downloads](https://canvas.playrill.app/#downloads)

**0.42.10 · Candidate preview · [Which order came last, 850 or 900?](last-order/README.md)**

Six screenshots with sample sessions. Downloads remain at 0.42.7 EA1.

**[All workspaces, grouped by project](workbenches/README.md)** · Which workspace is waiting? Follow the travel branch in Daily, then check the independent Codex entry. [Switch views](https://canvas.playrill.app/?utm_source=github&utm_campaign=repo#workbenches)

**0.42.7 EA1** · Available on Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64. The canvas and task list come from the 0.40.0 production build. The other screens on this page use the same development snapshot. All data is simulated.

[Try 12 workflows](../USE_CASES.md) · [User guide](../USER_GUIDE.md)

A release is waiting on a CSV check. Three agents have seen the same screenshot. Two other jobs start at the time you wanted a report. Here is how the new views help you decide what to do next.

**[0.42.7 · Early Access · Which agent checked the export?](reports/README.md)** Select the parent to see four linked items. Select its subagent to check the two screen sizes and open `review.md`. Available in 0.42.7 EA1 for Apple Silicon Macs, Windows x64 and Ubuntu 24.04 amd64.

**0.42.7 · Apple Silicon Mac, Windows and Ubuntu** · [Forward one question, track the receipt and withdraw a queued message or request a local stop](forwarding/README.md)

## Follow a shared file

Select **canvas.png**. In this example, two nodes recorded a file change and a third mentioned the image. Follow a link back to the conversation to check the work. Ask Sprig a question from the bottom bar, or open **Next up** without losing your draft.

![A shared image connects three agent nodes. The inspector distinguishes two file changes from a mention. Canvas chat and Next up sit below the graph.](images/canvas.png)

## Start with the result you need

Open **Tasks → Waiting** to find the unfinished CSV check. To return to the launch page instead, search for its site or screenshot. The project card keeps its goal, branches, agents and deliverables together.

![Four sample projects with one waiting data export and two deliverables for the launch page.](images/tasks.png)

## Split one brief into parallel work

> Build a landing page for a hiking club with a trail guide and a member sign-up form.

Review the brief in **Next up**. Design and copy can start together. A third agent uses both replies to propose an implementation and acceptance checks. Inspect the proposed accounts, models and shared excerpts before assigning the steps. Review the page before accepting the work.

![Two independent design and writing steps feed a third implementation step. The three assignments are waiting for approval.](images/plan.png)

## Check the model before you start

For a CSV parser, choose **Suggest a model** in a new Ollama agent. Review or change the suggested local model before pressing **Start**. Some ACP clients can also offer choices when they report a compatible model selector. Client support and sign-in requirements vary.

![The sample Ollama agent suggests a coding model for a CSV parser. The message is still a draft.](images/model.png)

## Catch a busy morning

> Every morning, analyze the US stock market, summarize the news and technical indicators, then write a report.

Canvas suggests **08:00** local time. Change it to **09:00** in the demo to see nearby build jobs. **Schedule reminder** saves a reminder after you confirm. An optional local draft uses your goal and criteria. Supply current data separately. Completing a task leaves the report ready for your review.

![At 09:00, Canvas flags nearby build jobs before the daily reminder is saved.](images/playbook.png)

## Decide which pull request to review

> Which PRs can I merge?

Sprig suggests looking at #41 first. In the sample, #42 depends on that branch and has a conflict. Check the changes and required reviews on GitHub. Each merge needs your confirmation.

![The suggested review order starts with pull request 41, flags a missing review on 43 and shows the conflict on 42.](images/merge.png)
