// WKWebView exposes getRandomValues on local origins even when randomUUID is unavailable.
export function newIdentifier() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}
