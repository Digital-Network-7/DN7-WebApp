import { test, expect, type Page } from '@playwright/test'
import { profile } from './account-fixtures'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
test('unconfirmed snippet writes require a fresh list and never automatically retry', async ({
  page,
}) => {
  let reads = 0,
    writes = 0
  await page.route('**/api/v1/auth/me', (r) => r.fulfill({ json: profile }))
  for (const key of ['identities', 'devices']) {
    await page.route('**/api/v1/' + key, (r) =>
      r.fulfill({ json: { items: [], next_cursor: null } }),
    )
  }
  await page.route('**/api/v1/agent/devices', (r) =>
    r.fulfill({ json: { enabled: false, items: [] } }),
  )
  await page.route('**/api/v1/snippets', (r) => {
    if (r.request().method() === 'GET') {
      reads++
      if (reads === 1) return r.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
      return r.fulfill({ json: { items: [], next_cursor: null } })
    }
    writes++
    return r.abort()
  })
  await page.goto('/')
  await button(page, 'English').click()
  await button(page, 'Snippets').click()
  await expect(page.getByRole('alert')).toContainText('does not offer snippets')
  await expect(button(page, 'New snippet')).toBeDisabled()
  await button(page, 'Refresh snippets').click()
  await button(page, 'New snippet').click()
  await page.getByLabel('Snippet name').fill('Reader')
  await page.getByLabel('Single-line text').fill('Sample')
  await button(page, 'Save snippet').click()
  await expect(page.getByRole('alert')).toContainText('unconfirmed')
  await expect(page.getByLabel('Single-line text')).toHaveValue('Sample')
  await expect(button(page, 'Save snippet')).toBeDisabled()
  await button(page, 'Cancel').click()
  await expect(page.getByRole('dialog')).toContainText('library is empty')
  expect(writes).toBe(1)
  expect(reads).toBe(3)
})
