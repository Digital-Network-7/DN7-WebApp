import { test, expect } from '@playwright/test'
import { example, measured } from './account-fixtures'
import { accessible, button, fits, fixture } from './account-page'

test('benefits come from the session, absent usage stays unknown, and the dialog is keyboard accessible', async ({
  page,
}) => {
  const api = await fixture(page)
  const open = button(page, '账户 RE')
  await open.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.account-summary')).toContainText('Free')
  await expect(dialog.locator('.account-benefits .account-heading span')).toHaveText('高速 常规')
  await expect(dialog.locator('.account-usage')).toContainText('2026-11 UTC')
  await expect(dialog.locator('.usage-empty')).toContainText('暂无已确认')
  await expect(dialog.locator('.usage-data,meter,a')).toHaveCount(0)
  await expect(dialog.locator('.plan-table tbody th')).toHaveText([
    '月费',
    '年费',
    '带宽',
    '调度',
    '私有网络',
    '建网区域',
  ])
  await expect(dialog.locator('tbody td')).toHaveText([
    '¥0',
    '¥0.99',
    '¥9.90',
    '¥0',
    '¥9.90',
    '¥99',
    '高速',
    '极速',
    '极速',
    '常规',
    '优先',
    '优先',
    '1',
    '2',
    '5',
    '中国大陆',
    '大陆或境外',
    '大陆或境外',
  ])
  await fits(page)
  await accessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open).toBeFocused()
  expect(api.exits).toBe(0)
})
test('English benefit labels follow plan IDs even when server speeds and ranks change', async ({
  page,
}) => {
  const api = await fixture(page)
  api.data = measured()
  for (const tier of api.data.plans) {
    tier.speed_mbps = 7654
    tier.priority = (tier.priority % 3) + 1
  }
  await button(page, 'English').click()
  await button(page, 'Account RE').click()
  await expect(page.locator('.account-benefits .account-heading span')).toHaveText(
    'Ultra speed Priority',
  )
  const table = page.locator('.plan-table')
  await expect(table.locator('tbody th')).toHaveText([
    'Monthly',
    'Annual',
    'Bandwidth',
    'Scheduling',
    'Private networks',
    'Regions',
    'Monthly data',
    'After limit',
  ])
  await expect(table.locator('tbody tr:nth-child(3) td')).toHaveText([
    'High speed',
    'Ultra speed',
    'Ultra speed',
  ])
  await expect(table.locator('tbody tr:nth-child(4) td')).toHaveText([
    'Standard',
    'Priority',
    'Priority',
  ])
  await expect(table.locator('tbody tr:last-child td')).toHaveText(['—', 'Speed limited', '—'])
  for (const area of [page.locator('.account-benefits'), table]) {
    expect(await area.innerHTML()).not.toMatch(/7654|1024|[mk]bps|\b(first|second|third)\b/i)
  }
})
test('a price change applies on refresh without changing the account revision', async ({
  page,
}) => {
  const api = await fixture(page)
  await button(page, '账户 RE').click()
  const prices = page.locator('.plan-table tbody tr:nth-child(-n+2) td:nth-child(3)')
  await expect(prices).toHaveText(['¥0.99', '¥9.90'])
  const pro = api.data.plans.find((tier) => tier.plan === 'pro')!
  pro.monthly_fen = 299
  pro.yearly_fen = 2990
  await button(page, '刷新会员资料').click()
  await expect(prices).toHaveText(['¥2.99', '¥29.90'])
  await expect(page.locator('.account-summary')).toContainText('Free')
})
test('measured data keeps reserved bytes separate, handles zero allowances, and updates on refresh', async ({
  page,
}) => {
  const api = await fixture(page)
  api.data = measured()
  await button(page, '账户 RE').click()
  await expect(page.locator('.account-summary')).toContainText('Pro')
  await expect(page.locator('.usage-total')).toContainText('4 MiB / 8 MiB')
  await expect(page.locator('meter')).toHaveAttribute('value', '50')
  await expect(page.locator('.usage-data dd')).toHaveText(['1 MiB', '5 MiB', '128 KiB'])
  await expect(page.locator('.account-benefits')).toContainText('2026-12-01 00:00:00 UTC')
  await expect(page.locator('.account-benefits .account-heading span')).toHaveText('极速 优先')
  await expect(page.locator('tbody tr:last-child td')).toHaveText(['—', '限速', '—'])
  await accessible(page)
  for (const width of [820, 390, 320]) {
    await page.setViewportSize({ width, height: 600 })
    await fits(page)
  }
  await accessible(page)
  api.data.plans[2]!.monthly_high_speed_bytes = '0'
  api.data.revision++
  await button(page, '刷新会员资料').click()
  await expect(page.locator('.usage-data')).toContainText('本期不含高速流量')
  await expect(page.locator('meter')).toHaveCount(0)
  api.data = { ...example('ultra'), revision: 3, period: null }
  await button(page, '刷新会员资料').click()
  await expect(page.locator('.account-summary')).toContainText('Ultra')
  await expect(page.locator('.account-benefits .account-heading span')).toHaveText('极速 优先')
  await expect(page.locator('.account-usage')).not.toContainText('UTC')
  await button(page, '返回工作台').click()
  await page.setViewportSize({ width: 1366, height: 850 })
  await expect(page.getByText('ULTRA', { exact: true })).toBeVisible()
})
test('missing membership service never blocks signing out', async ({ page }) => {
  const api = await fixture(page)
  api.status = 404
  await button(page, 'English').click()
  await button(page, 'Account RE').click()
  await expect(page.getByRole('alert')).toContainText('unavailable on this server')
  await expect(page.getByRole('table')).toHaveCount(0)
  await button(page, 'Sign out').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(api.exits).toBe(1)
})
test('a refreshed lower revision never overwrites benefits and a session switch removes the panel', async ({
  page,
}) => {
  const api = await fixture(page)
  api.data.revision = 2
  await button(page, '账户 RE').click()
  await expect(page.getByRole('table')).toBeVisible()
  api.data = example('ultra')
  await button(page, '刷新会员资料').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.locator('.account-summary')).not.toContainText('Ultra')
  api.token = 'new-login'
  await button(page, '刷新会员资料').click()
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(api.exits).toBe(0)
})
test('the closed account panel checks expiration without guessing a replacement tier', async ({
  page,
}) => {
  const api = await fixture(page)
  const now = Math.floor(Date.now() / 1000)
  api.data = { ...example('ultra'), starts_at: now - 5, ends_at: now + 3 }
  await button(page, '账户 RE').click()
  await expect(page.locator('.account-summary')).toContainText('Ultra')
  await button(page, '返回工作台').click()
  await expect(page.locator('.status-bar .badge')).toHaveText('ULTRA')
  api.data = example('pro')
  await expect(page.locator('.status-bar .badge')).toHaveText('PRO', { timeout: 6000 })
  expect(api.reads).toBe(1)
})

