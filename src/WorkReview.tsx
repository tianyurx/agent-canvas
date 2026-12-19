import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Diff } from './AgentFiles'
import { codeAddress, type Artifact } from './artifacts'
import { reviewCode, supportsHistory, useCodeWatches, watchCode, type Snapshot } from './codeProtection'
import { reportStatus, type Report } from './junitReport'
import { ReportPicker } from './ReportPicker'
import type { ReviewResult } from './types'
import { profiles } from './profileData'
import { chatLanguage } from './CanvasComposer'
import './workReview.css'

export type CheckScope = { artifacts: Artifact[]; targetKey: string; started: number }
type Comparison = { address: string; file: Snapshot; text: string }

const native = isTauri()
const stamp = (at: number) => new Date(at).toLocaleString()
const supported = (address: string) => codeAddress(address) || (address.startsWith('/') && /\.html?$/i.test(address))

// Mounted for one reply only. Report contents and comparisons never enter
// the handoff record, model context or performance history.
export function WorkReview({ artifacts, targetKey, started, decide }: CheckScope & {
  decide: (value: ReviewResult) => void
}) {
  const watches = useCodeWatches()
  const zh = useSyncExternalStore(profiles.subscribe, chatLanguage)
  const l = (en: string, cn: string) => zh ? cn : en
  const [address, select] = useState('')
  const [comparison, show] = useState<Comparison>()
  const [busy, setBusy] = useState(false)
  const [checking, verify] = useState(false)
  const [issue, warn] = useState('')
  const [report, setReport] = useState<Report>()
  const linked = supportsHistory ? artifacts.filter(item => supported(item.address) &&
    item.links.some(link => link.key === targetKey)) : []
  const enrolled = linked.some(item => item.address === address)
  const watch = enrolled ? watches.get(address) : undefined
  const file = watch?.file
  // A deletion before the handoff is a boundary, never skip past it.
  const prior = file?.history.find(row => row.at > 0 && row.at < started)
  const baseline = prior?.kind === 'missing' ? undefined : prior
  const current = !!comparison && comparison.address === address && comparison.file === file &&
    !watch?.loading && !watch?.issue && !issue
  const newerAt = file?.history[0]?.at
  const { result, blocked: pendingReport } = reportStatus(report, started, newerAt)
  const pendingFile = !!address && !current
  const blocked = pendingReport || pendingFile || busy || checking
  const generation = useRef(0)

  // An in-flight disk check must not record a decision after navigating
  // away, replacing a report or changing the selected file.
  useLayoutEffect(() => () => { generation.current++ }, [address, watch, report, enrolled])

  async function accept() {
    if (blocked) return
    if (!address) return decide('accepted')
    if (!comparison || !file || !baseline) return
    const request = generation.current
    verify(true)
    try {
      const latest = await reviewCode(address, file, baseline.id)
      if (request !== generation.current) return
      if (latest === comparison.text) decide('accepted')
      else warn(l('The comparison changed. Refresh history and compare again.', '对比的内容变了。请刷新历史后再对比一次。'))
    } catch {
      if (request === generation.current) warn(l('File changed. Refresh history and compare again.', '文件变了。请刷新历史后再对比一次。'))
    } finally { verify(false) }
  }

  function clearFile() {
    select('')
    warn('')
    show(undefined)
    if (result) setReport({result, confirmed:false})
  }

  async function compare() {
    if (!address || !file || !baseline || busy) return
    warn('')
    show(undefined)
    setBusy(true)
    if (result) setReport({result, confirmed:false})
    try {
      const text = await reviewCode(address, file, baseline.id)
      show({address, file, text})
    } catch { warn(l('File or history changed. Refresh history and compare again.', '文件或历史变了。请刷新历史后再对比一次。')) }
    finally { setBusy(false) }
  }

  return <>
    <details className="work-checks">
      <summary>{l('Review files & tests', '查看文件和测试')}{blocked ? l(' · Check needed', ' · 需要检查') : ''}</summary>
      {supportsHistory && <section aria-label={l('Linked file changes', '已关联文件的改动')}>
        <b>{l('Recipient’s files', '接收方的文件')}</b>
        {linked.length > 0 ? <>
          <select aria-label={l('Linked source file', '已关联的源文件')} title={address} value={address} disabled={busy || checking}
            onChange={event => { clearFile(); select(event.target.value) }}>
            <option value="">{l('Choose a file…', '选择一个文件…')}</option>
            {!!address && !enrolled && <option value={address}>{l('Link unavailable', '关联已失效')}</option>}
            {linked.map(item => <option key={item.id} value={item.address}>{item.address}</option>)}
          </select>
          <small>{l('Changes may include other edits.', '改动里可能包含别的修改。')}</small>
        </> : <small>{l('No linked source files in view. Link a file in Artifacts to review its history here.', '当前没有已关联的源文件。在 Artifacts 里关联一个文件，就能在这里查看它的历史。')}</small>}
        {address && <>
          {!enrolled && <code>{address}</code>}
          {!enrolled ? <small role="alert">{l('The file link changed. Choose another file.', '文件关联变了。请选另一个文件。')}</small> : <>
            {!native && <small>{l('Sample Git history only. No disk access.', '这里只是示例 Git 历史，不读取磁盘。')}</small>}
            {watch?.loading ? <small role="status">{l('Checking history…', '正在检查历史…')}</small> : watch?.issue ?
              <small role="alert">{watch.issue}</small> : file && (!baseline ?
                <small>{l('No saved contents before the turn. Check the original project.', '这一轮之前没有保存过内容。请到原项目里检查。')}</small> : <>
                  <small>{l('Saved', '保存于')} {stamp(baseline.at)} · {baseline.id.slice(0,8)} → {file.exists ? l('current file', '当前文件') : l('missing file', '文件已不存在')}</small>
                  <button type="button" className="toolbar-button" disabled={busy || checking} onClick={() => void compare()}>
                    {busy ? l('Comparing…', '正在对比…') : l('Compare changes', '对比改动')}
                  </button>
                </>)}
            {current && comparison && (comparison.text ? <Diff text={comparison.text}/> :
              <small role="status">{file?.exists ? l('The saved and current contents match.', '保存的内容和当前内容一致。') : l('An empty file was removed.', '一个空文件被删除了。')}</small>)}
            {(issue || (comparison && !current)) && <small role="alert">{issue || l('File changed. Compare again.', '文件变了。请再对比一次。')}</small>}
            {native && <small>{l('Loading saves a private Git revision and starts a local watch.', '加载时会保存一个只在本机的 Git 版本，并开始在本机监视这个文件。')}</small>}
            <button type="button" className="toolbar-button" disabled={busy || checking || watch?.loading}
              onClick={() => { warn(''); show(undefined); watchCode(address) }}>{watch ? l('Refresh history', '刷新历史') : l('Load Git history', '加载 Git 历史')}</button>
          </>}
          <button type="button" className="toolbar-button" disabled={busy || checking} onClick={clearFile}>{l('Clear file', '清除文件')}</button>
        </>}
      </section>}
      <ReportPicker report={report} started={started} newerAt={newerAt} pendingFile={pendingFile} checking={busy || checking}
        change={(expected,next) => setReport(current => current === expected ? next : current)}/>
      <small>{l('Clear selections to review manually. Only your decision is kept.', '清除选择后可以自己手动检查。只保留你的决定。')}</small>
    </details>
    <button className="toolbar-button" disabled={blocked} onClick={() => void accept()}>{checking ? l('Checking file…', '正在检查文件…') : l('Checks passed', '检查通过')}</button>
    <button className="toolbar-button" onClick={() => decide('rework')}>{l('Needs rework', '需要返工')}</button>
  </>
}
