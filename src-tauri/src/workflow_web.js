// Runs before the Canvas front end and replaces the native bridge with local requests.
(() => {
  const at = new URLSearchParams(location.hash.slice(1))
  if (at.get('k')) sessionStorage.setItem('canvas-key', at.get('k'))
  const key = sessionStorage.getItem('canvas-key') || ''
  // closed: the chat that served the page has gone. key: the page was opened without its link.
  const page = { workflow: at.get('w') || '', run: at.get('r') || '', connected: true, reason: key ? '' : 'key' }
  // Keep the key out of the address bar, history and screenshots.
  history.replaceState(null, '', location.pathname + (page.workflow ? '#w=' + page.workflow : ''))
  const tell = (connected, reason = '') => {
    if (page.connected === connected && page.reason === reason) return
    page.connected = connected
    page.reason = reason
    window.dispatchEvent(new Event('canvas-web'))
  }
  globalThis.isTauri = true
  globalThis.canvasWeb = page
  globalThis.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 0,
    unregisterCallback() {},
    async invoke(name, args) {
      let response
      try {
        response = await fetch('/api/' + name, { method: 'POST', headers: { 'X-Canvas-Key': key }, body: JSON.stringify(args ?? {}) })
      } catch {
        tell(false, 'closed')
        throw 'The chat that serves this page is closed.'
      }
      if (response.status === 403) tell(false, 'key')
      else tell(true)
      if (!response.ok) throw await response.text()
      return response.json()
    },
  }
})()
