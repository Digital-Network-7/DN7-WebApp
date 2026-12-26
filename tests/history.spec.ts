import { test, expect } from '@playwright/test'
import { accessible, button, fits, fixture } from './account-page'
import { report } from './history-fixtures'
import { profile } from './account-fixtures'

const endpoint = '**/api/v1/account/usage?limit=*'
const january = { starts_at: Date.UTC(2027, 0, 1) / 1000, ends_at: Date.UTC(2027, 1, 1) / 1000 }
const december = { starts_at: Date.UTC(2026, 11, 1) / 1000, ends_at: january.starts_at }
function januaryReport() {
  const history = report()
  history.as_of = january.starts_at + 1
  history.periods = history.periods.map((reading, i) => ({
    ...reading,
    starts_at: Date.UTC(2027, -i, 1) / 1000,
    ends_at: Date.UTC(2027, 1 - i, 1) / 1000,
  }))
  return history
}
test('a UTC year change during the login check refreshes current usage before showing history', async ({
  page,
}) => {
  const end = january.starts_at * 1000
  await page.clock.setFixedTime(end - 500)
  const api = await fixture(page)
  api.data.period = december
  let release = () => {}
  let checking = false
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/auth/me', async (route) => {
    if (api.reads === 1) {
      checking = true
      await hold
    }
    await route.fulfill({ json: profile })
  })
  await page.route(endpoint, (r) => r.fulfill({ json: januaryReport() }))
  await button(page, '账户 RE').click()
  await expect.poll(() => checking).toBe(true)
  api.data.period = january
  await page.clock.setFixedTime(end + 1000)
  release()
  await expect(page.locator('.account-usage .account-heading')).toContainText('2027-01 UTC')
  expect(api.reads).toBe(2)
  await button(page, '历史用量').click()
  await expect(page.locator('.history-list>li').first()).toContainText('2027-01')
  expect(api.reads).toBe(2)
})

test('a frozen client clock at month end cannot repeatedly schedule short refreshes', async ({
  page,
}) => {
  const end = january.starts_at * 1000
  await page.clock.install({ time: end - 60000 })
  const api = await fixture(page)
  api.data.period = december
  await page.clock.pauseAt(end - 10000)
  await page.evaluate((at) => {
    Date.now = () => at
  }, end - 250)
  await button(page, '账户 RE').click()
  const refresh = button(page, '刷新会员资料')
  await expect(refresh).toBeEnabled()
  await page.clock.fastForward(1000)
  await expect.poll(() => api.reads).toBe(2)
  await expect(refresh).toBeEnabled()
  await page.clock.fastForward(10000)
  await expect(refresh).toBeEnabled()
  expect(api.reads).toBe(2)
})

