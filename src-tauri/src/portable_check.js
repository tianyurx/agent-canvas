// Isolated fixture only. Never launch an agent. Report counts and progress, never DOM contents.
(() => {
  if (window.__portableSmoke) return
  window.__portableSmoke = true
  const one = (selector, root = document) => root.querySelector(selector)
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const cardsSelector = '.canvas-card[data-kind="session"]'
  const sessions = [
    ['l:11111111-1111-4111-8111-111111111111', 'Claude portable message'],
    ['l:22222222-2222-4222-8222-222222222222', 'Codex portable message'],
    ['l:antigravity:app:33333333-3333-4333-8333-333333333333', 'Antigravity portable message', 'Antigravity portable answer', 'antigravity_fixture_tool'],
    ['l:muse:44444444-4444-4444-8444-444444444444', 'Muse portable message', 'Muse portable answer', 'muse_fixture_tool'],
    ['l:vscode:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:55555555-5555-4555-8555-555555555555', 'VS Code portable message', 'VS Code portable answer', 'vscode_fixture_tool'],
    ['l:copilot:66666666-6666-4666-8666-666666666666', 'Copilot CLI portable message', 'Copilot CLI portable answer', 'copilot_fixture_tool'],
  ]
  const historyNames = ['Google Antigravity', 'Meta Muse Code', 'VS Code Chat', 'GitHub Copilot CLI']
  const settingsStep = 2 + 2 * sessions.length
  let step = 0, last = ''
  const timer = setInterval(() => {
    const ipc = window.__TAURI_INTERNALS__
    if (!ipc) return
    const cards = all(cardsSelector).length
    const leaked = document.body?.textContent.includes('Canvas hidden fixture:')
    const error = !!(leaked || one('.is-error, .canvas-warning'))
    const progress = [step, cards, error].join('-')
    if (progress !== last) {
      last = progress
      ipc.invoke('portable_progress', { step, cards, error })
    }
    if (leaked) {
      clearInterval(timer)
      console.error('Portable smoke displayed a hidden synthetic transcript field')
      return
    }
    if (!step && one('.filter-button')) {
      step = 1
      one('.filter-button').click()
    } else if (step === 1 && one('.filter-menu')) {
      const label = all('.filter-menu label').find(item => item.textContent.includes('Standalone sessions'))
      const local = label && one('input', label)
      if (!local) return
      if (!local.checked) local.click()
      step = 2
    } else if (step === 2 && cards < sessions.length) {
      // The initial layout opens at most three workspaces. Expand one more per tick.
      one('.canvas-card__branch[aria-expanded="false"]')?.click()
    } else if (step >= 2 && step < settingsStep && cards === sessions.length) {
      const [id, user, assistant, tool] = sessions[Math.floor((step - 2) / 2)]
      const card = one(`.react-flow__node[data-id="agent:${id}"] ${cardsSelector}`)
      if (!card) return
      if (step % 2 === 0) {
        if (one('.filter-menu')) one('.filter-button').click()
        step += 1
        card.click()
        return
      }
      const detail = one('[aria-label="Session details"]')
      if (!detail || !card.classList.contains('canvas-card--selected')) return
      const matches = (selector, text) => all(selector, detail).some(node => node.textContent === text)
      if (matches('.event-user .event-body', user)
          && (!assistant || matches('.event-assistant .event-body', assistant))
          && (!tool || matches('.event-tool .event-name', tool))) step += 1
    } else if (step === settingsStep && one('[aria-label="Settings"]')) {
      step += 1
      one('[aria-label="Settings"]').click()
    } else if (step === settingsStep + 1 && one('.runtime-inventory')) {
      const inventory = one('.runtime-inventory')
      if (!inventory.open) {
        one('summary', inventory).click()
        return
      }
      const harnesses = all('.runtime-harness', inventory)
      if (historyNames.every(name => harnesses.some(card =>
        one('.runtime-harness-title strong', card)?.textContent === name &&
        all('button', card).some(button => button.textContent === 'View recent sessions' && !button.disabled)))) {
        one('.runtime-nav button:nth-child(2)').click()
        step += 1
      }
    } else if (step === settingsStep + 2 && one('[aria-label="Codex account"]') && one('[aria-label="Claude Code account"]')
        && one('[aria-label="Codex models and limits"]') && !one('.accounts-demo')) {
      one('[aria-label="Close connections"]').click()
      step += 1
    } else if (step === settingsStep + 3 && !one('.runtime-inventory') && one('[aria-label="Handoffs"]')) {
      one('[aria-label="Handoffs"]').click()
      step += 1
    } else if (step === settingsStep + 4 && one('.forward-history-summary')) {
      one('.forward-history-summary').click()
      step += 1
    } else if (step === settingsStep + 5 && one('.forward-history-body input[type="checkbox"]')
        && one('.forward-history-body').textContent.includes('Save future forwards on this device')) {
      const image = all('.shelf-link').find(node => node.title?.replaceAll('\\','/').endsWith('/Canvas sample.png'))
      const site = all('.shelf-link').find(node => node.title === 'https://canvas.invalid/preview')
      if (!image || !site || all('[data-relation-kind="artifact"]').length !== 4) return
      image.click()
      step += 1
    } else if (step === settingsStep + 6 && all('.artifact-info .node-jump').length === 2) {
      const preview = all('.artifact-info button').find(node => node.textContent === 'Preview image')
      if (!preview || one('.artifact-preview')) return
      preview.click()
      step += 1
    } else if (step === settingsStep + 7) {
      const image = one('.artifact-preview')
      const alert = one('.artifact-info [role="alert"]')
      if (alert) {
        // Emit a failure category only. Never log the error or the path.
        const errors = ['Choose a supported', 'The artifact file', 'Enter an HTTP', 'This image is no longer',
          'Preview requires', 'Could not decode']
        const category = errors.findIndex(prefix => alert.textContent.startsWith(prefix))
        clearInterval(timer)
        ipc.invoke('portable_progress', {step: category < 0 ? 109 : 100 + category, cards, error: true})
        return
      }
      if (image?.naturalWidth !== 32 || image.naturalHeight !== 32) return
      all('.shelf-link').find(node => node.title === 'https://canvas.invalid/preview').click()
      step += 1
    } else if (step === settingsStep + 8 && all('.artifact-info .node-jump').length === 2
        && one('.artifact-info .artifact-primary')?.textContent === 'Open website' && !one('.artifact-preview')) {
      one('[aria-label="Schedules"]').click()
      step += 1
    } else if (step === settingsStep + 9 && all('.sc-task').length === 2
        && one('.sc-line .sc-warn')?.textContent === 'Matching instructions'
        && all('.sc-line').length === 1 && one('.sc-adjust .sc-good')
        && one('.sc-tabs button:nth-child(3) b')?.textContent === '1') {
      one('.sc-check').click()
      step += 1
    } else if (step === settingsStep + 10 && all('.sc-impact button').length === 2) {
      one('[aria-label="Close schedules"]').click()
      step += 1
    } else if (step === settingsStep + 11 && !one('.sc-dialog')) {
      one('[aria-label="Settings"]').click()
      step += 1
    } else if (step === settingsStep + 12 && one('#extensions-tab')) {
      one('#extensions-tab').click()
      step += 1
    } else if (step === settingsStep + 13 && one('.ex-detail h3')?.textContent === 'audit'
        && one('.ex-detail').textContent.includes('different SKILL.md') && all('.ex-card').length === 2) {
      const parent=one('.ex-card > .ex-link')
      if(!parent || !parent.textContent.includes('fixture-kit@sample')) return
      parent.click()
      step += 1
    } else if (step === settingsStep + 14 && one('.ex-detail h3')?.textContent === 'fixture-kit'
        && one('.ex-detail').textContent.includes('Disabled') && all('.ex-bundled button').length === 2) {
      one('#assistant-tab').click()
      step += 1
    } else if (step === settingsStep + 15 && one('.ca-health') && !one('.ca-send')) {
      // Verify the panels without touching any preferences or running a model.
      one('.ca-menu button:nth-child(2)').click()
      step += 1
    } else if (step === settingsStep + 16 && one('.canvas-memory [aria-label="Personal memory"]')) {
      one('.ca-menu button:nth-child(3)').click()
      step += 1
    } else if (step === settingsStep + 17 && one('.canvas-insights input[type="checkbox"]')
        && one('.canvas-insights').textContent.includes('improve Canvas')) {
      one('[aria-label="Close connections"]').click()
      step += 1
    } else if (step === settingsStep + 18 && !one('#assistant-tab') && one('.updates-trigger')) {
      one('.updates-trigger').click()
      step += 1
    } else if (step === settingsStep + 19 && one('.agent-updates[open]')) {
      const choices = all('#updates-mode option').map(item => item.value)
      if (choices.join() !== 'in-app,quiet,attention' || !one('.updates-empty')) return
      // This fixture must leave the user's alert choice untouched.
      one('[aria-label="Close updates"]').click()
      step += 1
    } else if (step === settingsStep + 20 && !one('.agent-updates') && one('.setup-welcome .setup-choices button')) {
      one('.setup-welcome .setup-choices button').click()
      step += 1
    } else if (step === settingsStep + 21 && !one('.setup-welcome') && one('.auto-panel .auto-line') && one('.auto-clients')) {
      const off = all('button', one('.auto-panel')).find(b => b.textContent === 'Turn off')
      if (!off) return
      off.click()
      step += 1
    } else if (step === settingsStep + 22 && one('.auto-panel .auto-actions')
        && localStorage.getItem('canvas.auto-setup.v1') === 'off') {
      clearInterval(timer)
      ipc.invoke('portable_checked')
    }
  }, 160)
})()
