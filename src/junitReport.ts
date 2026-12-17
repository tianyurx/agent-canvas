import { reportRevision, type ReportRevision } from './waitReport.ts'

// Read a single user-selected report in memory. Only retain counts and a
// small number of case names. Paths, properties and diagnostic output stay out.
const limit = 1024 * 1024
const unsupported = 'Use a JUnit XML report with individual test cases and matching totals.'
const invalid = (): never => { throw Error(unsupported) }

type Counts = { tests: number; failures: number; errors: number; skipped: number }
export type TestSummary = Counts & { issues: string[]; modified: number; name: string; revision?: ReportRevision }

export type Report = { pending: true } | { error: string } | { result: TestSummary; confirmed: boolean }

export function reportStatus(report: Report | undefined, started: number, newerAt = 0) {
  const result = report && 'result' in report ? report.result : undefined
  const stale = !!result && (!Number.isFinite(result.modified) || result.modified < started || result.modified > Date.now() + 60000)
  const newerFile = !!result && newerAt > result.modified
  const clean = !!result && result.tests > 0 && !stale && !newerFile && !result.errors && !result.failures && !result.skipped
  const pendingReport = !!report && !(clean && 'confirmed' in report && report.confirmed)
  return { result, stale, newerFile, clean, blocked: pendingReport }
}

function matchesCounts(element: Element, counts: Counts) {
  for (const key of Object.keys(counts) as (keyof Counts)[]) {
    const value = element.getAttribute(key)
    if (value !== null && (!/^\d+$/.test(value) || Number(value) !== counts[key])) invalid()
  }
  for (const key of ['disabled', 'flaky', 'cancelled', 'pending']) {
    if (element.hasAttribute(key) && element.getAttribute(key) !== '0') invalid()
  }
}

function children(node: Element): Element[] {
  for (const child of node.childNodes) {
    if ((child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) &&
      child.textContent?.trim()) invalid()
  }
  return Array.from(node.children)
}

function metadata(node: Element) {
  if (node.tagName === 'system-out' || node.tagName === 'system-err') return !node.childElementCount
  return node.tagName === 'properties' &&
    Array.from(node.children).every(child => child.tagName === 'property' && !child.childElementCount)
}

function outcome(test: Element): 'failures' | 'errors' | 'skipped' | null {
  const markers = children(test).filter(child => !metadata(child))
  if (!test.getAttribute('name')?.trim() || markers.length > 1 || markers[0]?.childElementCount) invalid()
  const state = test.getAttribute('status')?.toLowerCase()
  const result = test.getAttribute('result')?.toLowerCase()
  if (state && !['run','passed','pass','completed'].includes(state)) invalid()
  if (result && !['completed','passed','pass'].includes(result)) invalid()
  if (test.hasAttribute('success') && test.getAttribute('success') !== 'true') invalid()
  switch (markers[0]?.tagName) {
    case 'failure': return 'failures'
    case 'error': return 'errors'
    case 'skipped': return 'skipped'
    case undefined: return null
    default: return invalid()
  }
}

function summarize(node: Element, issues: string[], depth = 0): Counts {
  if (node.hasAttribute('success') && node.getAttribute('success') !== 'true') invalid()
  if (node.hasAttribute('status') || node.hasAttribute('result')) invalid()
  if (depth > 12 || !['testsuite','testsuites'].includes(node.tagName)) invalid()
  const counts = {tests: 0, failures: 0, errors: 0, skipped: 0}
  for (const item of children(node)) {
    if (metadata(item)) continue
    if (item.tagName === 'testcase') {
      counts.tests++
      const kind = outcome(item)
      if (kind) {
        counts[kind]++
        if (issues.length < 5) {
          const name = item.getAttribute('name')!.replace(/[\s\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,120)
          issues.push((kind === 'errors' ? 'Error' : kind === 'failures' ? 'Failed' : 'Skipped') + ' · ' + name)
        }
      }
    } else {
      const nested = summarize(item, issues, depth + 1)
      counts.tests += nested.tests
      counts.errors += nested.errors
      counts.failures += nested.failures
      counts.skipped += nested.skipped
    }
  }
  matchesCounts(node, counts)
  return counts
}

export async function readReport(file: File, checkRevision = false): Promise<TestSummary> {
  if (!file.size || file.size > limit) throw Error('Choose a nonempty JUnit XML report up to 1 MiB.')
  let xml: string
  try {
    xml = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
  } catch { throw Error('Could not read this file as UTF-8. Export a new report.') }
  // Reject DTDs and processing instructions before parsing. Never attach
  // report markup to the page, resolve linked files or follow attachments.
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|\sxmlns[:= \t\n\r]/i.test(xml) || xml.includes('\0')) invalid()
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.doctype || doc.getElementsByTagName('parsererror').length) invalid()
  const issues: string[] = []
  const counts = summarize(doc.documentElement, issues)
  if (!counts.tests) throw Error('No individual test results found. Choose a report with completed tests.')
  const name = file.name.replace(/[\s\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,96)
  return {...counts, issues, modified: file.lastModified, name, ...(checkRevision ? {revision: reportRevision(doc.documentElement)} : {})}
}
