import test from 'node:test'
import assert from 'node:assert/strict'
import {check} from '../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/check.mjs'

const page = (about) => ({name: 'Ada', headline: 'Logos', expertise: 'Small shops', services: [{title: 'Logo', scope: 'One logo', price: '49', currency: 'USD'}], about})

test('optional details pass when well formed', () => {
  assert.deepEqual(check(page(undefined)), [])
  assert.deepEqual(check(page({country: 'CN', city: 'Hangzhou', timezone: 'Asia/Shanghai', show_location: false,
    languages: [{code: 'zh', level: 'native'}, {code: 'en'}], skills: ['SEO', '跨境电商'], tools: ['codex', 'claude_code'],
    samples: [{title: 'Store audit', url: 'https://example.com/a', note: 'Sample'}], links: ['https://github.com/ada'],
    hours: 'Weekdays', wants: 'More Shopify work', min_budget: '50', min_currency: 'USD'})), [])
})

test('bad optional details are reported', () => {
  const errs = check(page({country: 'China', timezone: 'Mars', show_location: 'yes', languages: [{code: 'klingon'}],
    skills: Array(11).fill('x'), tools: ['skynet'], samples: [{title: 'x', url: 'javascript:alert(1)'}],
    links: ['ftp://x'], min_budget: '5', phone: '123'}))
  for (const part of ['about.country', 'about.timezone', 'about.show_location', 'about.languages[0].code', 'about.skills', 'about.tools[0]', 'about.samples[0].url', 'about.links[0]', 'about.min_budget', 'unexpected fields phone'])
    assert.ok(errs.some((e) => e.includes(part)), part + ' in ' + errs.join(' | '))
})
