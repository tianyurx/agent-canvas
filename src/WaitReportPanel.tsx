import { useRef, useSyncExternalStore } from 'react'
import { readReport } from './junitReport'
import { useLanguage } from './teamLanguage'
import type { Relation } from './types'
import { checkStatus, fullRevision, waitKey, type Check } from './waitReport'
import './waitReport.css'

const labels = {
  missing:['Missing report','缺测试报告'], reading:['Reading report…','读取报告中…'],
  invalid:['Invalid report','报告无效'], unknown:['SHA unknown','报告缺少 SHA'],
  conflict:['Mixed SHAs','多个版本'], expected:['Enter SHA','待填审核版本'],
  mismatch:['SHA mismatch','版本不符'], stale:['Stale report','报告已过期'],
  failed:['Tests incomplete','测试未全过'], matched:['Review results','待人工验收'],
} as const

// Window-local. Never save reports, test names, paths or commit IDs to
// storage. A later invocation of the same wait gets a separate check.
let entries: ReadonlyMap<string, Check> = new Map()
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const snapshot = () => entries
export function useWaitReports() { return useSyncExternalStore(subscribe, snapshot) }
export function reportBadge(r: Relation, checks: ReadonlyMap<string, Check>) {
  const check = r.kind === 'wait' && checks.get(waitKey(r))
  return check ? labels[checkStatus(check, r.at)] : undefined
}

function put(key: string, next?: Check) {
  const draft = new Map(entries)
  draft.delete(key)
  if (next) draft.set(key, next)
  entries = draft
  listeners.forEach(fn => fn())
}

export function WaitReport({relation}: {relation: Relation}) {
  const t = useLanguage()
  const key = waitKey(relation)
  const check = useWaitReports().get(key)
  const picker = useRef<HTMLInputElement>(null)
  if (!check) return <button className="toolbar-button wait-add" onClick={() => put(key, {expected:''})}>
    {t('Require a test report','要求测试报告')}
  </button>
  const status = checkStatus(check, relation.at)
  const result = typeof check.report === 'object' ? check.report : undefined
  async function load(file: File) {
    const pending: Check = {expected:entries.get(key)?.expected ?? '', report:'reading'}
    put(key, pending)
    try {
      const {tests, failures, errors, skipped, modified, revision} = await readReport(file, true)
      if (entries.get(key) === pending) put(key, {...pending, report:{tests, failures, errors, skipped, modified, revision: revision ?? 'unknown'}})
    } catch {
      if (entries.get(key) === pending) put(key, {...pending, report:'invalid'})
    }
  }
  return <section className="wait-report" aria-label={t('Report requirement','测试报告要求')}>
    <strong>{t('Test report','测试报告')}</strong>
    <span role="status">{t(labels[status][0], labels[status][1])}</span>
    <label>{t('Commit under review · full SHA','审核的提交 · 完整 SHA')}
      <input disabled={status==='reading'} value={check.expected} spellCheck={false} autoComplete="off"
        placeholder={t('40 or 64 hex digits','40 或 64 位十六进制')}
        onChange={e=>put(key, {...check,expected:e.currentTarget.value.trim().slice(0,128)})}/>
    </label>
    {check.expected && !fullRevision(check.expected) && <small role="alert">{t('Use the full commit SHA.','请填写完整提交 SHA。')}</small>}
    <input ref={picker} type="file" hidden aria-label={t('Wait report XML','等待报告 XML')} accept=".xml,application/xml,text/xml"
      onChange={e=>{ const f=e.currentTarget.files?.[0]; e.currentTarget.value=''; if (f) void load(f) }}/>
    <button className="toolbar-button" disabled={status==='reading'} onClick={()=>picker.current?.click()}>
      {check.report ? t('Replace report','更换报告') : t('Choose report','选择报告')}
    </button>
    <small>{t('JUnit XML up to 1 MiB. Each test must be covered by a full SHA property.','JUnit XML，最大 1 MiB。每项测试须有完整 SHA 属性，可继承。')} GIT_COMMIT / GITHUB_SHA / CI_COMMIT_SHA</small>
    {result && <div>
      {typeof result.revision==='object' && <code>{t('Report','报告')} · {result.revision.sha}</code>}
      {result.tests-result.failures-result.errors-result.skipped}/{result.tests} {t('passed','通过')}
      {status==='matched' && <p>{t('SHA matches. Verify the CI run and task before accepting.','SHA 一致。验收前请核对 CI 运行和任务。')}</p>}
    </div>}
    <small>{t('This window only. Compares declared IDs. Never releases a wait or approves work.','仅当前窗口。只核对声明的版本号，不会解除等待或自动验收。')}</small>
    <button className="wait-clear" onClick={()=>put(key)}>{t('Remove check','移除核对')}</button>
  </section>
}
