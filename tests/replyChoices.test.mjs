import assert from 'node:assert/strict'
import test from 'node:test'
import { replyChoices } from '../src/replyChoices.ts'

const message = 'Which format?\n1. CSV\n2. JSON'
const thread = text => ({
  started: true, busy: false, queued: 0, stopping: false, paused: false, error: '',
  detail: { warning: null, events: [{ kind: 'assistant', text, error: false }] },
})
const options = text => replyChoices(thread(text), '')

test('plain English and Chinese menus yield exact unnumbered text including internal spaces', () => {
  assert.deepEqual(options(message), ['CSV', 'JSON'])
  assert.deepEqual(options('I found two versions.\r\nWhich do you prefer?\r\nA) Compact  view\r\nB) Full view'), ['Compact  view', 'Full view'])
  assert.deepEqual(options('你喜欢哪种颜色？\n1、浅蓝色\n2、深绿色'), ['浅蓝色', '深绿色'])
  assert.deepEqual(options('选择哪项？\n（A）日报\n（B）周报'), ['日报', '周报'])
  assert.deepEqual(options('Which one?\na. A\nb. B\nc. C\nd. D\ne. E\nf. F'), ['A', 'B', 'C', 'D', 'E', 'F'])
})

test('implicit lists, ambiguous markers, markup and unsafe instructions stay in the transcript', () => {
  for (const text of [
    'Pick one.\n1. Blue\n2. Red', 'Pick one?\n1. Blue', 'Which?\nA. Cat\nA. Dog',
    'Which?\n1. Cat\n3. Dog', 'Which?\nA. Cat\nB) Dog', 'Which?\n1. Dog\n2. dog',
    'Which?\n1. Cat\n2. Dog\nMore text', 'Which?\n1. Cat\n2. Dog\n3. Fish\n4. Cow\n5. Hen\n6. Duck\n7. Frog',
    'Which?\n\n1. Cat\n2. Dog', 'Which?\n1. ' + 'x'.repeat(65) + '\n2. Dog',
    'Which?\n1. **Cat**\n2. Dog', '~~~\n' + message + '\n~~~', 'Which?\n1. <a>Cat</a>\n2. Dog',
    'Which?\n1. A\u202eB\n2. C', 'Which?\n1. rm -rf foo\n2. Safe', 'Which?\n1. git push\n2. Later',
    'Which?\n    1. Text\n    2. Code', 'Which?\n1. open()\n2. close()', 'Which?\n1. Test mode\n2. Test  mode',
    'Which?\n1. Run script\n2. Later', 'Which?\n1. Allow once\n2. Always', 'Is this correct?\n1. Yes\n2. No',
    '是否授予权限？\nA. 本次\nB. 永久', '选择哪项？\n1、执行脚本\n2、取消',
  ]) assert.deepEqual(options(text), [], text)
})

test('an existing draft or any newer event or unfinished state suppresses old choices', () => {
  for (const key of ['pending', 'busy', 'paused', 'stopping', 'error', 'queued'])
    assert.deepEqual(replyChoices({ ...thread(message), [key]: true }, ''), [])
  assert.deepEqual(replyChoices(thread(message), ' '), [])
  assert.deepEqual(replyChoices({ ...thread(message), started: false }, ''), [])
  for (const kind of ['user', 'tool', 'system', 'assistant']) {
    const state = thread(message)
    state.detail.events.push({ kind, text: message, error: kind === 'assistant' })
    assert.deepEqual(replyChoices(state, ''), [])
  }
})
