# Team template library

[Open the library](https://canvas.playrill.app/templates.html) · [简体中文](README.zh-CN.md) · [Create a template](https://canvas.playrill.app/templates.html#authors) · [File format](FORMAT.md)

A web template gives a team one goal, up to four roles, a handoff order and a way to check each result. Google research uses historical filings. Other exercises use sample data. The web page runs no agents and uploads no files.

| Open an example | What to check | JSON |
| --- | --- | --- |
| [Google equity research](teams/canvas/google-equity/v1.en.json) | Which grew faster and which added more sales, Search or Cloud? [Four-role walkthrough](../docs/team-runs/README.md) | [en](teams/canvas/google-equity/v1.en.json) |
| [AI equity research](https://canvas.playrill.app/templates.html#canvas/equity-lab) | Have a backtester and an auditor independently verify three simulated trades. Does the result hold up after costs? | [en](teams/canvas/equity-lab/v1.en.json) |
| [Release readiness](https://canvas.playrill.app/templates.html#canvas/release-check) | Does the supplied evidence support shipping this release, and which risks remain? | [en](teams/canvas/release-check/v2.en.json) |
| [60-second explainer](https://canvas.playrill.app/templates.html#canvas/short-video) | Do the shots support the claims in the script? | [en](teams/canvas/short-video/v1.en.json) |
| [Short video · The first 2 seconds](https://canvas.playrill.app/templates.html#canvas/opening-review) | Would you stay for five seconds? Compare four openings without seeing the metrics. | [en](teams/canvas/opening-review/v1.en.json) |
| [Store listing](https://canvas.playrill.app/templates.html#canvas/store-listing) | Which bag features are actually documented? | [en](teams/canvas/store-listing/v1.en.json) |
| [Pricing study](https://canvas.playrill.app/templates.html#canvas/pricing-study) | When does the cheapest plan change with team size? | [en](teams/canvas/pricing-study/v1.en.json) |
| [Feedback triage](https://canvas.playrill.app/templates.html#canvas/feedback-triage) | Which reports describe the same bug? What still needs evidence? | [en](teams/canvas/feedback-triage/v1.en.json) |
| [Opus Planner + Astra Workers](https://canvas.playrill.app/templates.html#canvas/opus-astra) | Does shipping make a $49 cart eligible for a coupon? What happens on the second click? | [en](teams/canvas/opus-astra/v1.en.json) |
| [One builds, one reviews](https://canvas.playrill.app/templates.html#canvas/dual-review) | What else should the reviewer check after removing duplicates? | [en](teams/canvas/dual-review/v1.en.json) |

**Try a workflow with sample data.** [Would you ship a 29-row export from 30 orders?](https://canvas.playrill.app/release-check.html?utm_source=github) · [Which product leaves more after costs?](https://canvas.playrill.app/shop-daily.html?utm_source=github) Start in your browser. Copy the example into a connected chat when you want to run it.

### From the gallery to your chat · 0.43.3

All ten official [gallery examples](https://canvas.playrill.app/templates.html) share their codes with the local MCP catalog. The 13 earlier workflows keep their codes, including `shop-daily`. Community JSON stays separate until reviewed.

1. Open an example. Under **Codex / Claude Code**, copy the prompt that saves a local copy into a connected chat. Confirm the exact code. If the result is missing or ambiguous, stop and check the installed version.
2. Review the local copy. Saving a copy preserves existing edits. Check the roles and inputs before running. A named role does not grant model or account access.
3. To try `release-check` in 0.44.0 or later, paste a summary of the changes, the test evidence as text and the known issues as `evidence`. The review works from that text, names the evidence it used and lists the open risks. In 0.43.3 this template is the CSV export exercise below, and the evidence is its commit, row counts and last IDs. In both versions it cannot read CI or approve a release, and a green result in your text does not prove your CI is trustworthy. You decide. Select a JUnit XML file by hand in the desktop app.

   Sample input, a CSV export that lost its last row:

   ```text
   Version 2.4.1. Summary: the CSV export now sorts by timestamp, then sequence number.
   Test evidence: commit b92f. 30 orders in, 29 rows out before the fix. After the fix 30 rows, final ID 30. No test for two orders with the same timestamp.
   Known issues: a repeated export has not been tried.
   ```
4. For `shop-daily`, provide `sales` and optionally `costs`. From 0.44.0 Canvas computes sales less ads and product cost when the run starts, without a page open. In 0.43.3 the local run page computes them, so keep that page open. A missing cost leaves contribution unknown. Other expenses are excluded. Use anonymized examples and explicitly ask to run in the current chat. A run can use chat quota.


## One builds, one reviews

Remove duplicate IDs in first-seen order. Agent A returns `[1, 2, 3]` for `[3, 1, 3, 2]`. Agent B spots the sort and asks for `[3, 1, 2]`. If the empty list or unchanged input still needs evidence, ask for it. A naming preference alone can wait.

Choose **Customize** to replace the goal and checks. Copy the brief into the desktop app, verify the two steps and models, and turn on **Review before sharing replies**. The exercise uses sample data. In 0.42.19 EA1, hand corrections back manually. Copying the brief does not pin models, trigger retries or publish anything.

[See the illustrated guide](../docs/preview/reviewer/README.md) to select a team in chat, save nested roles, check skills and add a reviewer.

## Bring three answers back to one planner

Start with a coupon brief and acceptance checks. Give it to three independent workers for design, pseudocode and test cases. Each depends only on the planner. Opus 5.5 and GPT-6.3 Astra are suggestions. For those exact models, verify client access and choose the models manually before handing off. Copying the brief does not pin a model.

Review the three excerpts and send them back to the original planner. Ask which answer counts shipping toward the threshold, whether clicking twice changes the total and what evidence is missing. For $49, $50 and $51 carts, expect $53, $49 and $50 respectively. A second click leaves the total unchanged. These are expected values. Passing a real checkout requires test output.

## Use a template today

1. Open a card. Check the input, each instruction and the arrows implied by **After**. In the research example, role 1 freezes the rule. Roles 2 and 3 work independently. Role 4 waits for both and checks their answers.
2. Choose **Copy project brief**. In desktop 0.42.19 EA1, open **Next up → Projects**, select an eligible saved project and paste into **Project brief**. If Projects is missing, first save a project. Use a test project for the example.
3. Check **Automatic breakdown**, dependencies, accounts and proposed models. The desktop infers routing and its own check fields. Template checks travel as text. For dependent steps, enable **Review before sharing replies**. Only choose **Assign** if you want to send work using your configured tools and quota.

**Download JSON** saves the complete plan. Reopen it with **Open JSON** on the web. In 0.42.19 EA1, open **Next up → Team library** and choose **Import JSON** in the editor. Check every role and instruction before use. When a plan cannot fit a brief without losing information, the editor leaves the JSON available and hides the copy button. **Save locally** stores a copy in this browser until you remove it or clear site data. Keep a downloaded copy for backup.

## Contribute by pull request

1. Choose **Customize** on a card or **Create template**. Enter your lowercase GitHub login as publisher and choose a short stable template ID. Use your own example with synthetic inputs. Give each role one specific deliverable and a check another person can repeat.
2. Choose **Preview**. Inspect the entire JSON. Try it in a test project without assigning any work. Use **Download JSON** or **Copy JSON**. The **Add file on GitHub** link opens the target path. Sign in and fork if prompted. Paste only the JSON, including its final newline.
3. Add the file to your fork at `templates/teams/<publisher>/<name>/v1.en.json` or `v1.zh-CN.json` in the same folder. One language is enough. Keep translations together with matching versions and categories. For a revision add a higher version, leaving old files intact.
4. Open a pull request against [main](https://github.com/tianyurx/agent-canvas/compare). Include the intended audience, one test, the expected result, limitations and credits. Submit only new template JSON files. By contributing original work you agree to the [project contribution terms](../CONTRIBUTING.md).

For a test of the simulated research case, check that the final six days select days 15, 17 and 20. Gross is $18, fees are $30 and net is −$12. The reviewer should reject the result. This example does not use live markets or place orders.

## How review works

- The PR check reads added Git blobs as data, compares the publisher with the submitting account and checks the file path, fields, size and dependencies. The `canvas` namespace is reserved for project examples. A passing check does not verify the safety of the instructions.
- Maintainers read all prompts and check attribution, licensing, reproducibility and dependencies. No identifying information, tokens, private paths, tracking links, commands, unrequested external actions, or requests for credentials. Report security concerns [privately](../SECURITY.md).
- After review, merge and a website update, the library displays the latest version of each template. If your language is unavailable it shows the available language. Older files remain on GitHub. Files opened from disk always have an unverified author.

For maintainers, use Node 24 and the repository lockfile on a reviewed checkout. Run `npm ci --ignore-scripts`, `node templates/check.mjs` and `node --test tests/teamGallery.test.mjs`. To build the static pages, run `node templates/tools/build.mjs /path/to/site` in the repository root. Use the site's existing `mark.svg` and navigation pages. Allow the emitted script hash in the host CSP. Check both languages, the preview, copy and JSON round trip before publishing.
