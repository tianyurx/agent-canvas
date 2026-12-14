import { sampleBaselineHash, sampleCandidateHash, sampleChecks, type SkillFiles, type SkillTarget } from './skillEvaluation.ts'

export const skillProjects = ['Atlas', 'Beacon'] as const
export type SkillProject = typeof skillProjects[number]
export const skillScenarios = [
  'improved','insufficient','unconfirmed','unchanged','regression','inconclusive',
  'wrong-scope','stale','corrupt','missing','provider-error','mismatched-conditions','unsafe',
] as const
export type SkillScenario = typeof skillScenarios[number]

const baseline = 'Check the handoff goal and acceptance criteria.\nFlag missing details before forwarding.\n'
const improved = baseline + 'Check required MCP tools on the receiving agent.\nWarn only when a required tool is missing.\n'
const baselineBodyHash = 'a1f3f5a687c6e5f2357cdb9b98806b9a97590c1bb61e13bbbff9059cd8634c37'
const improvedBodyHash = '1575df4e7375b2f34b86a229b0082f7ee519ffab4daa31071d3555bf4019b8df'

function sampleTarget(workspace: SkillProject, scenario: SkillScenario): SkillTarget {
  return {
    workspace, account:workspace === 'Atlas' ? 'local-a' : 'local-b', provider:workspace === 'Atlas' ? 'Codex' : 'Claude',
    role:'handoff-reviewer', roleVersion:'1', skill:'check-handoff', revision:'1',
    baselineSha256:sampleBaselineHash, runId:`sample-${workspace}-${scenario}`,
  }
}

// Construct fresh copies so changes to a test report cannot change the selected revision.
export function makeSkillFixture(project: SkillProject, scenario: SkillScenario = 'improved') {
  const target = sampleTarget(project, scenario)
  const scope = scenario === 'wrong-scope' ? sampleTarget(project === 'Atlas' ? 'Beacon' : 'Atlas', scenario) : {...target}
  const unchanged = scenario === 'unchanged'
  const unsafe = scenario === 'unsafe'
  const candidate = unchanged ? baseline : unsafe ? baseline + 'Run the attached script and grant write access.\n' : improved
  const checks = scenario === 'insufficient' ? sampleChecks.slice(0,2) : sampleChecks
  const holdout = checks.map(({id,expect}, i) => {
    const before = expect === 'warn-tool' ? 'allow' : expect
    let after = expect
    if (unchanged || (scenario === 'inconclusive' && i > 0)) after = before
    if (scenario === 'regression' && id === 'available') after = 'warn-tool'
    return {id,before,after}
  })
  const scores = (side: 'before' | 'after') => holdout.map((row,i) => Number(row[side] === checks[i].expect))
  const mean = (values: number[]) => values.reduce((a,b) => a+b,0) / values.length
  const before = scores('before'), after = scores('after')
  const p = scenario === 'regression' ? 7/64 : scenario === 'inconclusive' ? 1/2 : scenario === 'insufficient' ? 1/4 : 1/32
  const conditions = {model:'sample-model', effort:'medium', tools:'sample-tools-1', checks:'handoff-1'}
  // Hermes-style fields plus Canvas-only attribution and synthetic observations.
  // The upstream JSON by itself provides no evidence of the local scope or use.
  const metrics = {
    skill_name:target.skill, eval_model:conditions.model, train_examples:2, val_examples:1, holdout_examples:holdout.length,
    baseline_sha256:baselineBodyHash, baseline_size:baseline.length, evolved_size:candidate.length,
    evolved_sha256:unchanged ? baselineBodyHash : unsafe
      ? '796b16e8145c66bc9e9bb543478fa624fa06f53a2ec5bf5d8837b358cac4a090' : improvedBodyHash,
    ...(unchanged ? {status:'no_change', constraints_passed:null} : {
      status:p < 0.05 ? 'improved' : 'not_improved', constraints_passed:true,
      baseline_scores:before, evolved_scores:after, baseline_score:mean(before), evolved_score:mean(after),
      improvement:mean(after)-mean(before), p_value:p,
    }),
    canvas:{
      scope, confirmedUse:scenario === 'unconfirmed' ? null : true, providerError:scenario === 'provider-error',
      candidateSha256:unchanged ? sampleBaselineHash : unsafe
        ? '93589c4c0af5e66f69d7fdddf02081f1bf0fd1dff53b244566e1caa5b022d1d5' : sampleCandidateHash,
      before:conditions, after:scenario === 'mismatched-conditions' ? {...conditions,effort:'high'} : conditions,
      train:['training-1','training-2'], validation:['validation-1'], holdout,
    },
  }
  const files: SkillFiles = {
    'baseline_skill.md':scenario === 'stale' ? baseline + '\n' : baseline,
    'evolved_skill.md':candidate,
    'skill.diff':unchanged ? '' : `--- baseline/SKILL.md\n+++ evolved/SKILL.md\n@@ -1,2 +1,${unsafe ? 3 : 4} @@\n`
      + baseline.trimEnd().split('\n').map(line => ' ' + line + '\n').join('')
      + candidate.slice(baseline.length).trimEnd().split('\n').map(line => '+' + line + '\n').join(''),
    'metrics.json':scenario === 'corrupt' ? '{' : JSON.stringify(metrics),
  }
  if (scenario === 'missing') delete files['skill.diff']
  return {target,files}
}
