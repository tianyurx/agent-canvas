// Isolated fixture only. Never launch an agent. Report counts and progress, never DOM contents.
(() => {
  if (window.__portableSmoke) return
  window.__portableSmoke = true
  const one = (selector, root = document) => root.querySelector(selector)
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const shelfFile = name => all('.shelf-link').find(node =>
    node.title?.replaceAll('\\', '/').endsWith('/' + name))
  const cardsSelector = '.canvas-card[data-kind="session"]'
  const sessions = [
    ['l:claude:22222222-2222-4222-8222-222222222222', 'Claude portable message'],
    ['l:codex:22222222-2222-4222-8222-222222222222', 'Codex portable message'],
    ['l:antigravity:app:33333333-3333-4333-8333-333333333333', 'Antigravity portable message', 'Antigravity portable answer', 'antigravity_fixture_tool'],
    ['l:muse:44444444-4444-4444-8444-444444444444', 'Muse portable message', 'Muse portable answer', 'muse_fixture_tool'],
    ['l:vscode:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:55555555-5555-4555-8555-555555555555', 'VS Code portable message', 'VS Code portable answer', 'vscode_fixture_tool'],
    ['l:copilot:66666666-6666-4666-8666-666666666666', 'Copilot CLI portable message', 'Copilot CLI portable answer', 'copilot_fixture_tool'],
  ]
  const historyNames = ['Google Antigravity', 'Meta Muse Code', 'VS Code Chat', 'GitHub Copilot CLI']
  const settingsStep = 2 + 2 * sessions.length
  let checkedSettings = false
  // Exercise the actual detail reader. Recheck one brief at the picker
  // boundary. Close the picker without creating a target or running a turn.
  // The Codex fixture has an older reply followed by an unanswered request.
  function checkedQuote(detail, id, user, assistant) {
    const unanswered = id.startsWith('l:codex:')
    const picker = one('.runtime-connections[open] [aria-label="Close connections"]:enabled')
    if (unanswered && picker) {
      picker.click()
      return true
    }
    const dialog = one('.forward-dialog[open]')
    if (!dialog) {
      one('.forward-trigger', detail)?.click()
      return false
    }
    const button = label => all('button', dialog).find(b => b.textContent.trim() === label)
    const request = button('Include latest request')
    const reply = button('Include latest reply')
    const editor = one('textarea', dialog)
    const close = one('[aria-label="Close forward draft"]', dialog)
    if (!request || !editor || !close) return false
    if (unanswered ? reply : !reply) return false
    if (!editor.value) {
      request.click()
      return false
    }
    if (reply && editor.value === user) {
      reply.click()
      return false
    }
    const expected = assistant ? user + '\n\n' + assistant : user
    if (id.startsWith('l:claude:')) {
      if (!editor.value.startsWith(user + '\n\n![Sample](') ||
          !editor.value.endsWith('Preview https://canvas.invalid/preview')) return false
    } else if (editor.value !== expected) return false
    if (unanswered) {
      one('button[type=submit]:enabled', dialog)?.click()
      return false
    }
    close.click()
    return true
  }
  // The portable diagnostic has its own incognito profile. Reopen one
  // synthetic completed handoff after the question round trip.
  const historyKey = 'canvas.conductor.handoffs.v1'
  const reviewKey = 'canvas.portable.report'
  const attach = failed => {
    const transfer = new DataTransfer()
    const outcome = failed ? '<failure>Canvas hidden fixture: log</failure>' : ''
    transfer.items.add(new File(['<testsuite tests="1"><testcase name="boundary">' + outcome +
      '</testcase></testsuite>'], 'fixture.xml', {type:'application/xml'}))
    const picker = one('.work-checks input[type=file]')
    picker.files = transfer.files
    picker.dispatchEvent(new Event('change', {bubbles:true}))
  }
  const approve = () => all('.relay-review button').find(button => button.textContent === 'Checks passed')
  // The optional native driver supplies real keystrokes and files. Never
  // synthesize input in this branch, even if the OS picker is unavailable.
  const focusPicker = () => one('.work-checks section[aria-label="Test results"] button').focus()
  const selected = name => one('.work-checks bdi')?.textContent === name
  let cancelled = false
  let step = sessionStorage.getItem(reviewKey) === 'ready' ? 110 : 0, last = '', openedSample = false, checkedWhileHidden = false
  function stop() {
    observer?.disconnect()
    clearInterval(timer)
  }
  function advance() {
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
      stop()
      console.error('Portable smoke displayed a hidden synthetic transcript field')
      return
    }
    // A stale review must never be approved automatically. Report the
    // category before the deadline without logging any UI text or paths.
    if ((step === settingsStep + 46 || step === settingsStep + 47) && one('.stream-footer [role=alert]')) {
      stop()
      const changed = one('.stream-footer button')?.textContent === 'Review changes'
      ipc.invoke('portable_progress', { step: changed ? 106 : 107, cards, error: true })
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
      // Report chat mounts tool rows only after their group is expanded.
      if (tool && matches('.event-user .event-body', user) &&
          !matches('.event-tool .event-name', tool)) {
        const group = one('.report-work > button[aria-expanded="false"]', detail)
        if (group) {
          group.click()
          return
        }
      }
      if (matches('.event-user .event-body', user)
          && !sessions.some(([, other]) => other !== user && matches('.event-user .event-body', other))
          && (!assistant || matches('.event-assistant .event-body', assistant))
          && (!tool || matches('.event-tool .event-name', tool))
          && checkedQuote(detail, id, user, assistant)) step += 1
    } else if (step === settingsStep && one('[aria-label="Settings"]')) {
      step += 1
      one('[aria-label="Settings"]').click()
    } else if (step === settingsStep + 1 && !checkedSettings && one('#appearance-tab:enabled')) {
      // Only the disposable WebView. Verify actual writes, readback and
      // recovery without modifying an account, checkout or provider config.
      one('#appearance-tab').click()
      step = 86
    } else if (step === 86 && one('.hub-sample') && one('.hub-row input:enabled:checked')) {
      one('.hub-row input:enabled:checked').click()
      step = 87
    } else if (step === 87 && one('.app[data-grid="off"]') && one('#models-tab:enabled')) {
      one('#models-tab').click()
      step = 88
    } else if (step === 88 && one('.hub-pane .runtime-label input:enabled')) {
      const input = one('.hub-pane .runtime-label input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'fixture-model')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step = 89
    } else if (step === 89 && one('.hub-pane .handoff-button:enabled')) {
      one('.hub-pane .handoff-button').click()
      step = 90
    } else if (step === 90 && one('.hub-models')?.textContent.includes('fixture-model') && one('#advanced-tab:enabled')) {
      one('#advanced-tab').click()
      step = 91
    } else if (step === 91 && all('.hub-pane select option').length === 3) {
      const select = one('.hub-pane select')
      select.selectedIndex = 2
      select.dispatchEvent(new Event('change', { bubbles: true }))
      step = 92
    } else if (step === 92 && one('.hub-row')?.textContent.includes('fixture-model') && one('.hub-pane .handoff-button:enabled')) {
      one('.hub-pane .handoff-button').click()
      step = 93
    } else if (step === 93 && all('.hub-pane select option').length === 4 && one('.app[data-grid="off"]')) {
      const select = one('.hub-pane select')
      select.value = 'reset'
      select.dispatchEvent(new Event('change', { bubbles: true }))
      step = 94
    } else if (step === 94 && one('.hub-row')?.textContent.includes('Show grid') && one('.hub-pane .handoff-button:enabled')) {
      one('.hub-pane .handoff-button').click()
      step = 95
    } else if (step === 95 && all('.hub-pane select option').length === 5 && one('.app[data-grid="on"]') && one('#agent-tab:enabled')) {
      checkedSettings = true
      one('#agent-tab').click()
      step = settingsStep + 1
    } else if (step === settingsStep + 1 && checkedSettings && one('.runtime-inventory')) {
      const inventory = one('.runtime-inventory')
      if (!inventory.open) {
        one('summary', inventory).click()
        return
      }
      const harnesses = all('.runtime-harness', inventory)
      if (historyNames.every(name => harnesses.some(card =>
        one('.runtime-harness-title strong', card)?.textContent === name &&
        all('button', card).some(button => button.textContent === 'View recent sessions' && !button.disabled)))) {
        one('#accounts-tab').click()
        step += 1
      }
    } else if (step === settingsStep + 2 && one('[aria-label="Codex account"]') && one('[aria-label="Claude Code account"]')
        && one('[aria-label="Codex models and limits"]') && !one('.accounts-demo')) {
      // Exercise the local account form without signing in or probing a CLI.
      const profiles = one('.pl-heading')
      if (!profiles) return
      if (profiles.getAttribute('aria-expanded') !== 'true') {
        profiles.click()
        return
      }
      if (!one('.pl-new input') || !one('[aria-label="Codex · Default"]') ||
          !one('[aria-label="Claude Code · Default"]') || !one('.pl-new button:disabled')) return
      // Inspect both entry points on this disposable profile without starting a turn.
      const profile = one('.canvas-profile .cp-heading')
      if (!profile || profile.disabled) return
      if (profile.getAttribute('aria-expanded') !== 'true') {
        profile.click()
        return
      }
      const recording = all('.canvas-profile label').find(label => label.textContent.includes('Record model performance'))
      if (!recording || !one('input[type="checkbox"]:enabled:checked', recording)) return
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
      const image = shelfFile('Canvas sample.png')
      const site = all('.shelf-link').find(node => node.title === 'https://canvas.invalid/preview')
      const code = shelfFile('Canvas source.ts')
      if (!image || !site || !code || all('[data-relation-kind="artifact"]').length !== 6) return
      code.click()
      step = 80
    } else if (step === 80 && all('.artifact-info .node-jump').length === 2 &&
        one('.source-caution') && one('.copy-source-path') && !one('.source-heading button:disabled')) {
      // Never launch an external application during automatic installation checks.
      if (navigator.platform.startsWith('Mac') && !one('.source-choice select option[value="textedit"]')) return
      const others=all('.artifact-kinds button').find(b=>b.textContent==='Other')
      if (!others) return
      others.click()
      step = 81
    } else if (step === 81 && all('[data-relation-kind="artifact"]').length === 4) {
      const image = shelfFile('Canvas sample.png')
      if(!image)return
      image.click()
      step=settingsStep+6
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
        stop()
        ipc.invoke('portable_progress', {step: category < 0 ? 109 : 100 + category, cards, error: true})
        return
      }
      if (image?.naturalWidth !== 32 || image.naturalHeight !== 32) return
      if (/Macintosh|Mac OS/.test(navigator.userAgent)) {
        const inside = one('.artifact-open .artifact-primary')
        if (!inside || inside.disabled || inside.textContent !== 'Open in Canvas') return
        if (!openedSample) {
          openedSample = true
          inside.click()
          return
        }
      }
      all('.shelf-link').find(node => node.title === 'https://canvas.invalid/preview').click()
      step += 1
    } else if (step === settingsStep + 8 && all('.artifact-info .node-jump').length === 2
        && all('.artifact-info button').some(b => b.textContent === 'Open website') && !one('.artifact-preview')) {
      one('.path-toggle').click()
      step += 1
    } else if (step === settingsStep + 9 && one('[data-path="artifact"]')) {
      one('[data-path="artifact"]').click()
      step += 1
    } else if (step === settingsStep + 10 && all('[data-relation-kind="artifact"]').length === 4
        && all('.react-flow__edge').length === 4 && !one('.canvas-connection')) {
      one('.path-toggle').click()
      step += 1
    } else if (step === settingsStep + 11 && one('[data-path="wait"]')) {
      one('[data-path="wait"]').click()
      step += 1
    } else if (step === settingsStep + 12 && one('.path-empty') && !one('.react-flow__edge')) {
      one('.path-clear').click()
      step += 1
    } else if (step === settingsStep + 13 && one('.canvas-connection')
        && all('[data-relation-kind="artifact"]').length === 4) {
      one('.filter-button').click()
      step += 1
    } else if (step === settingsStep + 14 && one('.filter-menu')?.textContent.includes('Waiting only')) {
      one('.filter-button').click()
      one('[aria-label="Schedules"]').click()
      step += 1
    } else if (step === settingsStep + 15 && all('.sc-task').length === 2
        && one('.sc-line .sc-warn')?.textContent === 'Matching instructions'
        && all('.sc-line').length === 1 && one('.sc-adjust .sc-good')
        && one('.sc-tabs button:nth-child(3) b')?.textContent === '1') {
      one('.sc-check').click()
      step += 1
    } else if (step === settingsStep + 16 && all('.sc-impact button').length === 2) {
      one('[aria-label="Close schedules"]').click()
      step += 1
    } else if (step === settingsStep + 17 && !one('.sc-dialog')) {
      one('[aria-label="Settings"]').click()
      step += 1
    } else if (step === settingsStep + 18 && one('#extensions-tab')) {
      one('#extensions-tab').click()
      step += 1
    } else if (step === settingsStep + 19 && one('.ex-detail h3')?.textContent === 'audit'
        && one('.ex-detail').textContent.includes('different SKILL.md') && all('.ex-card').length === 2) {
      const parent=one('.ex-card > .ex-link')
      if(!parent || !parent.textContent.includes('fixture-kit@sample')) return
      parent.click()
      step += 1
    } else if (step === settingsStep + 20 && one('.ex-detail h3')?.textContent === 'fixture-kit'
        && one('.ex-detail').textContent.includes('Disabled') && all('.ex-bundled button').length === 2) {
      one('#assistant-tab').click()
      step += 1
    } else if (step === settingsStep + 21 && one('.ca-health') && !one('.ca-send')) {
      // Verify the panels without touching any preferences or running a model.
      one('.ca-menu button:nth-child(2)').click()
      step += 1
    } else if (step === settingsStep + 22 && one('.canvas-memory [aria-label="Personal memory"]')) {
      one('.ca-menu button:nth-child(3)').click()
      step += 1
    } else if (step === settingsStep + 23 && one('.canvas-insights .ci-line input[type="checkbox"]:enabled:checked')
        && localStorage.getItem('canvas.insights.v1') === null
        && one('.canvas-insights').textContent.includes('improve Canvas')) {
      one('[aria-label="Close connections"]').click()
      step += 1
    } else if (step === settingsStep + 24 && !one('#assistant-tab') && one('.updates-trigger')) {
      one('.updates-trigger').click()
      step += 1
    } else if (step === settingsStep + 25 && one('.agent-updates[open]')) {
      const choices = all('#updates-mode option').map(item => item.value)
      if (choices.join() !== 'in-app,quiet,attention' || !one('.updates-empty')) return
      // This fixture must leave the user's alert choice untouched.
      one('[aria-label="Close updates"]').click()
      step += 1
    } else if (step === settingsStep + 26 && !one('.agent-updates') && one('.ws-welcome button')
        && localStorage.getItem('canvas.assistant.memory.v1') === null) {
      // This diagnostic uses an incognito WebView and a disposable fixture.
      one('.ws-welcome button').click()
      step += 1
    } else if (step === settingsStep + 27 && one('.ws-edit textarea')) {
      const input = one('.ws-edit textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Review code')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 28 && one('.ws-edit textarea')?.value === 'Review code') {
      all('.ws-fields button')[1].click()
      step += 1
    } else if (step === settingsStep + 29 && one('.ws-save:enabled')) {
      one('.ws-save').click()
      step += 1
    } else if (step === settingsStep + 30 && one('.ws-welcome [role="status"]')) {
      const style = JSON.parse(localStorage.getItem('canvas.assistant.memory.v1'))?.workStyle
      if (style?.purpose !== 'Review code' || style.priority !== 'cost') return
      one('[aria-label="Settings"]').click()
      step += 1
    } else if (step === settingsStep + 31 && one('.tp-entry')) {
      one('.tp-entry').click()
      step += 1
    } else if (step === settingsStep + 32 && one('.tp-memory') &&
        one('[aria-label="Planning priority"]')?.value === 'cost' && one('[aria-label="Task to plan"]')?.value === '') {
      one('[aria-label="Close connections"]').click()
      step += 1
    } else if (step === settingsStep + 33 && !one('.task-plan') && one('.setup-welcome .setup-choices button')) {
      one('.setup-welcome .setup-choices button').click()
      step += 1
    } else if (step === settingsStep + 34 && document.hidden && !checkedWhileHidden &&
        !one('.setup-welcome') && one('.auto-panel .auto-line') && !one('.auto-clients')) {
      // The isolated WebView may be hidden for the whole run. In that case
      // automatic probes correctly wait for visibility. Use the manual action.
      const check = all('.auto-panel .auto-line button:enabled').find(b => b.textContent === 'Check now')
      if (check) {
        checkedWhileHidden = true
        check.click()
      }
    } else if (step === settingsStep + 34 && !one('.setup-welcome') && one('.auto-panel .auto-line') && one('.auto-clients')) {
      const off = all('button', one('.auto-panel')).find(b => b.textContent === 'Turn off')
      if (!off) return
      off.click()
      step += 1
    } else if (step === settingsStep + 35 && one('.auto-panel .auto-actions')
        && localStorage.getItem('canvas.auto-setup.v1') === 'off') {
      one('[aria-label="Close connections"]').click()
      step += 1
    } else if (step === settingsStep + 36 && !one('.auto-panel')) {
      // Turning off setup can restore the empty initial source selection.
      // Explicitly include the synthetic sessions before hiding them.
      if (!cards) {
        if (!one('.filter-menu')) one('.filter-button')?.click()
        const row = all('.filter-menu label').find(item => item.textContent.includes('Standalone sessions'))
        const local = row && one('input', row)
        if (local && !local.checked) local.click()
        return
      }
      if (one('.filter-menu')) one('.filter-button').click()
      const input = one('[aria-label="Search workspaces or sessions"]')
      if (!input) return
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'no-fixture-matches-93')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 37 && !cards && one('.canvas-dock .dock-next')) {
      const input = one('.canvas-dock textarea')
      if (!input) return
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Canvas is blank')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 38 && one('.canvas-dock textarea')?.value === 'Canvas is blank') {
      one('.canvas-dock button[type=submit]').click()
      step += 1
    } else if (step === settingsStep + 39 && one('.chat-composer textarea:enabled') &&
        one('.chat-user')?.textContent === 'Canvas is blank' && !one('.canvas-dock textarea').value) {
      step += 1
    } else if (step === settingsStep + 40 && cards && one('.chat-checks') &&
        one('.chat-receipt code')?.textContent.includes('"action":"clear"') &&
        one('[aria-label="Search workspaces or sessions"]')?.value === '') {
      // The fixture deliberately has a missing source. A warning can prevent
      // a verified outcome, so test actual cards, filter and undo instead.
      const undo = all('.chat-receipt button').find(button => button.textContent === 'Undo repair')
      if (!undo || undo.disabled) return
      undo.click()
      step += 1
    } else if (step === settingsStep + 41 && !cards &&
        one('[aria-label="Search workspaces or sessions"]')?.value === 'no-fixture-matches-93' &&
        one('.chat-receipt [role="status"]')?.textContent === 'Repair undone.') {
      one('[aria-label="Close schedules"]').click()
      step += 1
    } else if (step === settingsStep + 42 && !one('.sc-dialog')) {
      const input = one('[aria-label="Search workspaces or sessions"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 43 && cards) {
      one('.canvas-chat-link').click()
      step += 1
    } else if (step === settingsStep + 44 && one('.chat-composer textarea:enabled')) {
      const input = one('.chat-composer textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Organize agents')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 45 && one('.chat-composer button:enabled')) {
      one('.chat-composer button').click()
      step += 1
    } else if (step === settingsStep + 46 && one('.stream-apply:enabled') && !one('.stream-bar, .stream-save')) {
      // No branch tasks are eligible in this standalone fixture.
      one('.stream-apply').click()
      step += 1
    } else if (step === settingsStep + 47 && !one('.sc-dialog') && one('.stream-bar select') && cards) {
      one('[aria-label="Undo organization"]').click()
      step += 1
    } else if (step === settingsStep + 48 && cards && !one('.stream-bar') && !localStorage.getItem('canvas.main-tasks.v1')) {
      if (!navigator.platform.startsWith('Mac')) {
        // Only the native task archive sequence requires macOS. Every platform
        // still has to answer the fixture and receive its matching receipt.
        step = 82
        return
      }
      one('.canvas-chat-link').click()
      step += 1
    } else if (step === settingsStep + 49 && one('.chat-composer textarea:enabled')) {
      const input = one('.chat-composer textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Create a task: Pilot site, goal: Deliver an image')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 50 && one('.chat-composer button:enabled')) {
      one('.chat-composer button').click()
      step += 1
    } else if (step === settingsStep + 51 && one('.task-dialog textarea')?.value === 'Deliver an image') {
      // This fixture exercises the local archive without configuring an agent.
      const save = one('.task-dialog [aria-label="Save task"]:enabled')
      if (!save) return
      save.click()
      step += 1
    } else if (step === settingsStep + 52 && one('[data-id=workbench]')?.textContent.includes('Pilot site')) {
      all('.board-bar .toolbar-button').find(item => item.textContent === 'Edit task').click()
      step += 1
    } else if (step === settingsStep + 53 && one('.task-dialog textarea')) {
      const input = one('.task-dialog textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Check the new version')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 54 && one('.task-dialog textarea')?.value === 'Check the new version') {
      one('.task-dialog [type=submit]').click()
      step += 1
    } else if (step === settingsStep + 55 && one('.project-goal')?.textContent === 'Check the new version') {
      one('[aria-label="Task history"]').click()
      step += 1
    } else if (step === settingsStep + 56 && all('.task-history option').length === 2) {
      const select = one('.task-history select')
      select.selectedIndex = 1
      select.dispatchEvent(new Event('change', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 57 && one('.task-history table')?.textContent.includes('Deliver an image') && one('.task-history footer button')) {
      one('.task-history footer button').click()
      step += 1
    } else if (step === settingsStep + 58 && one('.task-history footer button:last-child')?.textContent.includes('Confirm restore')) {
      one('.task-history footer button:last-child').click()
      step += 1
    } else if (step === settingsStep + 59 && one('.project-goal')?.textContent === 'Deliver an image') {
      one('[aria-label="Task history"]').click()
      step += 1
    } else if (step === settingsStep + 60 && all('.task-history option').length === 3 && one('.task-history table') && !one('.task-history-note')) {
      one('[aria-label="Close task history"]').click()
      step += 1
    } else if (step === settingsStep + 61 && one('[aria-label="Plan subtasks"]')) {
      one('[aria-label="Plan subtasks"]').click()
      step += 1
    } else if (step === settingsStep + 62 && one('.pp-detail textarea')?.value === 'Deliver an image') {
      const input=one('.pp-detail textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Build a landing page for a hiking club')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step += 1
    } else if (step === settingsStep + 63 && all('.pp-assignment > .pp-piece').length === 3 &&
      one('.pp-assignment > .pp-piece:nth-of-type(3)')?.textContent.includes('After 1 + 2')) {
      one('[aria-label="Close next up"]').click()
      step += 1
    } else if (step === settingsStep + 64 && !one('[aria-label="Close next up"]') && one('.cs-open')) {
      // Exercise an offline directory entry without opening a provider or enabling discovery.
      one('.cs-open').click()
      step = 121
    } else if (step === 121 && one('dialog.cs-window[open] [aria-label="Refresh cloud sessions"]:disabled')) {
      const pick = all('.cs-window header button').find(button => button.textContent === 'Import session')
      if (!pick || pick.disabled) return
      pick.click()
      step = 122
    } else if (step === 122 && one('.cs-import input[type="text"]')) {
      const input = one('.cs-import input[type="text"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://chatgpt.com/codex/cloud/tasks/task_canvas_fixture')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      step = 123
    } else if (step === 123 && one('.cs-import button[type=submit]:enabled')) {
      one('.cs-import button[type=submit]').click()
      step = 124
    } else if (step === 124 && one('.cs-detail code')?.textContent === 'task_canvas_fixture') {
      const remove = all('.cs-detail button').find(button => button.textContent === 'Remove from this device')
      if (!remove || remove.disabled) return
      remove.click()
      step = 125
    } else if (step === 125 && !one('.cs-detail code') && localStorage.getItem('canvas.cloud-bookmarks.v1') === '[]') {
      one('[aria-label="Close cloud sessions"]').click()
      step = 126
    } else if (step === 126 && !one('dialog.cs-window[open]') && one('.cloud-branches-link')) {
      one('.cloud-branches-link').click()
      step = settingsStep + 65
    } else if (step === settingsStep + 65 && one('dialog.forge[open]') &&
      one('[aria-label="Git platform"]')?.value === 'github.com' && one('[aria-label="GitHub account"]')?.disabled &&
      one('.fg-controls .fg-primary:disabled') && !one('.fg-grid')) {
      // No account or network probe in an isolated installed desktop test.
      one('[aria-label="Close cloud branches"]').click()
      step = 82
    } else if (step === 82 && !one('dialog.forge[open]') && one('.questions-trigger')) {
      one('.questions-trigger').click()
      step = 83
    } else if (step === 83 && all('.questions-dialog[open] input[type="radio"]').length === 2) {
      all('.questions-dialog input[type="radio"]')[1].click()
      step = 84
    } else if (step === 84 && one('.questions-actions .artifact-primary:enabled')) {
      one('.questions-actions .artifact-primary').click()
      step = 85
    } else if (step === 85 && one('.questions-notice')?.textContent.includes('Reply forwarded to Codex')) {
      if (localStorage.getItem(historyKey) !== null) return
      const at = Date.now() - 3000
      localStorage.setItem(historyKey, JSON.stringify([{
        source:'s:11111111-1111-4111-8111-111111111111', target:'s:22222222-2222-4222-8222-222222222222',
        token:'f'.repeat(32), at, posted:at+1000, replied:at+2000
      }]))
      sessionStorage.setItem(reviewKey,'ready')
      stop()
      location.reload()
    } else if (step === 110 && one('.relay-trigger b')?.textContent === '1') {
      one('.relay-trigger').click()
      step++
    } else if (step === 111 && all('.relay-row').length === 1) {
      one('.relay-row').click()
      step++
    } else if (step === 112 && one('.work-checks summary') && approve() && !approve().disabled) {
      one('.work-checks summary').click()
      if (window.__canvasReportPicker) {
        focusPicker()
        step = 117
      } else {
        attach(true)
        step++
      }
    } else if (step === 117 && selected('stale.xml') && approve()?.disabled
        && one('.work-checks [role=alert]')?.textContent.includes('predates this turn')) {
      focusPicker()
      step = 118
    } else if (step === 118 && selected('failed.xml') && approve()?.disabled
        && one('.work-checks [role=status]')?.textContent.includes('1 failed')) {
      one('.work-checks input[type=file]').addEventListener('cancel', () => { cancelled = true }, {once:true})
      focusPicker()
      step = 119
    } else if (step === 119 && cancelled && selected('failed.xml') && approve()?.disabled
        && one('.work-checks [role=status]')?.textContent.includes('1 failed')) {
      focusPicker()
      step = 120
    } else if (step === 120 && selected('passed.xml') && approve()?.disabled) {
      step = 114
    } else if (step === 113 && approve()?.disabled && one('.work-checks [role=status]')?.textContent.includes('1 failed')) {
      attach(false)
      step++
    } else if (step === 114 && approve()?.disabled && one('.work-checks [role=status]')?.textContent.includes('1/1 passed')
        && one('.work-checks input[type=checkbox]:enabled')) {
      one('.work-checks input[type=checkbox]').click()
      step++
    } else if (step === 115 && approve() && !approve().disabled) {
      approve().click()
      step++
    } else if (step === 116 && one('.relay-review [role=status]')?.textContent.includes('Checks passed')) {
      const saved = localStorage.getItem(historyKey)
      if (JSON.parse(saved)?.[0]?.review?.result !== 'accepted' || /fixture|boundary|testcase|\.xml/.test(saved)) return
      stop()
      sessionStorage.removeItem(reviewKey)
      localStorage.removeItem(historyKey)
      ipc.invoke('portable_checked')
    }
  }
  // An occluded Mac WebView may batch timers. As in ui_check.js, react to
  // rendered controls and keep polling for IPC, form values and image loads.
  const observer = navigator.platform.startsWith('Mac') ? new MutationObserver(advance) : null
  const timer = setInterval(advance, 160)
  observer?.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'disabled', 'aria-expanded'],
  })
})()
