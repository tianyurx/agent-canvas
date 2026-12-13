// Provider-neutral policy in a skill. Only the host can start workers or attest to usage.
export function planningSkill(name: string) {
  return `---
name: ` + name + `
description: Plan a multi-part implementation and delegate independent work under the user's time, cost and permission constraints.
---

# Plan and delegate

Act as the parent agent. Own the acceptance criteria, integration and final verification.

1. Define the outcome and one concrete check for each deliverable. Inspect the available tools, worker profiles, permissions, model capabilities, costs and effort levels. Treat unavailable prices or limits as unknown.
2. Split only where it helps. Do small, sequential or overlapping changes yourself. For independent tasks, identify prerequisites and assign non-overlapping files. Keep work on the critical path moving while workers run.
3. Choose the lowest expected total cost that meets the quality bar and deadline. Estimate planning, context transfer, execution, review and retries. For parallel tasks, estimate elapsed time from the longest dependent path. Do not equate low latency with low price.
4. Match reasoning effort to each job, independently of model price.
   - Low effort for bounded lookups, mechanical edits and running known tests.
   - Medium effort for scoped implementations with clear behavioral tests.
   - High effort for ambiguous failures, architecture and risky integration.
   Prefer an available specialist with a good record on that task type. Use native controls only when supported. Otherwise inherit defaults and report the limitation.
5. When delegation is authorized and supported, start independent workers in parallel within the available budget and concurrency limit. Give each its task, permitted files, essential context, acceptance test and stop condition. Do not share credentials or grant extra privileges. If delegation is unavailable, execute the plan locally.
6. Inspect actual changes and run acceptance tests. On failure, isolate the cause and raise effort for the failing step only if the budget allows. Stop repeated retries and report unresolved blockers. Preserve unrelated edits.
7. Report verified results and remaining gaps. Separate requested settings from observed model and effort. Record elapsed time, usage and charges only when available. Claim savings only against a comparable successful baseline that includes all overhead.
`
}

export function subagentProfile(name: string, provider: string, effort: string, model: string) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error('Invalid subagent name.')
  if (model && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(model)) throw new Error('Use a model identifier supported by your provider.')
  if (!['inherit','low','medium','high'].includes(effort)) throw new Error('Select a supported reasoning effort.')
  const description = ({
    low: 'Handle mechanical changes and focused checks with clear acceptance criteria.',
    medium: 'Implement scoped changes and verify behavior with focused tests.',
    high: 'Investigate complex failures and review high-impact changes with evidence.',
    inherit: 'Complete a bounded part of the parent agent’s implementation plan.',
  } as Record<string, string>)[effort]
  const instructions = 'Work only within the files and permissions assigned by the parent. Follow the acceptance criteria. ' +
    'Preserve other edits. If scope conflicts or required context is missing, report the blocker. ' +
    'Return a concise summary of changed files, checks run, results and remaining risks. Do not delegate further.'
  if (provider === 'Codex') {
    return [
      'name = ' + JSON.stringify(name.replaceAll('-', '_')),
      'description = ' + JSON.stringify(description),
      ...(model ? ['model = ' + JSON.stringify(model)] : []),
      ...(effort !== 'inherit' ? ['model_reasoning_effort = ' + JSON.stringify(effort)] : []),
      'developer_instructions = ' + JSON.stringify(instructions), '',
    ].join('\n')
  }
  if (provider !== 'Claude') throw new Error('Select a supported provider.')
  return ['---', 'name: ' + JSON.stringify(name), 'description: ' + JSON.stringify(description),
    ...(model ? ['model: ' + JSON.stringify(model)] : []),
    ...(effort !== 'inherit' ? ['effort: ' + effort] : []), '---', '', instructions, ''].join('\n')
}
