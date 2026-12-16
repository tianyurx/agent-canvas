# Four agents, one research memo

[简体中文](README.zh-CN.md) · [Google research template](../../templates/teams/canvas/google-equity/v1.en.json) · [Simulated backtest](../../templates/teams/canvas/equity-lab/v1.en.json)

**0.42.20 desktop walkthrough.** The screenshots use simulated sessions and accounts. The financial inputs come from [Alphabet’s FY2025 Form 10-K, Items 7 and 8](https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm). No live quotes or trades are involved.

## 1. Start with the question

Did free cash flow grow as quickly as revenue? Open **Team templates → Google (GOOGL) → Open editable copy**. Read the roles and select **New task from team → Create and review → View team**. Creating the nodes sends nothing. Built-in examples have the source review box selected. Review imported JSON yourself.

![The lead assigns independent analyses to Growth and Valuation before the editor writes the memo](node-en.png)

The lead sets the period and units. Growth compares Search and Cloud. Valuation subtracts capital spending from operating cash flow. The editor needs both replies. The dotted lines show planned dependencies. Select a node to see the brief or check its actual reply.

## 2. Check the handoffs

Choose **Run team → Team and models**. Check the model and account for each role, the prompt and which replies other roles may receive. Leave **Review before sharing replies** on to inspect excerpts at each handoff. Confirm the run only when the destinations are right. A live run can incur provider charges.

Expand **Check your results** in the example to compare your memo. Canvas leaves this answer key out of role prompts. Valuation multiples are hypothetical. The exercise makes no investment recommendation.

![Fixed figures and optional answer key for the cash flow exercise](case-en.png)

## 3. Reuse the setup

From the team run or results, choose **Lock & schedule → Save locked version**. Canvas saves the brief, roles, dependencies, model choices and reusable notes locally. Each run starts with empty chat history. If you explicitly include an example, the corresponding role receives that text. Account access and approvals are excluded.

![Review the saved version, time zone and four model destinations before enabling](schedule-en.png)

Choose **Run once** or **Schedule**. Set a local time for daily, weekdays or weekly runs. **Check models and accounts**, review the recipients and confirm. Keep Canvas open. It skips missed starts and pauses on a blocked run. After a restart, review and authorize again. **Pause schedule** prevents future starts. Current work continues.

## More controls

- Expand a workspace in the sidebar to find a nested agent. In a supported conversation, check the message model and tool mode before sending. Agent mode can change files. [Read the access details](../PRIVACY.md).
- For a single goal, select **Review Auto Run** to inspect the plan, or right-click a node for **Set Rules**, **Evaluate**, **Replay** and **Compare Models**. Check the call and time limits before starting. A text check cannot establish that a factual claim is true.
