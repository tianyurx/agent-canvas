import {test} from 'node:test'
import assert from 'node:assert/strict'
import {branchName,branchPrefix} from '../src/branchContext.ts'

test('number branches across gaps, nested branches and both parenthesis styles',()=>{
  assert.equal(branchName('Project',[]),'Project (2)')
  assert.equal(branchName('Project (2)',['Project (5)','Project B (8)']),'Project (6)')
  assert.equal(branchName('项目（4）',['项目 (2)']),'项目 (5)')
  assert.equal(branchName('Release (draft)',['Release (8)']),'Release (draft) (2)')
  assert.equal(branchName('Project',['Project (3)','Project (10)']),'Project (11)')
})
test('a long title keeps its suffix and never splits a surrogate pair',()=>{
  const full='A'+'🎵'.repeat(55)
  const first=branchName(full,[])
  assert.ok(first.length<=90 && first.isWellFormed())
  assert.equal(branchName(full,[first]),branchName(first,[]))
  assert.match(branchName(first,[]),/ \(3\)$/)
})
test('branch history remains quoted across line separators and can be removed',()=>{
  const data={title:'private title',body:'decision\r\nnext\rlast\u2028example',zh:false}
  const text=branchPrefix(data)
  assert.match(text,/> decision\n> next\n> last\n> example\n\nMy new message\n$/)
  assert.ok(!text.includes(data.title))
  assert.equal(branchPrefix({...data,body:'   '}),'')
})
