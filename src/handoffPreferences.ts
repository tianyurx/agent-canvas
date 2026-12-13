export type HandoffRoute = 'another' | 'same' | 'import'

export type HandoffPreferences = {
  configured: boolean
  route: HandoffRoute
  includeExcerpt: boolean
  approvedHome: string
}

export const recommended: HandoffPreferences = {
  configured: false, route: 'another', includeExcerpt: false, approvedHome: '',
}

const storageKey = 'canvas.conductor.handoff-preferences.v1'
let demoPreferences = recommended

export function readHandoffPreferences(preview: boolean): HandoffPreferences {
  if (preview) return demoPreferences
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!saved || typeof saved !== 'object') return recommended
    return {
      configured: saved.configured === true,
      route: saved.route === 'same' || saved.route === 'import' ? saved.route : 'another',
      includeExcerpt: saved.includeExcerpt === true,
      approvedHome: typeof saved.approvedHome === 'string' ? saved.approvedHome : '',
    }
  } catch {
    return recommended
  }
}

export function saveHandoffPreferences(preview: boolean, preferences: HandoffPreferences) {
  if (preview) demoPreferences = preferences
  else localStorage.setItem(storageKey, JSON.stringify(preferences))
}
