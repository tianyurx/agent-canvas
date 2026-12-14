import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const taskKey = 'canvas.main-tasks.v1'
const original = { id: 'a'.repeat(32), name: 'Launch', refs: [], goal: 'Deliver the site' }
const saved = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), taskKey)
const logs = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('log') ?? '[]'))
const mode = (page: Page, value: string) => page.evaluate(value => sessionStorage.setItem('mode', value), value)
const removed = (page: Page) => page.getByRole('dialog', { name: 'Recently removed' })

async function desktop(page: Page, mac = true) {
  await page.addInitScript(({ key, original, mac }) => {
    Object.defineProperty(navigator, 'userAgent', { value: mac ? 'Macintosh' : 'Linux' })
    localStorage.setItem('canvas.auto-setup.v1', 'off')
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem(key, JSON.stringify([original]))
    }
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      async invoke(command: string, args: { task: typeof original }) {
        if (command === 'snapshot') return { spaces: [], agents: [], relations: [], scanned: 1, warning: null }
        const mode = sessionStorage.getItem('mode')
        if (command === 'archived_tasks') {
          const archive = JSON.parse(sessionStorage.getItem('removed') ?? '[]')
          return mode === 'changed' ? [{ ...original, goal: 'Other goal' }] : archive
        }
        if (command === 'task_record' || command === 'task_archive') {
          const log = JSON.parse(sessionStorage.getItem('log') ?? '[]')
          log.push({ command, task: args.task, active: JSON.parse(localStorage.getItem(key) ?? '[]') })
          sessionStorage.setItem('log', JSON.stringify(log))
          if (mode === 'error') throw 'Git unavailable'
          if (command === 'task_archive') sessionStorage.setItem('removed', JSON.stringify([args.task]))
          if (mode === 'change-on-write' && args.task.name === 'Revised') {
            localStorage.setItem(key, JSON.stringify([{ ...original, name: 'Another window' }]))
          }
          if (mode === 'fail-next' && args.task.name === 'Revised') throw 'Could not commit changes'
          if (mode === 'wait') {
            while (sessionStorage.getItem('mode') === 'wait') await new Promise(resolve => setTimeout(resolve, 10))
          }
          return 'f'.repeat(40)
        }
        throw Error('Unexpected command')
      },
    } })
  }, { key: taskKey, original, mac })
  await page.goto('/')
  await expect(button(page, 'Open task Launch')).toBeVisible()
}

test('Mac archives before removal, preserves the task on failure and restores it after restart', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Edit Launch').click()
  await button(p, 'Remove main task').click()
  await mode(p, 'error')
  await button(p, 'Remove task').click()
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('Git unavailable')
  expect(await saved(p)).toEqual([original])
  await mode(p, '')
  await button(p, 'Remove task').click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  expect(await saved(p)).toEqual([])
  expect(await logs(p)).toEqual(Array(2).fill({ command: 'task_archive', task: original, active: [original] }))
  await p.reload()
  await button(p, 'All tasks').click()
  await button(p, 'Recently removed').click()
  await expect(removed(p)).toContainText(original.goal)
  await button(p, 'Restore task').click()
  await button(p, 'Cancel').click()
  expect(await saved(p)).toEqual([])
  await button(p, 'Restore task').click()
  await mode(p, 'changed')
  await button(p, 'Confirm restore').click()
  await expect(removed(p).getByRole('alert')).toContainText('archived task changed')
  expect(await saved(p)).toEqual([])
  await mode(p, '')
  await button(p, 'Reload removed tasks').click()
  await button(p, 'Restore task').click()
  await button(p, 'Confirm restore').click()
  await expect(p.locator('.project-strip')).toContainText(original.goal)
  expect(await saved(p)).toEqual([original])
  expect((await logs(p)).at(-1)).toEqual({ command: 'task_record', task: original, active: [] })
  await button(p, 'All tasks').click()
  await button(p, 'Recently removed').click()
  await expect(removed(p)).toContainText('No removed tasks')
})

