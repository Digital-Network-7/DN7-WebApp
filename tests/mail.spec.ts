import { test, expect, type Page } from '@playwright/test'
import { button, fixture } from './account-page'
import { profile } from './account-fixtures'
import type { Filter, Summary } from '../src/mail/schema'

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
async function removal(page: Page, lost: 'prepare' | 'commit') {
  const message = { ...row, folder: 'trash' }
  const calls = {
    prepare: 0,
    commit: 0,
    check: 0,
    detail: 0,
    operation: '',
    invalid: false,
    early: false,
  }
  const decision = (state: string) => ({
    operation_id: calls.operation,
    message_id: row.id,
    revision: row.revision,
    expires_at: 1900000090,
    state,
  })
  await page.route('**/api/v1/mail/search', (route) => {
    const show = route.request().postDataJSON().folder === 'trash' && !calls.commit
    return route.fulfill({ json: { items: show ? [message] : [], next_cursor: null } })
  })
  await page.route('**/api/v1/mail/messages/' + row.id, (route) => {
    calls.detail++
    return route.fulfill({ json: { message, text: 'private body', parts: 1, attachments: [] } })
  })
  await page.route('**/api/v1/mail/messages/' + row.id + '/removal', (route) => {
    calls.prepare++
    calls.operation = route.request().postDataJSON().operation_id
    return lost === 'prepare' ? route.abort() : route.fulfill({ json: decision('prepared') })
  })
  await page.route('**/api/v1/mail/removals/*', (route) => {
    expect(
      route
        .request()
        .url()
        .endsWith('/' + calls.operation),
    ).toBe(true)
    if (route.request().method() === 'POST') {
      calls.commit++
      return lost === 'commit' ? route.abort() : route.fulfill({ json: decision('committed') })
    }
    expect(route.request().method()).toBe('GET')
    calls.check++
    const status = decision(calls.commit && !calls.early ? 'committed' : 'prepared')
    return route.fulfill({ json: calls.invalid ? { ...status, revision: 99 } : status })
  })
  await inbox(page)
  await button(page, '回收站').click()
  await page.locator('.mail-rows button').first().click()
  await expect(page.getByText('private body')).toBeVisible()
  await button(page, '永久移除').click()
  await page.getByLabel('当前密码').fill('test password')
  await page.getByLabel('验证器动态码').fill('123456')
  await button(page, '验证移除请求').click()
  if (lost === 'commit') await button(page, '确认永久移除').click()
  await expect(button(page, '查询处理结果')).toBeEnabled()
  return calls
}

test('an unknown permanent removal keeps its original check across navigation and reopening', async ({
  page,
}) => {
  const calls = await removal(page, 'commit')
  await expect(button(page, '返回邮件')).toHaveCount(0)
  await button(page, '返回列表').click()
  await expect(page.getByText('private body')).toHaveCount(0)
  await expect(button(page, '永久移除')).toHaveCount(0)
  await expect(button(page, '查询处理结果')).toBeEnabled()
  await button(page, '刷新邮件').click()
  await button(page, '关闭').click()
  await button(page, '个人收件箱').click()
  await expect(button(page, '查询处理结果')).toBeEnabled()
  expect(calls.check).toBe(0)
  calls.invalid = true
  await button(page, '查询处理结果').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(button(page, '查询处理结果')).toBeEnabled()
  calls.invalid = false
  await button(page, '查询处理结果').click()
  await expect(page.getByText('邮件已移除。')).toBeVisible()
  await expect(button(page, '查询处理结果')).toHaveCount(0)
  expect(calls).toMatchObject({ prepare: 1, commit: 1, check: 2, detail: 1 })
})

