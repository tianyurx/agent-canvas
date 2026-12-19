import type { HandoffPreferences, HandoffRoute } from './handoffPreferences'
import { useState } from 'react'

type Defaults = Pick<HandoffPreferences, 'route' | 'includeExcerpt'>

export function HandoffPreferencesPanel({ settings, pending, close, save, revoke, l }: {
  l: (en: string, cn: string) => string; settings: HandoffPreferences; pending: boolean; close: () => void; save: (values: Defaults) => void; revoke: () => void
}) {
  const [route, setRoute] = useState(settings.route)
  const [includeExcerpt, setIncludeExcerpt] = useState(settings.includeExcerpt)

  return <section id="handoff-preferences" className="handoff-preferences" aria-labelledby="handoff-preferences-title">
    <h3 id="handoff-preferences-title">{l('Handoff preferences', '交接偏好')}</h3>
    <div className="handoff-preferences-fields">
      <label>{l('Default route', '默认方式')}
        <select value={route} disabled={pending} onChange={(event) => setRoute(event.target.value as HandoffRoute)}>
          <option value="another">{l('Another chat', '另一个聊天')}</option>
          <option value="same">{l('Same chat', '同一个聊天')}</option>
          <option value="import">Codex CLI</option>
        </select>
      </label>
      <label><input type="checkbox" checked={includeExcerpt} disabled={pending} onChange={(event) => setIncludeExcerpt(event.target.checked)} />
        {l('Include recent excerpt in new handoff briefs', '新的交接说明里带上最近摘录')}
      </label>
    </div>
    <p>{l('New handoffs use Another chat when the default route is unavailable for the source.', '默认方式对这个来源不可用时，新的交接会改用“另一个聊天”。')}</p>
    {settings.approvedHome && <div className="handoff-saved-approval">
      <span>{l('Saved Codex import approval', '已保存的 Codex 导入许可')} <code>{settings.approvedHome}</code></span>
      <button type="button" className="toolbar-button" disabled={pending} onClick={revoke}>{l('Forget saved import approval', '忘掉已保存的导入许可')}</button>
    </div>}
    <div className="handoff-preferences-actions">
      <button type="button" className="toolbar-button" disabled={pending} onClick={close}>{l('Close preferences', '关闭偏好')}</button>
      <button type="button" className="toolbar-button" disabled={pending} onClick={() => save({ route, includeExcerpt })}>{l('Save preferences', '保存偏好')}</button>
    </div>
  </section>
}