test('Mac checkpoints prior and next before publication and rejects stale storage', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Edit Launch').click()
  await p.getByLabel('Task name').fill('Revised')
  await mode(p, 'fail-next')
  await button(p, 'Save task').click()
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('Could not commit changes')
  expect(await logs(p)).toEqual([original, { ...original, name: 'Revised' }].map(task => ({ command: 'task_record', task, active: [original] })))
  expect(await saved(p)).toEqual([original])
  await mode(p, 'change-on-write')
  await button(p, 'Save task').click()
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('Saved tasks changed')
  expect(await saved(p)).toEqual([{ ...original, name: 'Another window' }])
  await expect(p.getByLabel('Task name')).toHaveValue('Revised')
  await button(p, 'Save task').click()
  expect(await logs(p)).toHaveLength(4)
})

test('an in-flight Git save keeps the form locked and cannot be submitted twice', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Edit Launch').click()
  await p.getByLabel('Task name').fill('Revised')
  await mode(p, 'wait')
  await button(p, 'Save task').click()
  await expect(p.locator('.task-dialog form')).toHaveAttribute('aria-busy', 'true')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Enter')
  await expect(p.locator('.task-dialog')).toBeVisible()
  expect(await logs(p)).toHaveLength(1)
  expect(await saved(p)).toEqual([original])
  await mode(p, '')
  await expect(p.locator('.project-strip')).toBeVisible()
  expect(await logs(p)).toHaveLength(2)
  expect(await saved(p)).toEqual([{ ...original, name: 'Revised' }])
})

test('task link failure keeps a single independent bookmark and a retryable form', async ({ page: p }) => {
  await desktop(p)
  await button(p, 'Open task Launch').click()
  await button(p, 'Add deliverable').click()
  await p.getByLabel('URL or absolute file path').fill('/fixture/saved.ts')
  await mode(p, 'error')
  await button(p, 'Link deliverable').click()
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('Bookmark saved, but the task link failed')
  expect(await saved(p)).toEqual([original])
  await mode(p, '')
  await button(p, 'Link deliverable').click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  const files = await p.evaluate(() => JSON.parse(localStorage.getItem('canvas.artifacts.v1')!))
  expect(files).toHaveLength(1)
  expect(await saved(p)).toEqual([{ ...original, outputs: [files[0].id] }])
})

test('archived names cannot replace an existing task with a different identity', async ({ page: p }) => {
  await desktop(p)
  await p.evaluate(task => sessionStorage.setItem('removed', JSON.stringify([task])), { ...original, id: 'b'.repeat(32) })
  await button(p, 'Recently removed').click()
  await expect(removed(p).getByRole('alert')).toContainText('already uses this name')
  await expect(button(p, 'Restore task')).toHaveCount(0)
  expect(await saved(p)).toEqual([original])
})

test('the offline archive restores links and goals in memory only', async ({ page: p }) => {
  await p.goto('/#tasks')
  await button(p, 'Edit Build the session canvas').click()
  await button(p, 'Remove main task').click()
  await button(p, 'Remove task').click()
  await button(p, 'Recently removed').click()
  await expect(removed(p)).toContainText('Canvas.tsx')
  await expect(removed(p)).toContainText('feat/session-graph')
  await button(p, 'Restore task').click()
  await button(p, 'Confirm restore').click()
  await expect(p.locator('.project-strip')).toContainText('Keep agent links visible')
  await expect(p.locator('.task-delivery')).toHaveCount(2)
  expect(await saved(p)).toEqual([])
})

test('non-Mac task edits stay local', async ({ page: p }) => {
  await desktop(p, false)
  await expect(button(p, 'Recently removed')).toHaveCount(0)
  await button(p, 'Edit Launch').click()
  await p.getByLabel('Task name').fill('Revised')
  await button(p, 'Save task').click()
  await expect(p.locator('.project-strip')).toBeVisible()
  expect(await saved(p)).toEqual([{ ...original, name: 'Revised' }])
  expect(await logs(p)).toEqual([])
})