for (const fixed of [false, true]) {
  test(
    'a newer history month triggers a bounded current usage check with a ' +
      (fixed ? 'stale' : 'fresh') +
      ' second snapshot',
    async ({ page }) => {
      await page.clock.setFixedTime(Date.UTC(2030, 0, 1))
      const api = await fixture(page)
      api.data.period = december
      let histories = 0
      await page.route(endpoint, (r) => {
        histories++
        if (!fixed) api.data.period = january
        return r.fulfill({ json: januaryReport() })
      })
      await button(page, '账户 RE').click()
      await expect(page.locator('.account-usage .account-heading')).toContainText('2026-12 UTC')
      expect(api.reads).toBe(1)
      await button(page, '历史用量').click()
      if (fixed) {
        await expect(page.getByRole('alert')).toContainText('统计月份不一致')
        await expect(page.locator('.history-list')).toHaveCount(0)
      } else {
        await expect(page.locator('.account-usage .account-heading')).toContainText('2027-01 UTC')
        await expect(page.locator('.history-list>li').first()).toContainText('2027-01')
      }
      expect(api.reads).toBe(2)
      expect(histories).toBeLessThanOrEqual(2)
    },
  )
}
test('history loads only on request, switches range and explains frozen bytes', async ({
  page,
}) => {
  const reads: string[] = []
  await page.route(endpoint, (r) => {
    const url = new URL(r.request().url())
    expect(r.request().method()).toBe('GET')
    reads.push(url.search)
    return r.fulfill({ json: report(url.search === '?limit=12' ? 12 : 6) })
  })
  await fixture(page)
  await button(page, '账户 RE').click()
  const toggle = button(page, '历史用量')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(reads).toEqual([])
  await toggle.focus()
  await page.keyboard.press('Enter')
  const months = page.locator('.history-list>li')
  await expect(months).toHaveCount(6)
  await expect(months.first()).toContainText('2026-11')
  await expect(months.first()).toContainText('300 B')
  await expect(months.nth(1)).toContainText('暂无记录')
  await expect(months.nth(1).locator('summary')).toHaveCount(0)
  await expect(months.first().locator('rect')).toHaveAttribute('width', '75')
  await months.first().locator('summary').focus()
  await page.keyboard.press('Space')
  await expect(months.first().locator('dd')).toHaveText(['120 B', '180 B', '240 B', '30 B', '7 B'])
  await expect(months.first()).toContainText('冻结流量已包含在预留中')
  await accessible(page)
  await button(page, '近 12 个月').click()
  await expect(months).toHaveCount(12)
  await expect(months.last()).toContainText('2025-12')
  await button(page, '刷新会员资料').click()
  await expect.poll(() => reads).toEqual(['?limit=6', '?limit=12', '?limit=12'])
  await toggle.click()
  await expect(months).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button(page, '账户 RE')).toBeFocused()
})

test('disabled metering can preserve history and a missing month is distinct from zero', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const large = report()
  large.periods[0]!.usage!.downloaded_bytes = '18446744073709551495'
  large.metering_enabled = false
  const zero = large.periods[2]!.usage!
  for (const key of Object.keys(zero) as (keyof typeof zero)[]) zero[key] = '0'
  await page.route(endpoint, (r) => r.fulfill({ json: large }))
  await fixture(page)
  await button(page, 'English').click()
  await button(page, 'Account RE').click()
  await button(page, 'Usage history').click()
  const months = page.locator('.history-list>li')
  await expect(page.locator('.history-note')).toContainText('Metering is currently off')
  await expect(months.first().locator('data')).toHaveAttribute('value', '18446744073709551615')
  await expect(months.nth(1)).toContainText('No records')
  await expect(months.nth(2)).toContainText('0 B')
  await months.first().locator('summary').click()
  await expect(months.first().locator('dd').nth(1)).toHaveText('18446744073709551495 B')
  await fits(page)
  await accessible(page)
})
test('a failed history read leaves the current plan usable and permits recovery after clock rollback', async ({
  page,
}) => {
  let index = 0
  await page.route(endpoint, (r) => {
    index++
    if (index === 1) return r.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
    if (index === 2)
      return r.fulfill({ json: { metering_enabled: true, as_of: null, periods: [] } })
    return r.fulfill({ json: report() })
  })
  await fixture(page)
  await button(page, '账户 RE').click()
  await button(page, '历史用量').click()
  await expect(page.getByRole('alert')).toContainText('此服务暂未提供用量历史')
  await expect(page.locator('.account-summary')).toContainText('Free')
  await expect(page.locator('.account-benefits .account-heading span')).toHaveText('高速 常规')
  await button(page, '重试查询').click()
  await expect(page.locator('.history-body')).toContainText('暂时无法确认统计月份')
  await expect(page.locator('.history-list')).toHaveCount(0)
  await button(page, '刷新会员资料').click()
  await expect(page.locator('.history-list>li')).toHaveCount(6)
  expect(index).toBe(3)
})
test('a session change during a history request discards the data before it can render', async ({
  page,
}) => {
  const session = await fixture(page)
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let started = false
  await page.route(endpoint, async (r) => {
    started = true
    await pending
    await r.fulfill({ json: report() })
  })
  await button(page, '账户 RE').click()
  await button(page, '历史用量').click()
  try {
    await expect.poll(() => started).toBe(true)
    session.token = 'other-session'
    await expect(page.locator('.history-list')).toHaveCount(0)
  } finally {
    release()
  }
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(page.locator('.account-dialog')).toHaveCount(0)
})