test('a reporting gap, pending reservation and confirmed excess stay distinct on mobile', async ({
  page,
}) => {
  const api = await fixture(page)
  api.data = { ...example(), period: null }
  await button(page, 'English').click()
  await button(page, 'Account RE').click()
  await expect(page.locator('.usage-empty')).toContainText('reporting period')
  const refresh = button(page, 'Refresh membership')
  api.data = example()
  await refresh.click()
  await expect(page.locator('.usage-empty')).toContainText('Metering is off or')
  await expect(page.locator('.account-usage data,meter')).toHaveCount(0)
  api.data = measured()
  await refresh.click()
  await expect(page.locator('.usage-hold.active')).toContainText('Reserved and pending')
  await expect(page.locator('meter')).toHaveAttribute('value', '50')
  await page.setViewportSize({ width: 320, height: 600 })
  const exact = page.locator('.usage-exact')
  await exact.locator('summary').click()
  await expect(exact.locator('code')).toHaveText([
    '1048576 B',
    '5242880 B',
    '4194304 B',
    '131072 B',
  ])
  await fits(page)
  await accessible(page)
  api.data.usage!.reserved_bytes = '0'
  api.data.plans[2]!.monthly_high_speed_bytes = '1024'
  await refresh.click()
  await expect(page.locator('.usage-hold.active')).toHaveCount(0)
  await expect(page.locator('.usage-total')).toContainText('4 MiB / 1 KiB')
  await expect(page.locator('meter')).toHaveAttribute('aria-valuetext', 'Above current allowance')
  await fits(page)
  api.data.usage!.high_speed_bytes = '1'
  api.data.plans[2]!.monthly_high_speed_bytes = '18446744073709551615'
  await refresh.click()
  await expect(page.locator('meter')).toHaveAttribute('aria-valuetext', '<0.1%')
  await expect(page.locator('.usage-total data').first()).toHaveAttribute('value', '1')
  await fits(page)
})
