# Is the CSV fix ready to accept?

[简体中文](README.zh-CN.md) · [Try the handoff demo](https://canvas.playrill.app/#demo) · [Check current downloads](https://canvas.playrill.app/#downloads)

**Development preview** · This review workflow is available in the source preview only. The current Windows, Ubuntu and Mac downloads do not include it.

This walkthrough uses sample data. The live Conductor handoff and linked file comparison require macOS. The browser demo covers the earlier step of preparing a handoff.

Claude Code reached its limit halfway through a CSV cleanup. You asked Codex to trim spaces around labels and keep spaces inside quoted fields. A reply arrives. Did it come from the right turn? Did the fix preserve the data?

[![Local history matches. The first report has two passes, a failure and a skipped test. After rework all four tests pass and a person reviews the result.](images/review-flow.png)](images/review-flow.png)

## Check the reply

On a live Claude Code to Codex import, look under **Reply received**. Canvas checks the message, model and final reply against the new turn in local Codex history. This check runs once when the reply arrives.

![Sample Codex reply and a matching local record](images/matched.png)

**Alternative outcome.** [If the record cannot be matched](images/unmatched.png), open the original Codex thread and check the turn before retrying. A delayed write can cause this warning. Canvas keeps the reply and does not resend it automatically.

## Find the missed case

For a Conductor handoff, select a reply in **Handoffs**. For an imported Codex turn, use **Show on canvas → Latest Codex turn**. Open **Your review → Review files & tests**. Both checks are optional.

1. **Compare the file.** On Mac, link the file to the recipient under **Artifacts** and save a baseline in **Git history** before sending. After the reply, choose the file, then **Load Git history → Compare changes**. Loading saves a private revision and starts watching the file. Other people’s edits may appear too.
2. **Check the report.** Run tests in your own tools. Select **Choose report** and open a local UTF-8 JUnit XML file up to 1 MiB. In the first run, `trim()` strips spaces that the CSV needs. One test fails and another is skipped. Choose **Needs rework** to record that decision. Send feedback separately.
3. **Review the next result.** Compare the updated file and open the new report. This time, quoted labels are preserved. Verify that the report covers the current files and task, check the confirmation box and choose **Checks passed** when satisfied. Canvas cannot verify which commit produced the report.

Use **Replace report** for a new run. If a selected check is incomplete or out of date, refresh it or clear your selections to return to manual review. Clearing a check does not make it pass.

| First attempt · 2 of 4 passed | After rework · 4 of 4 passed |
| --- | --- |
| [![The code trims every label. The quoted spaces test fails and the tab separator test is skipped.](images/failed.png)](images/failed.png) | [![The code preserves quoted labels. The reviewer has checked the report and can now record a decision.](images/passed.png)](images/passed.png) |

The Conductor decision stays with its local handoff. The latest imported Codex turn keeps the decision only in the current window. Recording a decision leaves the project files and Git staging area unchanged.
