import {useId, useMemo, useRef} from 'react'
import {ArrowRight, ChevronDown, GitPullRequest} from 'lucide-react'
import sprig from '../docs/chat-sprig/compact.svg'
import {mergeGuide,type GuideRow} from './mergeGuide'
import type {Branch,Pull,Snapshot} from './forgeTypes'
import './mergeReview.css'

const reasons:Record<NonNullable<GuideRow['hold']>,[string,string]>={
  partial:['Refresh the full branch and PR list.','刷新并核对完整分支和 PR 列表。'],
  ambiguous:['Check the source and competing targets.','请核对源分支和多个合并目标。'],
  cycle:['Resolve the circular targets first.','先核对循环指向的合并目标。'],
  missing:['A branch is missing. Refresh the list.','分支信息不全，请刷新。'],
  stale:['The revisions no longer match. Refresh.','提交版本不一致，请刷新。'],
  draft:['Finish the draft first.','先完成草稿。'],
  conflict:['Resolve the conflict and refresh.','处理冲突后刷新。'],
  changes:['Address requested changes first.','先回应评审提出的修改。'],
  behind:['Update the branch against its base.','先同步目标分支的更新。'],
  checks:['Review the failed checks on GitHub.','请在 GitHub 核对失败的检查项。'],
  blocked:['Check repository rules on GitHub.','合并受阻，请核对仓库规则。'],
  unknown:['Check merge status on GitHub.','请在 GitHub 核对合并状态。'],
  approval:['Verify approval on GitHub.','审批尚未确认，请在 GitHub 核对。'],
  parent:['Recheck the target after its review.','目标分支完成审核后再核对。'],
  base:['Confirm the non-default target manually.','请手动核对非默认目标分支。']
}

type Props={
  snapshot:Snapshot
  zh:boolean
  open:boolean
  busy:boolean
  toggle:()=>void
  inspect:(p:Pull)=>void
  review:(p:Pull,head:Branch,base:Branch)=>void
}

export function MergeReview({snapshot,zh,open,busy,toggle,inspect,review}:Props){
  const plan=useMemo(()=>mergeGuide(snapshot),[snapshot])
  const {items,next,incomplete}=plan
  const id=useId()
  const heading=useRef<HTMLButtonElement>(null)
  const t=(en:string,cn:string)=>zh?cn:en
  function detail(row:GuideRow){
    if(row.hold==='blocked'&&row.pull.review==='REVIEW_REQUIRED')
      return t('GitHub requires a review. Request one before merging.','GitHub 要求先完成评审，请邀请审核人。')
    if(row.hold==='conflict'&&row.pull.review==='CHANGES_REQUESTED')
      return t('Resolve the conflict and address requested changes.','需要处理冲突和评审提出的修改。')
    if(row.hold)return t(...reasons[row.hold])
    if(row!==next)return t('Recheck after the next merge.','下次合并后请重新核对。')
    return t('Approved and clean at last refresh.','上次刷新时已获批准，未发现合并冲突。')+
      (row.children?t(' Open PRs targeting this branch · '+row.children,'另有 '+row.children+' 个 PR 指向这个分支。'):'')
  }
  const summary=incomplete?t('Incomplete list','列表不完整'):
    !items.length?t('No open PRs here','没有待处理的 PR'):
    next?t('Start with #','先看 #')+next.pull.number:t('Review needed','需要核对')
  return <section className="mg" aria-label="Sprig merge guide" data-open={open} lang={zh?'zh-CN':'en'}>
    <button type="button" className="mg-toggle" ref={heading} disabled={busy} onClick={toggle} aria-expanded={open} aria-controls={id}>
      <img src={sprig} width={19} height={19} alt=""/>
      <strong>{t('Sprig · Merge order','小枝 · 合并顺序')}</strong>
      <span>{summary}</span>
      <ChevronDown size={15} aria-hidden/>
    </button>
    <div id={id} hidden={!open} className="mg-plan">
      <p>{incomplete?t('Refresh or check GitHub. The branch or PR list is incomplete or ambiguous.',
        '分支或 PR 信息不完整或存在歧义，请刷新或在 GitHub 核对。'):
        !items.length?t('No open same-repository pull requests in this view.','当前视图没有同一仓库内的待处理 PR。'):
        t('Based on open PRs in this repository. Verify the diff and checks on GitHub. Each merge needs your confirmation.',
          '根据当前仓库内的开放 PR 排序。请在 GitHub 核对改动和检查结果，每次合并都需要你确认。')}</p>
      {!!items.length&&<ol>
        {items.map((item,i)=>{
          const {pull,head,base,hold,parent}=item
          const first=item===next&&head&&base
          return <li key={pull.number+'-'+i} data-first={!!first}>
            <div className="mg-row">
              <div className="mg-detail">
                <strong><GitPullRequest size={14} aria-hidden/>#{pull.number} <bdi>{pull.title}</bdi></strong>
                <div className="mg-path"><bdi>{pull.head}</bdi><ArrowRight size={13} aria-hidden/><bdi>{pull.base}</bdi></div>
                <p>{detail(item)}
                  {parent!==undefined&&!['cycle','stale','ambiguous','missing'].includes(hold??'')&&
                    t(' Target branch has PR #'+parent+'. Review it first.','建议先核对目标分支的 #'+parent+'。')}
                </p>
              </div>
              <div className="mg-actions">
                {first&&<button type="button" className="mg-review" disabled={busy} onClick={()=>review(pull,head,base)}>
                  {t('Review #','预览合并 #')}{pull.number}</button>}
                {head&&<button type="button" disabled={busy} onClick={()=>inspect(pull)}>{t('Inspect #','查看 #')}{pull.number}</button>}
              </div>
            </div>
          </li>
        })}
      </ol>}
      <button type="button" className="mg-return" disabled={busy} onClick={()=>{toggle();heading.current?.focus()}}>{t('Back to branches','返回分支列表')}</button>
    </div>
  </section>
}
