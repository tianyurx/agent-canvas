import test from 'node:test'
import assert from 'node:assert/strict'
import { addressOf, joinArtifacts, projectArtifacts, restoreArtifacts, saveArtifact } from '../src/artifacts.ts'
import { indexLinks, indexNodes } from '../src/relations.ts'

const draft = { address: 'https://Example.COM:443', name: 'Preview', keys: ['space:alpha', 'space:alpha'] }

test('only explicitly supported web and local document addresses are accepted', () => {
  for (const invalid of ['javascript:alert(1)', 'data:text/html,test', 'file:///tmp/t.html', '//site/a.pdf',
    '/tmp/t.app', 'https://me:p@host', 'https://ex\nample.com', 'https:///site', '/tmp/../a.pdf']) {
    assert.equal(addressOf(invalid), null)
  }
  assert.equal(addressOf('http://localhost:4173/demo?a=2#/home').value, 'http://localhost:4173/demo?a=2#/home')
  assert.equal(addressOf('C:\\work\\Example page.HTML').value, 'C:/work/Example page.HTML')
  for (const path of ['C://net/test.pdf', 'C:/report:alt.pdf', 'C:/Windows/../test.html', 'C:/NUL.txt', '\\\\server\\file.pdf']) {
    assert.equal(addressOf(path), null)
  }
  assert.equal(addressOf('/Users/test/Example page.HTML').label, 'Example page.HTML')
})

test('normalized duplicates merge owners, edits preserve identity, and links never add message traffic', () => {
  const first = saveArtifact([], draft)
  const second = saveArtifact(first, { address: 'https://example.com/', name: '', keys: ['space:beta'] })
  assert.equal(second.length, 1)
  assert.equal(second[0].id, first[0].id)
  assert.equal(second[0].name, 'Preview')
  assert.deepEqual(second[0].links[1], first[0].links[0])
  const { roots, links } = projectArtifacts(second)
  const nodes = indexNodes([...roots, {id:'alpha'}, {id:'beta'}], [])
  const projected = indexLinks(links, nodes)
  assert.equal(projected.direct.length, 2)
  assert.deepEqual(projected.traffic, [])
  assert.equal(links[0].target, links[1].target)
  const changed = saveArtifact(second, { ...draft, id: first[0].id, address: '/tmp/project.html', keys: ['space:beta'] })
  assert.equal(changed[0].links.length, 1)
  assert.deepEqual(changed[0].links[0], second[0].links[0])
  assert.deepEqual(restoreArtifacts(JSON.stringify(changed)), changed)
  assert.throws(() => restoreArtifacts(JSON.stringify([...second, ...second])))
  assert.throws(() => restoreArtifacts(JSON.stringify([{ ...first[0], address: 'javascript:void(0)' }])))
  assert.throws(() => restoreArtifacts(JSON.stringify([{ ...first[0], links: [{ key: 'space:artifact:a', at: 0 }] }])))
})

test('different query strings or fragment routes stay separate and renaming cannot overwrite another target', () => {
  const first = saveArtifact([], draft)
  const second = saveArtifact(first, { ...draft, address: draft.address + '#/other' })
  const third = saveArtifact(second, { ...draft, address: draft.address + '?page=2' })
  assert.equal(third.length, 3)
  assert.throws(() => saveArtifact(third, { ...draft, id: third[0].id }))
})
test('one canonical address keeps separate evidence per agent without changing bookmarks', () => {
  const bookmarks = saveArtifact([],draft)
  const stored = JSON.stringify(bookmarks)
  const groups = [
    {id:'a', items:[
      {address: draft.address, kind:'reference', at:6},
      {address:'https://example.com/', kind:'output', at:2},
    ]},
    {id:'b', items:[{address:draft.address, kind:'reference', at:5}]},
  ]
  const result = joinArtifacts(bookmarks,groups,new Map(),new Set())
  assert.equal(result.length,1)
  assert.equal(result[0].name,'Preview')
  assert.deepEqual(result[0].links.slice(1),[
    {key:'agent:a',kind:'output',at:2}, {key:'agent:b',kind:'reference',at:5},
  ])
  assert.equal(JSON.stringify(bookmarks),stored)
  assert.ok(restoreArtifacts(JSON.stringify(result))[0].links.every(link=>!('kind' in link)))
  assert.deepEqual(joinArtifacts(bookmarks,groups,new Map(),new Set(['https://example.com/'])),bookmarks)
})

test('observed IDs survive refresh and cannot collide with a moved bookmark', () => {
  const addresses = ['/tmp/screen.png','https://name:pass@invalid/','https://host/?a=1','https://host/#preview','/tmp/../image.png']
  const groups = [{id:'a',items:addresses.map(address=>({address,kind:'reference',at:8}))}]
  const ids = new Map()
  const merged = (items=[]) => joinArtifacts(items,groups,ids,new Set())
  const first = merged()
  assert.equal(first.length,1)
  assert.deepEqual(merged(),first)
  const moved = saveArtifact(restoreArtifacts(JSON.stringify(first)),{...draft,id:first[0].id})
  const both = merged(moved)
  assert.equal(both[0].id,first[0].id)
  assert.notEqual(both[0].id,both[1].id)
  assert.equal(both[1].address,'/tmp/screen.png')
  assert.deepEqual(joinArtifacts([],[],ids,new Set()),[])
  assert.equal(ids.size,0)
})
