import { test, expect, type Page } from '@playwright/test'

const rev = (c: string) => c.repeat(64)
const ids = { a: 's:aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa', b: 's:bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb' }

async function setup(page: Page, language: 'en' | 'zh' = 'en') {
  await page.addInitScript(({ ids, language }) => {
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    const w = window as any
    const now = Date.now()
    const spaces = [{ id: 'w1', source: 'conductor', name: 'alpha', branch: 'main', project: 'Shop' },
                    { id: 'w2', source: 'conductor', name: 'beta', branch: 'main', project: 'Shop' }]
    const agents = [['a', 'Plan the release', 'w1', 'a'], ['b', 'Write the notes', 'w2', 'b']].map(([k, title, space, c]) => ({
      id: (ids as any)[k], sid: '', kind: 'session', space, parent: null, linked: false, history: false, title, provider: 'claude',
      status: 'quiet', model: '', updated: now - 60000, total: null, context: null, routeRevision: c.repeat(64),
    }))
    let drafts = [{ id: 'd1', by: ids.a, source: ids.a, target: ids.b, brief: 'Continue the release notes from the plan.', goal: 'Ship notes',
      decisions: 'Short notes, because readers skim.', verification: 'The link check passes.', at: now }]
    let access = { requests: [{ id: 'r1', from: ids.a, to: ids.b, at: now }], grants: [] as any[] }
    if ((window as any).namelessRequest) access.requests.push({ id: 'r2', from: 'p:0123abcd' + '0'.repeat(24), to: ids.a, at: now })
    w.request = (id: string, to: string) => { access = { ...access, requests: [...access.requests, { id, from: ids.a, to, at: Date.now() }] } }
    w.lapse = (id: string) => { access = { ...access, requests: access.requests.filter(r => r.id !== id) } }
    Object.assign(w, { isTauri: true, cleared: [], decided: [], revoked: [], __TAURI_INTERNALS__: {
      async invoke(command: string, args: any) {
        if (command === 'snapshot') return { spaces, agents: structuredClone(agents), scanned: Date.now(), warning: null, relations: [], artifactDiscovery: false }
        if (command === 'pending_questions' || command === 'artifact_sources') return []
        if (command === 'desk_drafts') return structuredClone(drafts)
        if (command === 'desk_draft_clear') { w.cleared.push(args.id); drafts = drafts.filter(d => d.id !== args.id); return drafts.length }
        if (command === 'desk_access') return structuredClone(access)
        if (command === 'desk_access_decide') {
          w.decided.push([args.id, args.allow])
          const request = access.requests.find(r => r.id === args.id)!
          access = { requests: access.requests.filter(r => r.id !== args.id),
            grants: args.allow ? [...access.grants, { ...request, id: 'g1', until: now + 86_400_000 }] : access.grants }
          return structuredClone(access)
        }
        if (command === 'desk_access_revoke') { w.revoked.push(args.id); access = { ...access, grants: access.grants.filter(g => g.id !== args.id) }; return structuredClone(access) }
        if (command === 'runtime_detect') return []
        throw Error('Unexpected command ' + command)
      },
    } })
    // The app follows the system language until the person picks one.
    if (language === 'zh') Object.defineProperty(navigator, 'language', { get: () => 'zh-CN' })
  }, { ids, language })
  await page.goto('/')
}

const open = (page: Page) => page.getByRole('button', { name: 'Handoffs' }).click()

test('a draft needs the I checked tick: listed with its author, opens prefilled and sends nothing by itself', async ({ page }) => {
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Drafts from chats' })
  await expect(section).toContainText('Draft, not sent')
  await expect(section).toContainText('Plan the release')
  await expect(section).toContainText('Continue the release notes')
  // The list says which chat wrote the draft, as its host identified it.
  await expect(section).toContainText('Written by Plan the release')
  await section.getByRole('button', { name: 'Review and hand off' }).click()
  const dialog = page.getByRole('dialog', { name: 'Draft handoff' })
  await expect(dialog.getByRole('radio', { name: /Write the notes/ })).toBeChecked()
  const brief = dialog.locator('#handoff-brief')
  await expect(brief).toHaveValue(/Task goal\nShip notes\n\nDecisions and reasons\nShort notes, because readers skim\.\n\nHow to verify\nThe link check passes\.\n\nContinue the release notes from the plan\./)
  await expect(dialog).toContainText(/Written by Plan the release on .+\. Check every line/)
  // Text a chat wrote needs the person's explicit check before the final step.
  const go = dialog.getByRole('button', { name: 'Copy and open target' })
  await expect(go).toBeDisabled()
  const checked = dialog.getByRole('checkbox', { name: 'I checked this brief for the selected recipient' })
  await checked.check()
  await expect(go).toBeEnabled()
  // Editing the text again asks for a new check.
  await brief.fill('Continue the release notes. Edited.')
  await expect(go).toBeDisabled()
  // Nothing is prepared or cleared until the person starts the handoff.
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([])
})

test('a draft can be dismissed and the list stays empty afterwards', async ({ page }) => {
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Drafts from chats' })
  await section.getByRole('button', { name: 'Dismiss this draft' }).click()
  await expect(section).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).cleared)).toEqual(['d1'])
})

test('the draft list follows the app language', async ({ page }) => {
  await setup(page, 'zh')
  await open(page)
  const section = page.getByRole('region', { name: '聊天留下的交接草稿' })
  await expect(section).toContainText('草稿，还没有发送')
  await expect(section.getByRole('button', { name: '检查并交接' })).toBeEnabled()
})

