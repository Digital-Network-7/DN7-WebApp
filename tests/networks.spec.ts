import { test, expect } from '@playwright/test'
import { button, fixture } from './account-page'
import { example } from './account-fixtures'

test('checks standby candidates across request pages and keeps withdrawals on an older server', async ({
  page,
}) => {
  await fixture(page)
  const id = (n: number) => '8b53cad0-3116-4d30-8ea4-' + String(n).padStart(12, '0')
  const ref = (n: number) => ({ device_id: id(1000 + n), agent_id: id(n) })
  const entry = (n: number) => ({
    ...ref(n),
    device_name: 'Node ' + n,
    requested_at: 2,
    delivery: 'pending',
  })
  const network = {
    id: id(500),
    name: 'Lab',
    region: 'mainland',
    revision: 1,
    state: 'eligible',
    on_expiry: null,
    keep_rank: null,
    created_at: 1,
  }
  const base = { network_id: network.id, forwarding: false, revision: 66 }
  await page.route('**/api/v1/networks', (r) =>
    r.fulfill({
      json: {
        plan: 'free',
        limit: 1,
        remaining: 0,
        ends_at: null,
        observed_at: 10,
        notice_days: null,
        revision: 66,
        forwarding: false,
        items: [network],
      },
    }),
  )
  const paths: string[] = []
  let revision: number | undefined
  await page.route('**/api/v1/networks/' + network.id + '/requests**', (r) => {
    const url = new URL(r.request().url())
    expect(r.request().method()).toBe('GET')
    if (url.pathname.endsWith('/requests/candidates')) {
      expect(url.search).toBe('')
      paths.push('candidates')
      return revision
        ? r.fulfill({ json: { ...base, revision, items: [ref(66)] } })
        : r.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
    }
    paths.push(url.search)
    return r.fulfill({
      json: url.search
        ? { ...base, items: [entry(65)], next: null }
        : { ...base, items: Array.from({ length: 64 }, (_, i) => entry(i + 1)), next: id(64) },
    })
  })
  await page.route('**/api/v1/agent/devices', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        items: [1, 65, 66].map((n) => ({ ...ref(n), device_name: 'Node ' + n, online: true })),
      },
    }),
  )
  await page.route('**/api/v1/agent/routes', (r) =>
    r.fulfill({ json: { items: [1, 65, 66].map((n) => ({ ...ref(n), ready: true })) } }),
  )
  await button(page, '私有网络').click()
  await button(page, '设备申请 Lab').click()
  await button(page, '选择待命设备').click()
  await expect(page.getByRole('alert')).toContainText('暂时无法核对候选设备')
  await expect(button(page, '申请')).toHaveCount(0)
  await expect(button(page, '刷新申请')).toBeEnabled()
  await button(page, '撤回').first().click()
  await expect(button(page, '确认撤回')).toBeEnabled()
  await button(page, '取消').click()
  revision = base.revision + 1
  await button(page, '选择待命设备').click()
  await expect(page.getByRole('alert')).toContainText('私网清单已变化')
  await expect(button(page, '申请')).toHaveCount(0)
  await expect(button(page, '撤回').first()).toBeEnabled()
  await button(page, '刷新申请').click()
  revision = base.revision
  for (const last of [false, true]) {
    if (last) await button(page, '下一页').click()
    await button(page, '选择待命设备').click()
    await expect(button(page, '申请')).toHaveCount(1)
    await expect(page.locator('.net-list')).toContainText('Node 66')
    await button(page, '返回申请').click()
  }
  expect(paths).toEqual([
    '',
    'candidates',
    'candidates',
    '',
    'candidates',
    '?after=' + id(64),
    'candidates',
  ])
})

