import { Fragment, useId, useState } from 'react'
import { ChevronDown, CircleAlert, GitCompareArrows } from 'lucide-react'
import { hasRuleContent, missingRule, refPin, refStatus, ruleKeys, ruleText, unresolvedRefs, type RuleFields, type RuleKey } from './handoffRuleChange'

export type RuleStatus = 'none' | 'current' | 'stale' | 'edited' | 'other'

type Props = {
  zh: boolean
  fields: RuleFields
  setField: (key: RuleKey, value: string) => void
  pending: boolean
  status: RuleStatus
  issues: string[]
  needsTarget: boolean
  foreign: { label: string; inBrief: boolean } | null
  overBudget: boolean
  canAdd: boolean
  canUpdate: boolean
  canRemove: boolean
  add: () => void
  update: () => void
  remove: () => void
  canClear: boolean
  clear: () => void
  keep: () => void
}

export function HandoffRuleChange(p: Props) {
  const region = useId()
  const t = ruleText(p.zh)
  const content = hasRuleContent(p.fields)
  const [open, setOpen] = useState(content)
  const missing = content ? missingRule(p.fields) : []
  const unresolved = unresolvedRefs(p.fields)
  const attention = !!p.foreign || p.status === 'stale' || p.status === 'edited' || missing.length > 0 || unresolved.length > 0 || p.issues.length > 0
  const label = p.status === 'stale' ? t.status.stale : p.status === 'current' ? t.status.included
    : !content ? t.status.optional : attention ? t.status.review : t.status.ready
  return <section className="hr-change" aria-label={t.title}>
    <button type="button" className="hr-trigger" aria-controls={region} aria-expanded={open} onClick={() => setOpen(!open)}>
      <GitCompareArrows size={14} aria-hidden="true" />
      <strong>{t.title}</strong>
      <span role="status" className={attention ? 'hr-warning' : ''}>{label}</span>
      <ChevronDown size={13} aria-hidden="true" />
    </button>
    {/* Problems stay visible while collapsed so they cannot be missed. */}
    {!open && (p.foreign || p.status === 'stale') && <p className="hr-warning" role="alert">
      <CircleAlert size={12} aria-hidden="true" />{p.foreign ? (p.foreign.inBrief ? t.foreignInBrief : t.foreign(p.foreign.label)) : t.stale}
    </p>}
    <div id={region} hidden={!open} className="hr-body">
      <p className="hr-hint">{t.hint}</p>
      <fieldset disabled={p.pending}>
        <legend className="handoff-visually-hidden">{t.title}</legend>
        {ruleKeys.map(key => {
          const state = key === 'oldRef' || key === 'newRef' ? refPin(p.fields[key]).state : 'missing'
          const pin = state === 'missing' ? undefined : region + '-' + key
          return <Fragment key={key}>
            <label>{t.labels[key]}
              <textarea rows={1} value={p.fields[key]} placeholder={t.placeholders[key]}
                aria-invalid={content && !p.fields[key].trim() ? true : undefined} aria-describedby={pin}
                onChange={e => p.setField(key, e.target.value)} />
            </label>
            {/* How the reference is written, never whether it is true. Kept outside the label so the field name stays the same. */}
            {pin && <span id={pin} className="hr-pin" data-pin={state}>{refStatus(p.fields[key], p.zh)}</span>}
          </Fragment>
        })}
      </fieldset>
      {p.foreign && <div className="hr-alert" role="alert">
        <span>{p.foreign.inBrief ? t.foreignInBrief : t.foreign(p.foreign.label)}</span>
        <div>
          <button type="button" className="toolbar-button" disabled={p.pending || !p.canClear} onClick={p.clear}>{t.clear}</button>
          <button type="button" className="toolbar-button" disabled={p.pending} onClick={p.keep}>{t.keep}</button>
        </div>
      </div>}
      {missing.length > 0 && <p className="hr-warning"><CircleAlert size={12} aria-hidden="true" />{t.flagged(missing.map(k => t.labels[k]))}</p>}
      {unresolved.length > 0 && <p className="hr-warning"><CircleAlert size={12} aria-hidden="true" />{t.unpinned(unresolved.map(k => t.labels[k]))}</p>}
      {p.issues.map(issue => <p key={issue} className="hr-warning" role="alert">{issue}</p>)}
      {p.status === 'stale' && <p className="hr-warning" role="alert">{t.stale}</p>}
      {p.status === 'edited' && <p className="hr-warning">{t.edited}</p>}
      {p.status === 'other' && content && <p className="hr-warning">{t.duplicate}</p>}
      {p.overBudget && <p className="hr-warning" role="alert">{t.budget}</p>}
      {content && p.needsTarget && <p className="hr-hint">{t.needsTarget}</p>}
      <div className="hr-actions">
        <small>{t.noDecision}</small>
        {p.status === 'current' || p.status === 'stale' ? <>
          {p.status === 'stale' && <button type="button" className="toolbar-button" disabled={p.pending || !p.canUpdate} onClick={p.update}>{t.update}</button>}
          <button type="button" className="toolbar-button" disabled={p.pending || !p.canRemove} onClick={p.remove}>{t.remove}</button>
        </> : <button type="button" className="toolbar-button" disabled={p.pending || !p.canAdd} onClick={p.add}>{t.add}</button>}
      </div>
    </div>
  </section>
}
