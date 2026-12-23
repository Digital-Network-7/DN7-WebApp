import { expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { example, profile } from './account-fixtures'

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export async function fixture(page: Page) {
  const api = { status: 200, data: example(), token: profile.csrf_token, reads: 0, exits: 0 }
  await page.route('**/api/v1/auth/me', (r) =>
    r.fulfill({ json: { user: { ...profile.user, plan: api.data.plan }, csrf_token: api.token } }),
  )
  for (const endpoint of ['identities', 'devices']) {
    await page.route('**/api/v1/' + endpoint, (r) =>
      r.fulfill({ json: { items: [], next_cursor: null } }),
    )
  }
  await page.route('**/api/v1/agent/devices', (r) =>
    r.fulfill({ json: { enabled: false, items: [] } }),
  )
  await page.route('**/api/v1/account/membership', (r) => {
    expect(r.request().method()).toBe('GET')
    api.reads++
    return r.fulfill({
      status: api.status,
      json: api.status === 200 ? api.data : { error: { code: 'not_found' } },
    })
  })
  await page.route('**/api/v1/auth/logout', (r) => {
    expect(r.request().headers()['x-csrf-token']).toBe(profile.csrf_token)
    api.exits++
    return r.fulfill({ status: 204 })
  })
  await page.goto('/')
  await expect(button(page, '刷新列表')).toBeEnabled()
  expect(api.reads).toBe(0)
  return api
}
export async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
export async function fits(page: Page) {
  const dialog = page.getByRole('dialog')
  expect(
    await dialog.evaluate((el) =>
      [el, ...el.querySelectorAll('.account-content,.plan-table')].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  ).toBe(true)
  const logout = dialog.locator('footer button:last-child')
  await expect(logout).toBeInViewport({ ratio: 1 })
}