for (const phase of ['confirmation', 'loading', 'write']) {
  test('refreshes a device request at membership expiry during ' + phase, async ({ page }) => {
    await page.clock.install()
    const account = await fixture(page)
    account.data = example('pro')
    const id = '37bc4913-9448-4601-b555-f8ff3104a0ad'
    const device = {
      device_id: '33f449e4-23dd-47a8-8b88-000000000005',
      agent_id: '33f449e4-23dd-47a8-8b88-000000000006',
    }
    let checks = 0
    let choices = 0
    let writes = 0
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const observed = 1800000000
    let revision = 2
    await page.route('**/api/v1/networks', (route) => {
      checks++
      const expired = revision === 3
      return route.fulfill({
        json: {
          plan: account.data.plan,
          revision,
          limit: expired ? 1 : 2,
          remaining: 1,
          forwarding: false,
          observed_at: observed + (revision === 2 ? 0 : 12),
          ends_at: expired ? null : observed + (revision === 2 ? 10 : 3600),
          notice_days: expired ? null : 1,
          items: [
            {
              id,
              region: 'overseas',
              name: 'West',
              state: expired ? 'frozen_region' : 'eligible',
              on_expiry: expired ? null : 'frozen_region',
              revision: 1,
              created_at: observed - 1,
              keep_rank: null,
            },
          ],
        },
      })
    })
    await page.route('**/api/v1/networks/' + id + '/requests', async (route) => {
      if (route.request().method() === 'PUT') {
        writes++
        await held
        return route.abort()
      }
      return route.fulfill({
        json: {
          network_id: id,
          revision,
          forwarding: false,
          items: [],
          next: null,
        },
      })
    })
    await page.route('**/api/v1/agent/devices', (route) =>
      route.fulfill({
        json: { enabled: true, items: [{ ...device, device_name: 'Node', online: true }] },
      }),
    )
    await page.route('**/api/v1/agent/routes', async (route) => {
      choices++
      if (phase === 'loading') await held
      return route.fulfill({ json: { items: [{ ...device, ready: true }] } })
    })
    try {
      await button(page, '私有网络').click()
      await button(page, '设备申请 West').click()
      await button(page, '选择待命设备').click()
      await expect.poll(() => choices).toBeGreaterThan(0)
      if (phase !== 'loading') {
        await button(page, '申请').click()
        await expect(button(page, '确认申请')).toBeEnabled()
      }
      if (phase === 'write') {
        await button(page, '确认申请').click()
        await expect.poll(() => writes).toBe(1)
      }
      revision++
      account.data = example()
      await page.clock.fastForward(12000)
      if (phase === 'write') {
        expect(checks).toBe(2)
        release()
        await expect(page.getByRole('alert')).toContainText('系统不会自动重试')
        await button(page, '刷新申请').click()
      }
      await expect(page.locator('.net-balance')).toContainText('已冻结')
      release()
      await expect(button(page, '确认申请')).toHaveCount(0)
      await expect(button(page, '选择待命设备')).toHaveCount(0)
      expect(checks).toBe(3)
      revision++
      account.data = example('pro')
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(button(page, '选择待命设备')).toBeEnabled()
      expect(checks).toBe(4)
      expect(writes).toBe(phase === 'write' ? 1 : 0)
    } finally {
      release()
    }
  })
}

for (const result of ['duplicate', 'unknown']) {
  test(
    'handles a network review due during ' + result + ' create without replay',
    async ({ page }) => {
      await page.clock.install()
      const account = await fixture(page)
      account.data = example('pro')
      const observed = 1800000000
      const methods: string[] = []
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/api/v1/networks', async (route) => {
        const method = route.request().method()
        methods.push(method)
        if (method === 'POST') {
          await held
          return result === 'duplicate'
            ? route.fulfill({ status: 409, json: { error: { code: 'network_name_taken' } } })
            : route.abort()
        }
        expect(method).toBe('GET')
        const due = methods.length > 1
        return route.fulfill({
          json: {
            plan: 'pro',
            revision: 2,
            limit: 2,
            remaining: 1,
            forwarding: false,
            observed_at: observed + (due ? 6 : 0),
            ends_at: observed + 7 * 86400 + 5,
            notice_days: due ? 7 : null,
            items: [
              {
                id: '37bc4913-9448-4601-b555-f8ff3104a0ad',
                region: 'overseas',
                name: 'West',
                state: 'eligible',
                on_expiry: 'frozen_region',
                revision: 1,
                created_at: observed - 1,
                keep_rank: null,
              },
            ],
          },
        })
      })
      try {
        await button(page, '私有网络').click()
        await button(page, '新建私网').click()
        await page.getByLabel('私网名称').fill('West')
        await button(page, '确认创建').click()
        await expect.poll(() => methods).toEqual(['GET', 'POST'])
        await page.clock.fastForward(6000)
        expect(methods).toEqual(['GET', 'POST'])
        release()
        if (result === 'duplicate') {
          await expect.poll(() => methods).toEqual(['GET', 'POST', 'GET'])
          await expect(page.getByRole('alert')).toContainText('同名私网')
          await expect(page.getByLabel('私网名称')).toHaveValue('West')
          await button(page, '取消').click()
          await expect(page.locator('.net-notice')).toContainText('7 天内')
          expect(methods).toEqual(['GET', 'POST', 'GET'])
        } else {
          await expect(button(page, '重新获取配置')).toBeVisible()
          await page.clock.fastForward(60_000)
          expect(methods).toEqual(['GET', 'POST'])
        }
      } finally {
        release()
      }
    },
  )
}
