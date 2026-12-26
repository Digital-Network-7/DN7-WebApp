import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { verifiedServer } from './verified-server'
import { accessible, button } from './account-page'

let lab: Awaited<ReturnType<typeof verifiedServer>>
test.beforeAll(async () => {
  lab = await verifiedServer()
})
test.afterAll(async () => {
  await lab?.close()
})

async function start(page: Page) {
  const name = 'net' + randomUUID().slice(0, 8)
  const auxiliary_email = randomUUID() + '@example.invalid'
  const password = 'Lab-' + randomUUID()
  const email = name + '@dn7.cn'
  async function post(action: string, data: unknown, status: number) {
    const response = await page.request.post('/api/v1/auth/' + action, {
      data,
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(response.status()).toBe(status)
    return response.json()
  }
  const { challenge_id } = await post('signup/start', { source: 'web', name, auxiliary_email }, 202)
  const { grant } = await post(
    'signup/verify',
    { challenge_id, code: lab.code(auxiliary_email) },
    200,
  )
  await post('signup/finish', { challenge_id, grant, password }, 201)
  await post('login', { email, password }, 200)
  await page.goto('/')
  await button(page, '私有网络').click()
  await expect(page.getByText('还没有私网')).toBeVisible()
  return email
}
async function add(page: Page, name: string, foreign = false) {
  await button(page, '新建私网').click()
  await page.getByLabel('私网名称').fill(name)
  if (foreign) await page.getByRole('radio', { name: /境外/ }).check()
  await button(page, '确认创建').click()
}
async function fits(page: Page, name: string) {
  const dialog = page.getByRole('dialog')
  expect(
    await dialog.evaluate((el) =>
      [el, ...el.querySelectorAll('fieldset,li,footer')].every(
        (n) => n.scrollWidth <= n.clientWidth + 1,
      ),
    ),
  ).toBe(true)
  await accessible(page)
  const root = process.env.DN7_TEST_NETWORK_SHOTS
  if (root) await dialog.screenshot({ path: join(root, name + '.png') })
}
test('fixed region, duplicate prevention and a lost deletion response', async ({ page }) => {
  await start(page)
  await fits(page, 'empty')
  await page.setViewportSize({ width: 320, height: 680 })
  await button(page, '新建私网').click()
  await expect(page.getByRole('radio', { name: /境外/ })).toBeDisabled()
  await expect(page.getByRole('radio', { name: /中国大陆/ })).toBeChecked()
  await fits(page, 'new')
  await page.getByLabel('私网名称').fill('北'.repeat(49))
  await expect(button(page, '确认创建')).toBeDisabled()
  const name = 'Edge'.repeat(12)
  await page.getByLabel('私网名称').fill(name)
  await button(page, '确认创建').click()
  await expect(button(page, '新建私网')).toBeDisabled()
  await expect(page.locator('.net-name')).toContainText(name)
  await fits(page, 'one')
  await button(page, '设备申请 ' + name).click()
  await expect(page.getByText('暂无设备申请')).toBeVisible()
  await fits(page, 'requests')
  await button(page, '选择待命设备').click()
  await expect(page.getByText('暂无可申请的待命设备')).toBeVisible()
  await fits(page, 'standby')
  await button(page, '返回私网').click()
  await expect(page.locator('.net-name')).toContainText(name)
  await button(page, '删除 ' + name).click()
  await fits(page, 'remove')
  let deleted = 0
  await page.route('**/api/v1/networks/*', async (route) => {
    expect(route.request().method()).toBe('DELETE')
    expect(route.request().headers()['if-match']).toBe('"2"')
    deleted++
    expect((await route.fetch()).status()).toBe(200)
    await route.abort()
  })
  await button(page, '确认删除').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(button(page, '确认删除')).toHaveCount(0)
  await button(page, '重新获取配置').click()
  await expect(page.getByText('还没有私网')).toBeVisible()
  expect(deleted).toBe(1)
})
test('same owner sees expiration, can exchange slots and regain eligibility after renewal', async ({
  page,
}) => {
  const email = await start(page)
  lab.term(email, 'pro', 72000)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('0 / 2')
  await add(page, '北方')
  await expect(button(page, '删除 北方')).toBeVisible()
  await add(page, '北方')
  await expect(page.getByRole('alert')).toContainText('同名私网')
  await page.getByLabel('私网名称').fill('南方')
  await button(page, '确认创建').click()
  await expect(page.locator('.net-notice')).toContainText('1 天内')
  const rows = page.locator('.net-list li')
  await expect(rows.last()).toContainText('超额冻结')
  await fits(page, 'forecast')
  await button(page, '调整保留顺序').click()
  await button(page, '上移 南方').click()
  await expect(rows.first()).toContainText('南方')
  await button(page, '保存顺序').click()
  await expect(page.getByText('已更新保留顺序')).toBeVisible()
  lab.term(email, 'pro', -1)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('1 / 1')
  await expect(rows.first()).toContainText('已保留')
  await expect(rows.last()).toContainText('超额冻结')
  await button(page, '调整保留顺序').click()
  await button(page, '恢复创建顺序').click()
  await expect(rows.first()).toContainText('北方')
  await expect(rows.last()).toContainText('立即变更')
  await page.setViewportSize({ width: 352, height: 704 })
  await fits(page, 'swap')
  await button(page, '保存顺序').click()
  await expect(button(page, '删除 北方')).toBeVisible()
  lab.term(email, 'ultra', 2_000_000)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('2 / 5')
  await add(page, 'Tokyo', true)
  await expect(rows.last()).toContainText('分区冻结')
  lab.term(email, 'ultra', -1)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('1 / 1')
  await expect(rows.last()).toContainText('分区冻结')
  await button(page, '关闭').click()
  await button(page, 'English').click()
  await button(page, 'Private networks').click()
  await expect(rows.last()).toContainText('Frozen by region')
  await fits(page, 'regions')
})
test('a stale edit is refused after a concurrent change, with no automatic write retry', async ({
  page,
}) => {
  const email = await start(page)
  lab.term(email, 'pro', 84000)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('0 / 2')
  await button(page, '新建私网').click()
  await page.getByLabel('私网名称').fill('draft')
  // A separate API client in this browser session advances the inventory.
  const headers = { Origin: 'http://localhost:5173' }
  const me = await (await page.request.get('/api/v1/auth/me', { headers })).json()
  const response = await page.request.post('/api/v1/networks', {
    headers: { ...headers, 'X-CSRF-Token': me.csrf_token, 'If-Match': '"2"' },
    data: { name: 'concurrent', region: 'overseas' },
  })
  expect(response.status()).toBe(200)
  await button(page, '确认创建').click()
  await expect(page.getByRole('alert')).toContainText('信息已变化')
  await button(page, '重新获取配置').click()
  await expect(page.locator('.net-name')).toHaveCount(1)
  await expect(page.locator('.net-name')).toContainText('concurrent')
  await expect(page.getByText('draft')).toHaveCount(0)
})

test('Ultra to Pro to Free shows all newly frozen and restored networks before expiry', async ({
  page,
}) => {
  const email = await start(page)
  lab.term(email, 'ultra', 80000)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('0 / 5')
  const rows = page.locator('.net-list li')
  for (const [name, foreign] of [
    ['首尔', true],
    ['东京', true],
    ['北京', false],
  ] as const) {
    await add(page, name, foreign)
    await expect(button(page, '删除 ' + name)).toBeVisible()
  }
  lab.term(email, 'pro', 78000)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('2 / 2')
  for (const name of ['首尔', '东京'])
    await expect(rows.filter({ hasText: name })).toContainText('到期后 · 分区冻结')
  const retained = rows.filter({ hasText: '北京' })
  await expect(retained).toContainText('超额冻结')
  await expect(retained).toContainText('到期后 · 解除冻结')
  await page.setViewportSize({ width: 320, height: 720 })
  await fits(page, 'recovery')
  lab.term(email, 'pro', -1)
  await button(page, '刷新私网').click()
  await expect(page.locator('.net-count')).toContainText('1 / 1')
  await expect(retained).toContainText('已保留')
  await expect(retained).not.toContainText('到期后')
})
