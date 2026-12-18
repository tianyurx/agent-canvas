import test from 'node:test'
import assert from 'node:assert/strict'
import {check} from '../integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/check.mjs'

const page = (look) => ({name: 'Mia', headline: 'AI for shops', expertise: 'Shop owner', services: [{title: 'Setup', scope: 'One workflow', price: '149', currency: 'USD'}], look})

test('a page look passes when well formed', () => {
  assert.deepEqual(check(page({theme: 't9', font: 'round', corners: 'pill', banner: 'hearts', night: false,
    mascot: {hue: 275, head: 'round', ears: 'bunny', eyes: 'happy', mouth: 'smile', prop: 'bag'},
    cards: [{kind: 'course', title: 'AI for Shop Owners', url: 'https://school.example.com/ai', price: '$49', featured: true},
      {kind: 'book', title: 'Templates', url: 'https://mia.gumroad.com/l/t', price: 'Free'}],
    story: {title: 'Why', body: 'I ran a shop.'}, faq: [{q: 'Code?', a: 'No.'}], texts: [{title: 'Tools', body: 'Codex'}],
    order: ['story', 'services', 'links'], hidden: ['about']})), [])
})

test('payment links, short links, HTML and hidden services are refused', () => {
  const errs = check(page({theme: 'red', style: 'body{}', mascot: {hue: 400, head: 'skull'},
    cards: [{title: 'Tip', url: 'https://paypal.me/mia'}, {title: 'Buy', url: 'https://buy.stripe.com/x'},
      {title: 'Short', url: 'https://bit.ly/x'}, {title: 'Plain', url: 'http://mia.dev'}, {title: 'JS', url: 'javascript:alert(1)'}],
    hidden: ['services']}))
  for (const part of ['look.theme', 'unexpected fields style', 'look.mascot.hue', 'look.mascot.head', 'cards[0].url: payment', 'cards[1].url: payment',
    'cards[2].url: use the full address', 'cards[3].url', 'cards[4].url', 'look.hidden[0]'])
    assert.ok(errs.some((e) => e.includes(part)), part + ' in ' + errs.join(' | '))
})