test('a request to read another chat waits for Allow or Deny, and an Allow can be revoked', async ({ page }) => {
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Chats asking to read other chats' })
  await expect(section).toContainText('Asks to read')
  // Each side is labelled, with title, workspace and the start of the id.
  await expect(section).toContainText('Reader: Plan the release · alpha · aaaaaaaa')
  await expect(section).toContainText('Wants to read: Write the notes · beta · bbbbbbbb')
  await expect(section).toContainText('the newest turns after masking, at most about 6 KB per read and 30 KB per chat session')
  await expect(section).toContainText('An Allow lasts 24 hours')
  // Deny comes before Allow, and both are plain buttons.
  const labels = await section.getByRole('group').first().getByRole('button').allTextContents()
  expect(labels).toEqual(['Deny', 'Allow'])
  for (const button of await section.getByRole('button').all()) await expect(button).toHaveAttribute('type', 'button')
  await section.getByRole('button', { name: 'Allow' }).click()
  await expect(section).toContainText('Allowed to read')
  await expect(section).toContainText('Until')
  expect(await page.evaluate(() => (window as any).decided)).toEqual([['r1', true]])
  await section.getByRole('button', { name: 'Revoke' }).click()
  await expect(section.getByRole('group', { name: 'Allowed read' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).revoked)).toEqual(['g1'])
})

test('a request can be denied', async ({ page }) => {
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Chats asking to read other chats' })
  await section.getByRole('button', { name: 'Deny' }).click()
  await expect(section).toContainText('Denied')
  await expect(section.getByRole('button', { name: 'Allow', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => (window as any).decided)).toEqual([['r1', false]])
})

test('nothing a person may be about to press moves when requests arrive, lapse or are answered', async ({ page }) => {
  await page.addInitScript(() => { (window as any).namelessRequest = true })
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Chats asking to read other chats' })
  const rows = section.getByRole('group', { name: 'Read request' })
  await expect(rows).toHaveCount(2)
  const allow = rows.nth(1).getByRole('button', { name: 'Allow' })
  const draft = page.getByRole('button', { name: 'Review and hand off' })
  const place = async () => [await allow.boundingBox(), await draft.boundingBox()]
  const before = await place()
  // The first request lapses while two new ones arrive.
  await page.evaluate(ids => { const w = window as any; w.lapse('r1'); w.request('r3', ids.b); w.request('r4', 'l:claude:' + ids.a.slice(2)) }, ids)
  const more = page.getByRole('button', { name: 'Show 2 new requests' })
  await expect(more).toBeVisible({ timeout: 8000 })
  await expect(rows.first()).toContainText('No longer waiting')
  expect(await place()).toEqual(before)
  // Pressing Deny twice in the same place answers one request, and nothing slides under the pointer.
  const at = (await rows.nth(1).getByRole('button', { name: 'Deny' }).boundingBox())!
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2)
  await expect(rows.nth(1)).toContainText('Denied')
  expect(await place()).toEqual(before)
  expect(await page.evaluate(() => (window as any).decided)).toEqual([['r2', false]])
  await more.click()
  await expect(rows).toHaveCount(4)
  await expect(more).toHaveCount(0)
})

test('requests to read follow the app language', async ({ page }) => {
  await setup(page, 'zh')
  await open(page)
  const section = page.getByRole('region', { name: '请求读取其他聊天' })
  await expect(section).toContainText('请求读取')
  await expect(section).toContainText('读取方: Plan the release')
  await expect(section).toContainText('想读取: Write the notes')
  await expect(section.getByRole('button', { name: '允许' })).toBeVisible()
  await expect(section.getByRole('button', { name: '拒绝' })).toBeVisible()
  await expect(page.getByRole('region', { name: '聊天留下的交接草稿' })).toContainText('撰写者 Plan the release')
})

test('pressing Enter as soon as the request panel appears allows nothing', async ({ page }) => {
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Chats asking to read other chats' })
  await expect(section).toContainText('Asks to read')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as any).decided)).toEqual([])
  await expect(section).toContainText('Asks to read')
})

test('a process that did not identify itself is shown as such, with the start of its reference', async ({ page }) => {
  await page.addInitScript(() => { (window as any).namelessRequest = true })
  await setup(page)
  await open(page)
  const section = page.getByRole('region', { name: 'Chats asking to read other chats' })
  await expect(section).toContainText('Reader: A chat that did not identify itself · 0123abcd')
})

test('reasons, dead ends and checks typed in the dialog go into the brief', async ({ page }) => {
  await setup(page)
  await open(page)
  await page.getByRole('region', { name: 'Drafts from chats' }).getByRole('button', { name: 'Review and hand off' }).click()
  const dialog = page.getByRole('dialog', { name: 'Draft handoff' })
  await dialog.getByRole('button', { name: 'Rebuild from fields' }).click()
  await dialog.getByLabel('Task goal').fill('Ship notes')
  await dialog.getByText('Reasons, dead ends and checks (optional)').click()
  await dialog.getByLabel('Tried or ruled out').fill('One long page: nobody read it.')
  await expect(dialog.locator('#handoff-brief')).toHaveValue(/Task goal\nShip notes\n\nTried or ruled out\nOne long page: nobody read it\./)
  await expect(dialog.locator('#handoff-brief')).not.toHaveValue(/How to verify/)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
})
