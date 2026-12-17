import type { Relation } from './types.ts'
import type { TestSummary } from './junitReport.ts'

// Only a full object name is suitable for equality. A property is an
// assertion by the report producer, not authentication of the CI job.
export const fullRevision = (value: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value) && !/^0+$/.test(value)
export type ReportRevision = 'unknown' | 'conflict' | { sha: string }
export type Check = {
  expected: string
  report?: 'reading' | 'invalid' | Pick<TestSummary, 'tests'|'errors'|'skipped'|'failures'|'modified'> & {revision: ReportRevision}
}
export const waitKey = (r: Relation) => JSON.stringify([r.kind, r.source, r.target, r.at, r.count])

// Called only on an already validated JUnit tree. Every test needs an
// unambiguous revision from its own properties or an enclosing suite.
export function reportRevision(root: Element): ReportRevision {
  let missing = false, invalid = false
  const ids = new Set<string>()
  function walk(node: Element, inherited: boolean) {
    const children = Array.from(node.children)
    let covered = inherited
    for (const props of children) {
      if (props.tagName !== 'properties') continue
      for (const prop of props.children) {
        if (!/^(?:GIT_COMMIT|GITHUB_SHA|CI_COMMIT_SHA)$/i.test(prop.getAttribute('name') ?? '')) continue
        const sha = prop.getAttribute('value')?.trim().toLowerCase() ?? ''
        if (!fullRevision(sha) || prop.textContent?.trim()) invalid = true
        else { ids.add(sha); covered = true }
      }
    }
    if (node.tagName === 'testcase' && !covered) missing = true
    for (const child of children) if (['testsuite','testcase','testsuites'].includes(child.tagName)) walk(child, covered)
  }
  walk(root, false)
  if (ids.size > 1) return 'conflict'
  if (missing || invalid || !ids.size) return 'unknown'
  return {sha: [...ids][0]}
}

export function checkStatus(check: Check, requested: number) {
  const report = check.report
  if (!report) return 'missing'
  if (typeof report === 'string') return report
  if (typeof report.revision === 'string') return report.revision
  if (!fullRevision(check.expected)) return 'expected'
  if (report.revision.sha !== check.expected.toLowerCase()) return 'mismatch'
  if (!Number.isFinite(report.modified) || report.modified < requested || report.modified > Date.now()+60000) return 'stale'
  if (!report.tests || report.failures || report.skipped || report.errors) return 'failed'
  return 'matched'
}
