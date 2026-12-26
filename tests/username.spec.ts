import { expect, test, type Page } from '@playwright/test'
import { accessible, button, fits, fixture } from './account-page'
import { profile } from './account-fixtures'

const record = {
  name: 'january',
  revision: 2,
  year: 2027,
  observed_at: 1798732800,
  next_reset_at: 1830268800,
  remaining: 1,
  protected: { name: 'december', can_restore: true, expires_at: 1798860800 },
  suggest_name: false,
}

async function foreground(page: Page) {
  await fixture(page)
  const account = { ...record, reads: 0 }
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { ...profile, user: { ...profile.user, email: account.name + '@dn7.cn' } },
    }),
  )
  await page.route('**/api/v1/account/name', (route) => {
    expect(route.request().method()).toBe('GET')
    account.reads++
    return route.fulfill({ json: { ...record, name: account.name, revision: account.revision } })
  })
  await page.reload()
  await button(page, '账户 JA').click()
  await expect(page.locator('.plan-table')).toBeVisible()
  await expect.poll(() => account.reads).toBe(1)
  return account
}

for (const panel of ['小程序绑定', '更换辅助邮箱']) {
  test(
    panel + ' verifies another client’s rename while the tab stays visible',
    async ({ page }) => {
      const current = await foreground(page)
      let reads = 0
      const mini = panel === '小程序绑定'
      await page.route('**/api/v1/account/' + (mini ? 'mini' : 'auxiliary'), (route) => {
        expect(route.request().method()).toBe('GET')
        reads++
        const status = mini
          ? { linked: true, method: 'email' }
          : { observed_at: 100, eligible: true, pending: null }
        return route.fulfill({ json: { ...status, account: current.name + '@dn7.cn' } })
      })
      current.name = 'february'
      current.revision = 3
      await button(page, panel).click()
      const status = page.locator('.name-status strong')
      await expect(status).toHaveText('february@dn7.cn')
      const refresh = button(page, '刷新状态')
      await expect(refresh).toBeEnabled()
      current.name = 'march'
      current.revision = 4
      await refresh.click()
      await expect(status).toHaveText('march@dn7.cn')
      await expect(page.locator('.status-bar .email')).toHaveText('march@dn7.cn')
      await expect(refresh).toBeEnabled()
      const prior = reads
      await refresh.click()
      await expect(refresh).toBeEnabled()
      expect(reads).toBe(prior + 1)
      expect(current.reads).toBe(3)
      await expect(page.getByRole('alert')).toHaveCount(0)
      for (const revision of [3, 4]) {
        current.name = 'february'
        current.revision = revision
        await refresh.click()
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(status).toHaveText('march@dn7.cn')
        await expect(page.locator('.status-bar .email')).toHaveText('march@dn7.cn')
      }
      current.revision = 5
      await refresh.click()
      await expect(status).toHaveText('february@dn7.cn')
      await expect(refresh).toBeEnabled()
      await expect(page.getByRole('alert')).toHaveCount(0)
    },
  )
}

test('membership and inbox checks publish only a verified address to the workspace', async ({
  page,
}) => {
  const current = await foreground(page)
  current.name = 'february'
  current.revision = 3
  await button(page, '刷新会员资料').click()
  await expect(page.locator('.account-summary strong')).toHaveText('february@dn7.cn')
  await expect(page.locator('.status-bar .email')).toHaveText('february@dn7.cn')
  await expect(button(page, '刷新会员资料')).toBeEnabled()
  await button(page, '返回工作台').click()
  await page.route('**/api/v1/account/protection', (route) =>
    route.fulfill({
      json: {
        authenticator: true,
        recovery_confirmed: true,
        remaining_codes: 8,
        observed_at: 1900000000,
        unlocked_until: null,
      },
    }),
  )
  current.name = 'march'
  current.revision = 4
  await button(page, '个人收件箱').click()
  await expect(page.locator('.mail-top bdi')).toHaveText('march@dn7.cn')
  await expect(page.locator('.status-bar .email')).toHaveText('march@dn7.cn')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(current.reads).toBe(3)
})

