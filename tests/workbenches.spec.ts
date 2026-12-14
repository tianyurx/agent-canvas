import { expect, test, type Page } from '@playwright/test'

const actions = (page: Page) => (name: string) => page.getByRole('button', { name, exact: true })
const root = '[data-id=workbench] .canvas-card'
const member = '.canvas-card--member'

test('open a repository, drag a branch, keep membership separate from directed traffic and visit a session', async ({page}) => {
  const button = actions(page)
  await page.goto('/')
  await button('Open workbench studio/relay').click()
  await expect(page.locator(root)).toBeInViewport()
  await expect(page.locator(root)).toContainText('Workbench')
  await expect(page.locator(member)).toHaveCount(2)
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  await expect(page.locator('.canvas-membership [marker-end]')).toHaveCount(0)
  await expect(page.locator('.interaction-button b')).toHaveText('2')
  await expect(page.locator('[data-id="space:signal"]')).toHaveCount(0)
  const branch = page.locator('.react-flow__node[data-id="space:orbit"]')
  await expect(branch).toContainText('feat/export')
  await expect(page.getByTestId('graph-relation')).toHaveCount(2)
  const box = (await branch.boundingBox())!
  await page.mouse.move(box.x + 35, box.y + 22)
  await page.evaluate(() => {
    const count = () => document.querySelectorAll('.react-flow__edge').length
    const initial = count()
    const observer = new MutationObserver(() => {
      if (count() < initial) document.body.dataset.lostEdge = 'yes'
    })
    observer.observe(document.querySelector('.react-flow__edges')!, {childList:true,subtree:true})
    Object.assign(window, { stopObserving: () => observer.disconnect() })
  })
  await page.mouse.down()
  await page.mouse.move(box.x + 15, box.y + 111, {steps:12})
  await page.mouse.up()
  await page.evaluate(() => (window as Window & { stopObserving(): void }).stopObserving())
  await expect(page.locator('body')).not.toHaveAttribute('data-lost-edge', 'yes')
  const dropped = await branch.evaluate(el => el.style.transform)
  await button('Refresh').click()
  await expect.poll(() => branch.evaluate(el => el.style.transform)).toBe(dropped)
  await button('Show workspace map').click()
  await expect(page.locator('.canvas-membership')).toHaveCount(0)
  await expect(page.locator('.interaction-button b')).toHaveText('1')
  await expect(page.locator('.canvas-counts')).toContainText('3 messages')
  await button('Show session tree').click()
  await expect(page.locator(root)).toBeInViewport()
  await page.locator('[data-id="agent:atlas-main"] .canvas-card').click()
  await expect(page.locator('.summary-title h2')).toHaveText('Build the session canvas')
  await button('Close workbench').click()
  await expect(page.locator(root)).toHaveCount(0)
  await expect(page.locator('.interaction-button b')).toHaveText('4')
})

