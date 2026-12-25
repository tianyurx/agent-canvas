import test from 'node:test'
import assert from 'node:assert/strict'
import { noteSections } from '../src/handoffNotes.ts'

test('filled notes become labelled sections in a fixed order and empty ones add nothing',()=>{
  const notes={verification:'npm test passes',rejected:'  ',decisions:' One file, because it is enough. '}
  assert.deepEqual(noteSections(notes,false),['Decisions and reasons\nOne file, because it is enough.','How to verify\nnpm test passes'])
  assert.deepEqual(noteSections({rejected:'服务器：太重'},true),['试过或放弃的做法\n服务器：太重'])
  assert.deepEqual(noteSections({},false),[])
})
