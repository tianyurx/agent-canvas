import { invoke } from '@tauri-apps/api/core'
import { newIdentifier } from './identifier'

export type FileEntry = {
  key: string; name: string; path: string; scope: 'workspace'|'personal'|'project'
  kind: 'memory'|'instructions'|'skill'|'profile'; exists: boolean; recoverable?: boolean; provider: string
}
export type Revision = { id: string; at: number; kind: string }
export type FileState = { text: string; revision: string; history: Revision[]; exists: boolean }

const desktop = {
  list: (owner: string) => invoke<FileEntry[]>('agent_files', { owner }),
  newProfile: (owner: string, provider: string, name: string) => invoke<FileEntry>('agent_profile', { owner, provider, name }),
  newSkill: (owner: string, provider: string, name: string) => invoke<FileEntry>('agent_skill', { owner, provider, name }),
  read: (owner: string, key: string) => invoke<FileState>('agent_file_read', { owner, key }),
  preview: (owner: string, key: string, revision: string, text: string, commit?: string) =>
    invoke<string>('agent_file_preview', { owner, key, revision, text, commit: commit ?? null }),
  save: (owner: string, key: string, revision: string, text: string, commit?: string) =>
    invoke<FileState>('agent_file_save', { owner, key, revision, text, commit: commit ?? null }),
}

type Example = { entry: FileEntry; state: FileState; copies: Map<string, {text: string; exists: boolean}> }
const examples = new Map<string, Example>()
const workspaces = new Set<string>()

function sample(owner: string) {
  const space = owner.split(':').pop()!.split('-')[0]
  const root = '/demo/workspaces/' + space + '/'
  const project = ['atlas', 'orbit'].includes(space) ? 'studio' : space
  const memory = '/demo/.claude/projects/' + project + '/memory/'
  const personal = '/demo/.agents/skills/'
  function add(name: string, provider: string, base: string, scope: FileEntry['scope'], kind: FileEntry['kind'], text: string | null) {
    const key = base + name
    if (!examples.has(key)) examples.set(key, {
      entry: { key, path: key, name, scope, kind, provider, exists: text !== null },
      state: { revision: newIdentifier(), history: [], text: text ?? '', exists: text !== null }, copies: new Map(),
    })
    return examples.get(key)!
  }
  if (!workspaces.has(root)) {
    workspaces.add(root)
    add('AGENTS.md', 'Codex', root, 'workspace', 'instructions', '# Project instructions\n\nRun the tests before requesting review.\n')
    add('CLAUDE.md', 'Claude', root, 'workspace', 'instructions', '# Working agreement\n\nUse the existing design tokens.\n')
    add('MEMORY.md', 'Claude', memory, 'project', 'memory', '# Project memory\n\n- The dashboard uses local fixtures for previews.\n')
    add('review/SKILL.md', 'Claude', root + '.claude/skills/', 'workspace', 'skill', '---\nname: review\ndescription: Review a change\n---\n\nCheck tests, accessibility and edge cases.\n')
    add('summarize/SKILL.md', 'Codex', personal, 'personal', 'skill', '---\nname: summarize\ndescription: Summarize the current work\n---\n\nExplain pending decisions.\n')
  }
  return { root, add, items: [...examples.values()].filter(e => [root, memory, personal].some(prefix => e.entry.path.startsWith(prefix))) }
}

function example(owner: string, key: string) {
  const item = sample(owner).items.find(item => item.entry.key === key)
  if (!item) throw new Error('This file is unavailable.')
  return item
}

function propose(owner: string, key: string, revision: string, text: string, commit?: string) {
  const item = example(owner, key)
  if (item.state.revision !== revision) throw new Error('The file changed. Reload from disk to review it.')
  const next = commit ? item.copies.get(commit) : { text, exists: true }
  if (!next) throw new Error('Revision unavailable.')
  if (new TextEncoder().encode(next.text).length > 256 * 1024) throw new Error('Keep the file under 256 KiB.')
  return { item, next }
}

const simulation: typeof desktop = {
  async list(owner) { return sample(owner).items.filter(e => e.state.exists || e.state.history.length).map(e => e.entry) },
  async newProfile(owner, provider, name) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error('Use lowercase letters, numbers and single hyphens.')
    const { root, add } = sample(owner)
    const draft = add(name + (provider === 'Claude' ? '.md' : '.toml'), provider,
      root + (provider === 'Claude' ? '.claude' : '.codex') + '/agents/', 'workspace', 'profile', null)
    if (draft.state.exists) throw new Error('That profile already exists.')
    return draft.entry
  },
  async newSkill(owner, provider, name) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error('Use a lowercase skill name with single hyphens.')
    const { root, add } = sample(owner)
    const draft = add(name + '/SKILL.md', provider, root + (provider === 'Claude' ? '.claude' : '.agents') + '/skills/', 'workspace', 'skill', null)
    if (draft.state.exists) throw new Error('That skill already exists.')
    return draft.entry
  },
  async read(owner, key) { return example(owner, key).state },
  async preview(owner, key, revision, text, commit) {
    const { item, next } = propose(owner, key, revision, text, commit)
    if (item.state.text === next.text && item.state.exists === next.exists) return ''
    const lines = (s: string, prefix: string) => s ? s.replace(/\n$/, '').split('\n').map(line => prefix + line) : []
    return ['--- ' + (item.state.exists ? 'current' : '/dev/null'), '+++ ' + (next.exists ? 'proposed' : '/dev/null'),
      ...lines(item.state.text, '-'), ...lines(next.text, '+')].join('\n')
  },
  async save(owner, key, revision, text, commit) {
    const { item, next } = propose(owner, key, revision, text, commit)
    const history = [...item.state.history]
    const record = (value: {text:string; exists:boolean}, kind: string) => {
      const id = newIdentifier() + newIdentifier().slice(0,8)
      item.copies.set(id, { text: value.text, exists: value.exists })
      history.unshift({ id, at: Date.now(), kind: value.exists ? kind : 'missing' })
    }
    if (!history.length) record(item.state, 'baseline')
    record(next, commit ? 'restore' : 'edit')
    item.entry = { ...item.entry, exists: next.exists, recoverable: !next.exists }
    item.state = { ...next, revision: newIdentifier(), history: history.slice(0,100) }
    return item.state
  },
}

export function fileApi(preview: boolean) { return preview ? simulation : desktop }
