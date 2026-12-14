import { newIdentifier } from './identifier.ts'
import { agentKey, spaceKey } from './nodes.ts'
import type { Space, Relation } from './types.ts'
import extensions from './codeExtensions.json' with { type: 'json' }

export type Found = { address: string; at: number; kind: 'output' | 'reference' }
export type SourceGroup = { id: string; items: Found[] }
export type Artifact = {
  id: string
  name: string
  address: string
  links: { key: string; at: number; kind?: Found['kind'] }[]
}

const codeExtensions = new Set(extensions)
function codeExtension(path: string) {
  const dot = path.lastIndexOf('.')
  return dot > path.lastIndexOf('/') && codeExtensions.has(path.slice(dot + 1).toLowerCase())
}

// Source paths can only be passed to the dedicated desktop editor command.
// Leave existing document and web bookmarks on their original validation path.
function validSourcePath(input: string, drive: boolean) {
  const path = input.slice(drive ? 3 : 1)
  if (input.includes('//') || /[:#?*<>"|\u0080-\u009f\u202a-\u202e\u2066-\u2069]/.test(path)) return false
  return path.split('/').every(part =>
    (!part.startsWith('.') || part === '.context') && !/[. ]$/.test(part) &&
    !(drive && /^(?:con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(?:\.|$)/i.test(part)))
}

export function addressOf(value: string) {
  const raw = value.trim()
  const drive = /^[a-z]:[\\/]/i.test(raw)
  const input = drive ? raw.replaceAll('\\', '/') : raw
  if (drive && (input.slice(2).includes(':') || input[3] === '/' ||
    input.slice(3).split('/').some(part => /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)))) return null
  if (!input || input.length > 4096 || /[\u0000-\u001f\u007f\\]/.test(input)) return null
  if (drive || input.startsWith('/')) {
    if (input.startsWith('//') || input.split('/').some(p => p === '..' || p === '.')) return null
    if (codeExtension(input)) {
      if (!validSourcePath(input, drive) || /[\u0000-\u001f\u007f]/.test(value)) return null
    } else if (!/\.(?:html?|pdf|png|jpe?g|webp|gif|txt|md)$/i.test(input)) return null
    const path = input.replace(/\/+/g, '/')
    return { value: path, label: path.substring(path.lastIndexOf('/') + 1), local: true }
  }
  if (!/^https?:\/\/[^/]/i.test(input)) return null
  try {
    const url = new URL(input)
    if (url.username || url.password || url.href.length > 4096) return null
    return { value: url.href, label: url.host, local: false }
  } catch { return null }
}

export function codeAddress(address: string): boolean {
  const parsed = addressOf(address)
  return !!parsed?.local && codeExtension(parsed.value)
}

export function saveArtifact(items: Artifact[], draft: { id?: string; address: string; name: string; keys: string[] }): Artifact[] {
  const address = addressOf(draft.address)
  if (!address) throw new Error('Enter an HTTP(S) URL without credentials or a supported absolute file path.')
  const duplicate = items.find(a => a.address === address.value)
  if (draft.id && duplicate && duplicate.id !== draft.id) throw new Error('That address already exists. Link to ' + duplicate.name + ' instead.')
  const current = draft.id ? items.find(a => a.id === draft.id) : duplicate
  const keys = new Set(draft.keys)
  // Pasting an existing address attaches the selected nodes without detaching any others.
  if (duplicate && !draft.id) duplicate.links.forEach(link => keys.add(link.key))
  const previous = new Map(current?.links.map(link => [link.key, link]))
  const at = Date.now()
  const next: Artifact = {
    id: current?.id ?? 'artifact:' + newIdentifier(),
    name: ((!draft.id && duplicate?.name) || draft.name.trim() || address.label).slice(0, 96),
    address: address.value,
    links: [...keys].map(key => previous.get(key) ?? { key, at }),
  }
  return [next, ...items.filter(item => item.id !== next.id)]
}

export function restoreArtifacts(raw: string | null): Artifact[] {
  if (raw === null) return []
  const items = JSON.parse(raw)
  const ids = new Set<string>()
  const addresses = new Set<string>()
  if (!Array.isArray(items)) throw new Error('Invalid library')
  return items.map((item: Artifact) => {
    if (!item || typeof item.id !== 'string' || !/^artifact:[a-f\d]{32}$/.test(item.id) || ids.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 96
      || typeof item.address !== 'string' || addressOf(item.address)?.value !== item.address || addresses.has(item.address)
      || !Array.isArray(item.links)) throw new Error('Invalid artifact')
    ids.add(item.id)
    addresses.add(item.address)
    const seen = new Set<string>()
    for (const link of item.links) {
      if (!link || typeof link.key !== 'string' || !/^(agent|space):./.test(link.key) || link.key.startsWith('space:artifact:')
        || seen.has(link.key) || !Number.isSafeInteger(link.at) || link.at < 0 || link.at > 8.64e15) throw new Error('Invalid artifact link')
      seen.add(link.key)
    }
    // Never restore tool evidence from bookmark storage.
    return { id: item.id, name: item.name, address: item.address, links: item.links.map(({key, at}) => ({ key, at })) }
  })
}

export function imageAddress(address: string) {
  return /\.(png|jpe?g|webp|gif)$/i.test(address.split(/[?#]/)[0])
}

export function artifactLabel(address: string) {
  const parsed = addressOf(address)!
  if (parsed.local) {
    const page = address.match(/\/\.context\/artifacts\/([^/]+)\/index\.html?$/i)
    return page ? page[1] + ' · ' + parsed.label : parsed.label
  }
  const url = new URL(address)
  if (imageAddress(address)) {
    const name = url.pathname.split('/').pop()
    if (name) {
      try { return decodeURIComponent(name) } catch { return name }
    }
  }
  return url.host + (url.pathname === '/' ? '' : url.pathname)
}

export function artifactEvidence(kind?: Found['kind']) {
  if (kind === 'output') return 'A completed file change was recorded in agent activity. The current contents may have changed.'
  if (kind === 'reference') return 'Referenced in an agent reply. This does not verify authorship, deployment or availability.'
  return 'Linked manually on this device. No file edits or deployments inferred.'
}

// Observed links are a view over active sources. Saving another bookmark must
// never persist these paths, owners or timestamps as a side effect.
export function joinArtifacts(bookmarks: Artifact[], groups: SourceGroup[], ids: Map<string,string>, hidden: Set<string>) {
  const byAddress = new Map(bookmarks.map(item => [item.address, {...item, links: [...item.links]}]))
  const reserved = new Set(bookmarks.map(a=>a.id))
  const seen = new Map<string, { code: Set<string>; other: Set<string> }>()
  const sorted = groups.flatMap(({id,items}) => items.map(item => ({ id, item })))
    .sort((a,b) => b.item.at - a.item.at)
  for (const { id, item } of sorted) {
    const address = addressOf(item.address)
    if (!address || hidden.has(address.value) || (!address.local && /[?#]/.test(address.value))) continue
    if (!['reference','output'].includes(item.kind) || !Number.isSafeInteger(item.at) || item.at < 0 || item.at > 8.64e15) continue
    // Independent per-owner budgets keep code-heavy jobs from displacing
    // images or web previews. A repeat can still upgrade a mention to a write.
    const counts = seen.get(id) ?? { code: new Set<string>(), other: new Set<string>() }
    seen.set(id,counts)
    const code = address.local && codeExtension(address.value)
    const bucket = code ? counts.code : counts.other
    if (bucket.size >= (code ? 8 : 12) && !bucket.has(address.value)) continue
    bucket.add(address.value)
    let target = byAddress.get(address.value)
    if (!target) {
      const prior = ids.get(address.value)
      const key = prior && !reserved.has(prior) ? prior : 'artifact:' + newIdentifier()
      ids.set(address.value,key)
      target = { id: key, address: address.value, name: artifactLabel(address.value).slice(0,96), links: [] }
      byAddress.set(address.value,target)
    }
    const key = agentKey(id)
    const index = target.links.findIndex(link => link.key === key)
    const link = { key, at: item.at, kind: item.kind }
    if (index === -1) target.links.push(link)
    else if (!target.links[index].kind || (target.links[index].kind === 'reference' && item.kind === 'output')) target.links[index] = link
  }
  for (const address of ids.keys()) if (!byAddress.has(address)) ids.delete(address)
  return [...byAddress.values()]
}

// Artifact cards share the root layout, but never contribute workspace traffic or runtime evidence.
export function projectArtifacts(items: Artifact[]) {
  const roots: Space[] = []
  const links: Relation[] = []
  for (const item of items) {
    const address = addressOf(item.address)!
    const branch = imageAddress(item.address) ? 'Image' : !address.local ? address.label
      : codeExtension(address.value) ? 'Source code' : /\.html?$/i.test(item.address) ? 'Web page' : 'Local file'
    roots.push({ id: item.id, source: 'artifact', name: item.name, project: 'Artifacts', branch })
    for (const { key, at, kind } of item.links) links.push({
      source: key, target: spaceKey(item.id), kind: 'artifact', count: 1, at,
      evidence: artifactEvidence(kind),
    })
  }
  return { roots, links }
}
