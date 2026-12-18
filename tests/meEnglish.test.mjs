import test from 'node:test'
import assert from 'node:assert/strict'
import {check} from '../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/check.mjs'

const page = (extra) => ({name: '小林', headline: '帮小店做商品图', expertise: '开了八年网店', services: [{title: '详情页', scope: '三天交付', price: '39', currency: 'USD'}],
  look: {story: {body: '2016 年开店'}, cards: [{title: '入门课', url: 'https://school.example.com/ai'}]}, ...extra})

test('an English version passes when it mirrors the page', () => {
  assert.deepEqual(check(page({lang: 'zh', en: {name: 'Ms. Lin', headline: 'Product photos for small shops',
    services: [{title: 'Listing', scope: 'Delivered in 3 days'}], look: {story: {body: 'Opened my shop in 2016'}, cards: [{title: 'Basics course'}]}}})), [])
})

test('English with prices, links, extra rows or a bad language is refused', () => {
  const errs = check(page({lang: 'klingon', en: {services: [{title: 'A', price: '9'}, {title: 'B'}], look: {cards: [{title: 'x', url: 'https://x.example.com'}]}, style: 'x'}}))
  for (const part of ['lang:', 'en.services:', 'en: unexpected fields style', 'en.look.cards[0]: unexpected fields url'])
    assert.ok(errs.some(e => e.includes(part)), part + ' in ' + errs.join(' | '))
})
