import test from 'node:test'
import assert from 'node:assert/strict'
import { replyCitations } from '../src/replyCitations.ts'

const name='验收_资料 [终版] (1).docx'
const path='/demo/导出/'+name
const item=':codex-file-citation{path="'+path+'" purpose="source"}'
const footer=[
  '<oai-mem-citation>', '<citation_entries>',
  'MEMORY.md:9-12|note=[Format check]',
  'rollout_summaries/review.md:31-42|note=[Confirmed order]',
  '</citation_entries>', '<rollout_ids>', '01234567-89ab-cdef-0123-456789abcdef',
  '</rollout_ids>', '</oai-mem-citation>',
].join('\n')

test('keeps each cited file in place and excludes metadata from formatted copy',()=>{
  const report=['核对完成。','', '- '+item, '- :'+item.replace('导出','对比'), '', '请检查。', '', footer].join('\n')
  const result=replyCitations(report)
  assert.equal(result.copy,'核对完成。\n\n- '+name+'\n- '+name+'\n\n请检查。')
  assert.deepEqual([...result.files.values()],[{name,path},{name,path:path.replace('导出','对比')}])
  assert.deepEqual(result.sources,[
    {reference:'MEMORY.md:9-12',note:'Format check'},
    {reference:'rollout_summaries/review.md:31-42',note:'Confirmed order'},
  ])
  assert.doesNotMatch(result.body,/citation|rollout|\/demo\//)
})
test('memory-only footer works with CRLF and an empty list of rollout IDs',()=>{
  const result=replyCitations(('**正文**\n\n'+footer.replace(/<rollout_ids>[^<]+/,'<rollout_ids>\n')+'\n').replaceAll('\n','\r\n'))
  assert.equal(result.copy,'**正文**')
  assert.equal(result.files.size,0)
  assert.equal(result.sources.length,2)
})
test('protects table cells, emphasis and inline filenames with Markdown punctuation',()=>{
  const input='**见 '+item+'**\n\n| File |\n| --- |\n| '+item.replace(name,'a|**b**.md')+' |'
  assert.equal(replyCitations(input).copy,'**见 '+name+'**\n\n| File |\n| --- |\n| a|**b**.md |')
})
test('code, link text and escaped examples stay literal alongside citations',()=>{
  const example=['~~~txt',item,'~~~','','\x60'+item+'\x60','', '    '+item,'','['+item+'](https://example.org)','', '\\'+item].join('\n')
  assert.equal(replyCitations(example),null)
  const mixed=replyCitations(example+'\n\n> 见 '+item)
  assert.equal(mixed.files.size,1)
  assert.equal(mixed.copy,example+'\n\n> 见 '+name)
  assert.equal(replyCitations('~~~\n'+footer),null)
})
test('unknown, truncated, nonterminal and oversized records remain unchanged',()=>{
  for (const input of [
    'Plain **reply**', item.slice(0,-1), item.replace(path,'/demo/'), item.replace(path,'https://example.org/file'),
    item.replace('purpose','unknown'), footer.slice(0,-1), footer+'\nStill here',
    footer.replace('MEMORY.md:9-12','unrelated text'), 'a'.repeat(131072)+item, '\uE0000\uE001'+item,
  ]) assert.equal(replyCitations(input),null)
  assert.equal(replyCitations(item+'\n'+footer+'\nStill here').copy,name+'\n'+footer+'\nStill here')
})