test('an early status while a removal commit is in flight cannot reopen confirmation', async ({
  page,
}) => {
  const calls = await removal(page, 'commit')
  calls.early = true
  await button(page, '查询处理结果').click()
  await expect(page.getByText(/最终确认已发出/)).toBeVisible()
  await expect(button(page, '确认永久移除')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect(button(page, '查询处理结果')).toHaveCount(0)
  await button(page, '重新检查').click()
  await expect(button(page, '查询处理结果')).toBeEnabled()
  calls.early = false
  await button(page, '查询处理结果').click()
  await expect(page.getByText('邮件已移除。')).toBeVisible()
  expect(calls).toMatchObject({ prepare: 1, commit: 1, check: 2, detail: 1 })
})

test('a lost removal preparation rechecks the message and still requires explicit confirmation', async ({
  page,
}) => {
  const calls = await removal(page, 'prepare')
  await button(page, '关闭').click()
  await button(page, '个人收件箱').click()
  await expect(button(page, '查询处理结果')).toBeEnabled()
  await button(page, '查询处理结果').click()
  await expect(button(page, '确认永久移除')).toBeEnabled()
  await expect(page.getByText('private body')).toHaveCount(0)
  expect(calls).toMatchObject({ prepare: 1, commit: 0, check: 1, detail: 2 })
  await button(page, '确认永久移除').click()
  await expect(page.getByText('邮件已移除。')).toBeVisible()
  expect(calls.commit).toBe(1)
})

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
test('clears both visible and hidden filters when reselecting or switching mail folders', async ({
  page,
}) => {
  const requests: Filter[] = []
  await page.route('**/api/v1/mail/search', (route) => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ json: { items: [], next_cursor: null } })
  })
  await inbox(page)
  const term = page.getByLabel('发件人或主题')
  const since = page.locator('[name=since]')
  const until = page.locator('[name=until]')
  for (const folder of ['收件箱', '归档']) {
    await term.fill('keyword')
    await button(page, '按日期筛选').click()
    await since.fill('2026-04-03')
    await until.fill('2026-04-04')
    await button(page, '应用').click()
    await page
      .locator('.mail-nav')
      .getByRole('button', { name: new RegExp(folder) })
      .click()
    await expect(term).toHaveValue('')
    await expect(since).toBeHidden()
    await expect(since).toHaveValue('')
    await expect(until).toHaveValue('')
    await term.fill('again')
    await button(page, '搜索邮件').click()
    await expect(button(page, '刷新邮件')).toBeEnabled()
    expect(requests.at(-1)).toEqual({
      folder: folder === '收件箱' ? 'inbox' : 'archive',
      query: 'again',
    })
  }
})
for (const [folder, label, action] of [
  ['unread', '未读', '标为已读'],
  ['starred', '星标', '取消星标'],
  ['archive', '归档', '移至收件箱'],
  ['all', '全部邮件', '移入回收站'],
] as const) {
  test('recovers a filtered last page after ' + folder + ' changes', async ({ page }) => {
    const message: Summary = {
      ...row,
      folder: folder === 'archive' ? 'archive' : 'inbox',
      read: false,
      starred: true,
    }
    const first = Array.from({ length: 25 }, (_, i) => ({
      ...message,
      id: '80000000-e452-4572-b012-' + String(i).padStart(12, '0'),
    }))
    const cursor = first.at(-1)!.id
    let writes = 0
    const requests: Filter[] = []
    await page.route('**/api/v1/mail/search', (route) => {
      const filter: Filter = route.request().postDataJSON()
      requests.push(filter)
      return route.fulfill({
        json:
          filter.folder !== folder || (filter.after && writes)
            ? { items: [], next_cursor: null }
            : filter.after
              ? { items: [message], next_cursor: null }
              : { items: first, next_cursor: writes ? null : cursor },
      })
    })
    await page.route('**/api/v1/mail/messages/' + row.id, (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { message, text: 'text', parts: 1, attachments: [] } })
      writes++
      const change = route.request().postDataJSON()
      const updated = { ...message, revision: message.revision + 1 }
      if (change.action === 'read') updated.read = true
      else if (change.action === 'star') updated.starred = false
      else updated.folder = change.action
      return route.fulfill({ json: updated })
    })
    await inbox(page)
    await button(page, label).click()
    await page.getByLabel('发件人或主题').fill('Message')
    await button(page, '搜索邮件').click()
    await button(page, '下一页').click()
    await page.locator('.mail-rows button').first().click()
    await button(page, action).click()
    await expect(page.locator('.mail-rows button')).toHaveCount(25)
    await expect(button(page, '上一页')).toBeDisabled()
    await expect(button(page, '下一页')).toBeDisabled()
    await expect(page.getByLabel('发件人或主题')).toHaveValue('Message')
    expect(requests.slice(-2)).toEqual([
      { folder, query: 'Message', after: cursor },
      { folder, query: 'Message' },
    ])
    expect(writes).toBe(1)
  })
}
test('restores the applied keyword and local dates on refresh and page navigation', async ({
  page,
}) => {
  const requests: Filter[] = []
  let emptied = false
  const rows = Array.from({ length: 25 }, (_, i) => ({
    ...row,
    id: '37bc4913-9448-4601-b555-f8ff3104a0' + String(i).padStart(2, '0'),
  }))
  await page.route('**/api/v1/mail/search', (route) => {
    const filter: Filter = route.request().postDataJSON()
    requests.push(filter)
    return route.fulfill({
      json: emptied
        ? { items: [], next_cursor: null }
        : filter.after
          ? { items: [row], next_cursor: null }
          : { items: rows, next_cursor: rows.at(-1)!.id },
    })
  })
  await inbox(page)
  const term = page.getByLabel('发件人或主题')
  const since = page.locator('[name=since]')
  const until = page.locator('[name=until]')
  await term.fill('  Message  ')
  await button(page, '按日期筛选').click()
  await since.fill('2029-01-10')
  await until.fill('2031-01-12')
  await button(page, '应用').click()
  await expect(button(page, '下一页')).toBeEnabled()
  const applied = requests.at(-1)!
  expect(applied.query).toBe('Message')
  expect(applied.since).toBeDefined()
  expect(applied.until).toBeDefined()
  await expect(term).toHaveValue('Message')
  for (const action of ['刷新邮件', '下一页', '上一页']) {
    await term.fill('not applied')
    await since.fill('2020-01-02')
    await until.fill('')
    await button(page, action).click()
    await expect(button(page, '刷新邮件')).toBeEnabled()
    expect(requests.at(-1)).toEqual(
      action === '下一页' ? { ...applied, after: rows.at(-1)!.id } : applied,
    )
    await expect(term).toHaveValue('Message')
    await expect(since).toHaveValue('2029-01-10')
    await expect(until).toHaveValue('2031-01-12')
  }
  await button(page, '下一页').click()
  await expect(page.locator('.mail-rows button')).toHaveCount(1)
  const checks = requests.length
  emptied = true
  await button(page, '刷新邮件').click()
  await expect(page.getByText('没有符合条件的邮件')).toBeVisible()
  await expect(button(page, '上一页')).toBeDisabled()
  expect(requests.slice(checks)).toEqual([{ ...applied, after: rows.at(-1)!.id }, applied])
  await expect(since).toHaveValue('2029-01-10')
  await expect(until).toHaveValue('2031-01-12')
})
