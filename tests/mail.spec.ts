import { test, expect, type Page } from '@playwright/test'
import { button, fixture } from './account-page'
import { profile } from './account-fixtures'
import type { Summary } from '../src/mail/schema'

const row: Summary = {
  id: '37bc4913-9448-4601-b555-f8ff3104a0ad',
  sender: 'sender@example.invalid',
  subject: 'Message',
  arrived_at: 1900000000,
  size: 128,
  attachment_count: 0,
  read: true,
  starred: false,
  folder: 'inbox',
  revision: 2,
}
async function inbox(page: Page) {
  await fixture(page)
  const address = 'reader@dn7.cn'
  const window = { observed_at: 1900000000, unlocked_until: 1900000600 }
  await page.route('**/api/v1/auth/me', (r) =>
    r.fulfill({ json: { ...profile, user: { ...profile.user, email: address } } }),
  )
  await page.route('**/api/v1/account/name', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
  )
  await page.route('**/api/v1/account/protection', (r) =>
    r.fulfill({
      json: {
        ...window,
        authenticator: true,
        recovery_confirmed: true,
        remaining_codes: 8,
      },
    }),
  )
  await page.route('**/api/v1/mail', (r) =>
    r.fulfill({
      json: {
        ...window,
        address,
        address_revision: 2,
        state: 'active',
        unread: 0,
        quota_bytes: 100000,
        used_bytes: 200,
      },
    }),
  )
  await page.reload()
  await button(page, '个人收件箱').click()
}
test('shows safe names for historical BOM-only or dot labels without changing message size', async ({
  page,
}) => {
  const subject = '\ufeff'
  const attachments = ['\ufeff', '\ufeff.', '..\ufeff', '\ufeff valid.txt \ufeff'].map(
    (filename) => ({ filename, size: 1, state: 'quarantined' }),
  )
  const text = 'text'
  const size =
    Buffer.byteLength(row.sender + text + subject) +
    attachments.reduce((total, file) => total + file.size + Buffer.byteLength(file.filename), 0)
  const message = { ...row, subject, attachment_count: attachments.length, size }
  await page.route('**/api/v1/mail/search', (r) =>
    r.fulfill({ json: { items: [message], next_cursor: null } }),
  )
  await page.route('**/api/v1/mail/messages/' + row.id, (r) =>
    r.fulfill({ json: { message, text, parts: 1, attachments } }),
  )
  await inbox(page)
  await page.locator('.mail-rows button').getByText('（无主题）', { exact: true }).click()
  await expect(page.locator('.mail-attachment bdi')).toHaveText([
    '未命名附件',
    '未命名附件',
    '未命名附件',
    'valid.txt',
  ])
  await expect(page.locator('.mail-body')).toContainText('（无主题）')
  expect(await page.locator('.mail-body').textContent()).not.toContain('\ufeff')
})