test('a late visibility check cannot restore the old address after a verified rename', async ({
  page,
}) => {
  await fixture(page)
  let current = { ...record }
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let checking = false
  let blockLogin = false
  let pending = 0
  let writes = 0
  await page.route('**/api/v1/auth/me', async (route) => {
    const json = { ...profile, user: { ...profile.user, email: current.name + '@dn7.cn' } }
    if (blockLogin) {
      pending++
      await held
      await route.fulfill({ json })
      pending--
    } else await route.fulfill({ json })
  })
  await page.route('**/api/v1/account/name', async (route) => {
    if (route.request().method() === 'GET') {
      if (checking) blockLogin = true
    } else {
      expect(route.request().method()).toBe('PUT')
      checking = blockLogin = false
      writes++
      current = {
        ...record,
        revision: 3,
        name: 'february',
        remaining: 0,
        protected: { ...record.protected, name: record.name },
      }
    }
    await route.fulfill({ json: current })
  })
  await page.reload()
  const press = (name: string) => button(page, name).click()
  await press('账户 JA')
  await press('管理用户名')
  await page.getByLabel('新用户名').fill('february')
  await press('核对改名')
  await page.getByRole('checkbox', { name: /december@dn7.cn/ }).check()
  await page.getByLabel('当前密码').fill('sample password')
  const visible = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  checking = true
  await visible()
  await expect.poll(() => pending).toBeGreaterThan(0)
  await press('确认改名')
  await expect(page.locator('.name-success')).toBeVisible()
  await expect(page.locator('.name-status')).toContainText('february@dn7.cn')
  release()
  await expect.poll(() => pending).toBe(0)
  await press('完成')
  await expect(page.locator('.account-summary strong')).toHaveText('february@dn7.cn')
  await press('关闭')
  await expect(button(page, '账户 FE')).toBeVisible()
  current = {
    ...current,
    revision: 4,
    name: record.name,
    protected: { ...record.protected, name: 'february', can_restore: false },
  }
  await visible()
  await expect(button(page, '账户 JA')).toBeVisible()
  expect(writes).toBe(1)
})

test('a second rename asks about the exact old address and never retries a lost update', async ({
  page,
}) => {
  await fixture(page)
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { ...profile, user: { ...profile.user, email: 'january@dn7.cn' } } }),
  )
  const writes: unknown[] = []
  await page.route('**/api/v1/account/name', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: record })
    expect(route.request().method()).toBe('PUT')
    expect(route.request().headers()['if-match']).toBe('"2"')
    expect(route.request().headers()['x-csrf-token']).toBe(profile.csrf_token)
    writes.push(route.request().postDataJSON().change)
    await route.abort()
  })
  await page.reload()
  const press = (name: string) => button(page, name).click()
  await press('账户 JA')
  await press('管理用户名')
  await page.getByLabel('新用户名').fill('february')
  await press('核对改名')
  const check = page.getByRole('checkbox', { name: /december@dn7.cn/ })
  await expect(check).not.toBeChecked()
  await page.getByLabel('当前密码').fill('sample password')
  await press('确认改名')
  await expect(check).toBeFocused()
  await press('取消')
  expect(writes).toEqual([])
  await press('核对改名')
  await expect(check).not.toBeChecked()
  await fits(page)
  await accessible(page)
  await check.check()
  await page.getByLabel('当前密码').fill('sample password')
  await press('确认改名')
  await expect(page.getByText(/操作不会自动重试/)).toBeVisible()
  await expect(page.getByLabel('当前密码')).toHaveCount(0)
  await press('刷新资料')
  await expect(page.locator('.protected-address')).toContainText('december@dn7.cn')
  expect(writes).toEqual([{ action: 'rename', name: 'february', release: 'december' }])
})
