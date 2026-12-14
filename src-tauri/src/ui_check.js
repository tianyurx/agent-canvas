// Opt-in Conductor WebView smoke test. Return counts and booleans only.
(() => {
  if (window.__canvasCheck) return
  window.__canvasCheck = true
  const one = selector => document.querySelector(selector)
  const count = selector => document.querySelectorAll(selector).length
  let composer = false, targets = 0, same = false, importer = false
  let files = false, artifacts = false, divider = false
  let stage = -2, attempts = 0, cards = 0, edges = 0, links = 0
  let workbenches = 0, branch_links = 0, task_preview = null
  let selected = false, evidence = false, overview = false
  const finish = () => {
    clearInterval(timer)
    observer.disconnect()
    window.__TAURI_INTERNALS__.invoke('ui_checked', { report: { cards, edges, selected, links, evidence, overview, composer, targets, same, importer, artifacts, divider, files, workbenches, branch_links, task_preview } })
  }
  // Hidden WKWebViews can batch timer ticks. Advance on new DOM evidence as it renders.
  function advance() {
    if (stage === -2 && one('.filter-button')) {
      // The diagnostic window uses ephemeral storage. Show the Conductor
      // roots before the first expansion, even with many standalone sources.
      stage = -1
      one('.filter-button').click()
    } else if (stage === -1 && one('.filter-menu')) {
      const label = [...document.querySelectorAll('.filter-menu label')].find(el => el.textContent.includes('Standalone sessions'))
      const local = label?.querySelector('input')
      if (!local) return
      if (local.checked) local.click()
      one('.filter-button').click()
      stage = 0
    } else if (stage === 0) {
      // Standalone sessions can now precede Conductor. Only an actual
      // Conductor session can exercise the workspace file and handoff checks.
      const target = one('.react-flow__node[data-id^="agent:s:"] .canvas-card[data-kind="session"]')
      if (!target) return
      target.click()
      stage++
    } else if (stage === 1) {
      cards = count('.canvas-card')
      edges = count('.react-flow__edge')
      selected = !!one('.canvas-card--selected') && !!one('.summary-title h2')
      if (!selected || edges === 0) return
      // Verify native discovery without opening an editor or reading file contents.
      const owner = one('.canvas-card--selected')?.closest('.react-flow__node')?.dataset.id
      if (!owner || !one('.files-trigger')) return
      stage = 30
      window.__TAURI_INTERNALS__.invoke('agent_files', { owner }).then(items => {
        files = items.some(item => item.scope === 'workspace')
        stage = 31
        advance()
      }).catch(finish)
    } else if (stage === 31) {
      divider = !!one('.pane-divider[role="separator"][aria-valuenow]')
      const link = one('.artifact-links [aria-label="Link artifact"]')
      if (!link) return
      link.click()
      stage = 20
    } else if (stage === 20 && one('.artifact-dialog[open]')) {
      artifacts = !!one('.artifact-options input:checked') && !!one('.artifact-dialog input[required]')
      one('.artifact-dialog [aria-label="Close artifact editor"]').click()
      stage = 21
    } else if (stage === 21 && !one('.artifact-dialog')) {
      const start = one('.relay-create')
      if (!start) { one('.interaction-button').click(); stage = 2; return }
      start.click()
      stage = 10
    } else if (stage === 10 && one('.handoff-composer[open]')) {
      targets = count('.handoff-options input[type=radio]')
      composer = !!one('#handoff-brief') && !!one('.handoff-actions [type=submit]:disabled')
      importer = !!one('.handoff-route-options [aria-label="Codex CLI"]:enabled')
      const tab = one('.handoff-route-options [aria-label="Same chat"]:enabled')
      if (tab) { tab.click(); stage = 12; return }
      one('.handoff-header button[aria-label="Close handoff"]').click()
      stage = 11
    } else if (stage === 12 && one('.handoff-switch')) {
      same = !!one('.handoff-switch-providers') && !one('#handoff-brief')
      one('.handoff-header button[aria-label="Close handoff"]').click()
      stage = 11
    } else if (stage === 11 && !one('.handoff-composer')) {
      one('.interaction-button').click()
      stage = 2
    } else if (stage === 2 && one('.link-switch')) {
      links = count('.link-item')
      if (!links) {
        one('.map-toggle').click()
        stage = 4
        return
      }
      const link = one('.link-item[data-kind="message"]') || one('.link-item')
      link.click()
      stage++
    } else if (stage === 3 && one('.link-evidence') && count('.canvas-card--selected') === 2 &&
      one('.canvas-relation-badge.is-emphasized') && (!one('.receipts') || one('.receipt'))) {
      evidence = true
      one('.map-toggle').click()
      stage++
    } else if (stage === 4 && one('.agent-canvas--overview') && one('.canvas-card--root') &&
      !one('.canvas-card[data-kind="session"]') && !one('.canvas-card__branch')) {
      if (one('.link-item[data-kind="traffic"]') && !one('[data-relation-kind="traffic"]')) return
      overview = true
      workbenches = count('.project-open')
      if (!workbenches) return finish()
      one('.project-open').click()
      stage = 40
    } else if (stage === 40 && one('.canvas-card--workbench')) {
      branch_links = count('.canvas-membership')
      if (!branch_links || branch_links !== count('.canvas-card--member')) return
      const create = one('.board-bar .toolbar-button')
      // A project with only detached workspaces has no branch to preselect.
      if (create?.disabled) return finish()
      task_preview = false
      one('.canvas-card--workbench').click()
      stage = 41
    } else if (stage === 41 && one('.task-dialog[open]')) {
      task_preview = !!one('.task-dialog input:checked')
      finish()
    }
  }
  const observer = new MutationObserver(advance)
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open'] })
  const timer = setInterval(() => {
    if (++attempts >= 120) return finish()
    advance()
  }, 150)
  advance()
})()
