import type { HandoffPreferences, HandoffRoute } from './handoffPreferences'
import { useState } from 'react'

type Defaults = Pick<HandoffPreferences, 'route' | 'includeExcerpt'>

export function HandoffPreferencesPanel({ settings, pending, close, save, revoke }: {
  settings: HandoffPreferences; pending: boolean; close: () => void; save: (values: Defaults) => void; revoke: () => void
}) {
  const [route, setRoute] = useState(settings.route)
  const [includeExcerpt, setIncludeExcerpt] = useState(settings.includeExcerpt)

  return <section id="handoff-preferences" className="handoff-preferences" aria-labelledby="handoff-preferences-title">
    <h3 id="handoff-preferences-title">Handoff preferences</h3>
    <div className="handoff-preferences-fields">
      <label>Default route
        <select value={route} disabled={pending} onChange={(event) => setRoute(event.target.value as HandoffRoute)}>
          <option value="another">Another chat</option>
          <option value="same">Same chat</option>
          <option value="import">Codex CLI</option>
        </select>
      </label>
      <label><input type="checkbox" checked={includeExcerpt} disabled={pending} onChange={(event) => setIncludeExcerpt(event.target.checked)} />
        Include recent excerpt in new handoff briefs
      </label>
    </div>
    <p>New handoffs use Another chat when the default route is unavailable for the source.</p>
    {settings.approvedHome && <div className="handoff-saved-approval">
      <span>Saved Codex import approval <code>{settings.approvedHome}</code></span>
      <button type="button" className="toolbar-button" disabled={pending} onClick={revoke}>Forget saved import approval</button>
    </div>}
    <div className="handoff-preferences-actions">
      <button type="button" className="toolbar-button" disabled={pending} onClick={close}>Close preferences</button>
      <button type="button" className="toolbar-button" disabled={pending} onClick={() => save({ route, includeExcerpt })}>Save preferences</button>
    </div>
  </section>
}
