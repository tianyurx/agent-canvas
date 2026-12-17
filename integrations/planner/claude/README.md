# Agent Canvas Planner

Turn a project brief into a task map, a checklist for each handoff and a decision about what counts as done. Planner works inside your chat. Give it the people or agents involved, what you need to deliver and any constraints you already know.

## Try a release review

> Sam is building a CSV export. Jules owns the expected values. Mia reviews the last row before release. What can start in parallel, and what should Mia receive?

Planner can propose two parallel tasks and one review. Sam supplies an export with its build ID. Jules supplies the expected row and the specification revision. Mia compares the two and records any mismatch. If the versions are missing, the review stays open.

## Two more examples

> The developer saw a layout bug in build 41. QA says it passed in build 40. Write a handoff to the reviewer.

The note should identify both builds, keep the issue open and ask for the same check on build 41.

> Design needs the final copy to finish a page. The writer wants the final page before drafting copy. How can we unblock them?

The plan should show the circular wait and propose a draft or a layout constraint that lets one person start.

## Troubleshooting

If a plan is too general, add one expected output and name the person who accepts it. If the diagram wraps on a small screen, ask for a numbered list of tasks with their prerequisites. If the skill is unavailable, check that Agent Canvas Planner is enabled in your current workspace. The examples above use fictional project details and need no test account.

## Scope and privacy

This edition drafts plans in chat. It does not run tasks, access your workspace, install software or send messages. It needs no separate account or API key. Your chat provider processes your prompt and response. Share only the information needed to plan the work.

[Privacy](https://github.com/tianyurx/agent-canvas/blob/planner-directory/integrations/planner/PRIVACY.md) · [Terms](https://github.com/tianyurx/agent-canvas/blob/planner-directory/integrations/planner/TERMS.md) · [Report an issue](https://github.com/tianyurx/agent-canvas/issues)
