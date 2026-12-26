import { expect, test } from '@playwright/test'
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