test('build, edit and remove a cross-project task from the workbench, retaining the original branches', async ({page}) => {
  const button = actions(page)
  await page.setViewportSize({width:970,height:640})
  await page.goto('/')
  await button('Open workbench studio/relay').click()
  await page.locator(root).click()
  const form = page.getByRole('dialog')
  await expect(form.getByRole('checkbox', {checked:true})).toHaveCount(2)
  await form.getByLabel('Task name').fill('Launch')
  await form.getByLabel('Find branches').fill('signal')
  await form.getByRole('checkbox', {name:/main/}).check()
  await button('Save task').click()
  await expect(page.locator(root)).toContainText('Launch')
  await expect(page.locator('.canvas-membership')).toHaveCount(3)
  await expect(page.locator('.interaction-button b')).toHaveText('4')
  await page.getByLabel('Search workspaces or sessions').fill('feat/export')
  await expect(page.locator(member)).toHaveCount(1)
  await page.locator('.search-clear').click()
  await expect(page.locator(member)).toHaveCount(3)
  await button('Edit task').click()
  await form.getByLabel('Task name').fill('Ship')
  await form.getByRole('checkbox', {name:/session-graph/}).uncheck()
  await button('Save task').click()
  await expect(page.locator(root)).toContainText('Ship')
  await expect(page.locator('[data-id="space:atlas"]')).toHaveCount(0)
  await page.locator('.all-spaces').click()
  await button('Ship').click()
  await expect(page.locator('.canvas-membership')).toHaveCount(2)
  await page.locator('[data-id=workbench]').press('Enter')
  await button('Remove main task').click()
  await button('Remove task').click()
  await expect(button('Ship')).toHaveCount(0)
  await expect(page.locator('.canvas-card--root')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

async function nativeFixture(page: Page) {
  await page.addInitScript(() => {
    const space = { id:'same', source:'conductor', name:'PR', project:'Website', repository:'project:abcd', branch:'feat/team' }
    Object.assign(window, { isTauri:true, __TAURI_INTERNALS__: {
      async invoke(command:string) {
        if (command === 'task_record' || command === 'task_archive') return 'f'.repeat(40)
        if (command === 'snapshot') {
          const switched = localStorage.getItem('fixture-switch') === 'yes'
          return { spaces:[switched ? {...space, branch:'main'} : space], agents:[], relations:[], scanned:1, warning:null }
        }
        throw Error('Unexpected call')
      },
    } })
  })
}

test('desktop tasks persist and retain unavailable links without adopting a different branch', async ({page}) => {
  await nativeFixture(page)
  const button = actions(page)
  await page.goto('/')
  await button('New main task').click()
  await page.getByLabel('Task name').fill('Milestone')
  await page.getByRole('checkbox', {name:/feat\/team/}).check()
  await button('Save task').click()
  await expect(page.locator(member)).toHaveCount(1)
  await page.evaluate(() => localStorage.setItem('fixture-switch','yes'))
  await page.reload()
  await button('Milestone').click()
  await expect(page.locator('.board-bar')).toContainText('1 unavailable')
  await expect(page.locator('.canvas-empty')).toContainText('No linked workspaces')
  await expect(page.locator('.canvas-card')).toHaveCount(0)
  await button('Edit task').click()
  await expect(page.getByRole('checkbox', {name:/feat\/team.*Unavailable/})).toBeChecked()
  await expect(page.getByRole('checkbox', {name:/main/})).not.toBeChecked()
  await button('Save task').click()
  await page.evaluate(() => localStorage.removeItem('fixture-switch'))
  await button('Refresh').click()
  await expect(page.locator(member)).toHaveCount(1)
  await expect(page.locator('.board-bar')).not.toContainText('unavailable')
  await button('Edit task').click()
  await button('Remove main task').click()
  await button('Remove task').click()
  expect(await page.evaluate(() => localStorage.getItem('canvas.main-tasks.v1'))).toBeNull()
})

test('invalid stored tasks disable writes and keep automatic groups accessible', async ({page}) => {
  await nativeFixture(page)
  await page.addInitScript(() => localStorage.setItem('canvas.main-tasks.v1','{invalid'))
  await page.goto('/')
  await expect(page.locator('.task-list [role=alert]')).toBeVisible()
  await actions(page)('Open workbench Website').click()
  await expect(page.locator(root)).toBeVisible()
  await expect(actions(page)('Create task')).toBeDisabled()
  await page.locator(root).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('canvas.main-tasks.v1'))).toBe('{invalid')
})

test('page 24 branches, recover from a storage failure and clear a stale inspector on checkout', async ({page}) => {
  await page.setViewportSize({width:970, height:640})
  await page.addInitScript(() => {
    const spaces = Array.from({length:24}, (_,i) => ({id:String(i), name:'w'+i, branch:'feat/'+i,
      project:'Coast', repository:'project:coast', source:'conductor'}))
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'canvas.main-tasks.v1' && sessionStorage.getItem('quota')) throw Error('full')
      original.call(this, key, value)
    }
    Object.assign(window, { isTauri:true, __TAURI_INTERNALS__:{ async invoke(command:string) {
      if (command === 'task_record') return 'f'.repeat(40)
      if (command !== 'snapshot') throw Error('Unexpected call')
      const changed = Number(sessionStorage.getItem('switched'))
      const rows = spaces.map((s,i) => i < changed ? {...s,branch:'new-' + s.branch} : s)
      return {spaces:rows, agents:[], relations:[], scanned:1, warning:null}
    } } })
  })
  const button = actions(page)
  await page.goto('/')
  await button('Open workbench Coast').click()
  const lines = page.locator('.canvas-membership')
  await expect(lines).toHaveCount(8)
  for (const count of [16, 24]) {
    const more = page.locator('.canvas-card--more')
    await expect(more).toBeInViewport({ratio:0.95})
    await more.click()
    await expect(lines).toHaveCount(count)
  }
  await expect(page.locator(member).last()).toBeInViewport({ratio:0.95})
  await button('Create task').click()
  await page.getByLabel('Task name').fill('All branches')
  await page.evaluate(() => sessionStorage.setItem('quota','full'))
  await button('Save task').click()
  await expect(page.getByRole('alert')).toContainText('Could not save')
  await expect(page.getByRole('checkbox', {checked:true})).toHaveCount(24)
  await page.evaluate(() => sessionStorage.removeItem('quota'))
  await button('Save task').click()
  await expect(lines).toHaveCount(8)
  await page.locator(member).first().click()
  await expect(page.locator('.inspector')).toBeVisible()
  await page.evaluate(() => sessionStorage.setItem('switched','24'))
  await button('Refresh').click()
  await expect(page.locator('.canvas-empty')).toBeVisible()
  await expect(page.locator('.inspector')).toHaveCount(0)
  await expect(page.locator('.board-bar')).toContainText('24 unavailable')
  await page.evaluate(() => sessionStorage.setItem('switched','23'))
  await button('Refresh').click()
  await expect(lines).toHaveCount(1)
  await expect(page.locator('.board-bar')).toContainText('23 unavailable')
})
