import { test, expect } from '@playwright/test'
import { button, fixture } from './account-page'
import { example } from './account-fixtures'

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
