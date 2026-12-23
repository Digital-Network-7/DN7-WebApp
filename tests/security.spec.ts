import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { profile } from './account-fixtures'
import { accessible, button, fixture } from './account-page'
import { login, logins } from './login-fixtures'

const other = login(1)
const short = other.id.slice(0, 8)
const current = '  browser fixture  '
const next = '密'.repeat(42) + 'ab'
const modal = (page: Page) => page.getByRole('dialog')
const rows = (page: Page) => page.locator('.login-list li')
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const submit = (page: Page) => button(page, '更新密码并退出')
const revoke = (page: Page) => button(page, '撤销登录 ' + short)
const problem = (page: Page) => page.getByRole('alert')

async function setup(page: Page, count = 3) {
  await page.route('**/api/v1/account/usage**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
  )
  const account = await fixture(page)
  const state = {
    account,
    items: logins(count).others,
    reads: [] as string[],
    writes: 0,
    badCursor: false,
    result: 'ok' as
      | 'ok'
      | 'delayed'
      | 'password'
      | 'rate'
      | 'expired'
      | 'lost'
      | 'unknown'
      | 'conflict'
      | 'gone'
      | 'invalid',
    badPage: false,
    holdRead: false,
  }
  let release = () => {}
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/api\/v1\/account\/(?:logins(?:[/?].*)?|password)$/, async (route) => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    const headers = await request.allHeaders()
    const fail = (code: string, status: number) =>
      route.fulfill({ status, json: { error: { code } } })
    if (request.method() === 'GET') {
      expect(pathname).toBe('/api/v1/account/logins')
      expect(headers['x-csrf-token']).toBeUndefined()
      state.reads.push(search)
      if (state.holdRead) await hold
      if (search && state.badCursor) return fail('version_conflict', 412)
      const start = search ? 25 : 0
      if (start) expect(search === '?after=' + state.items[24]!.id).toBe(true)
      const others = state.items.slice(start, start + 25)
      return route.fulfill({
        json: {
          current: login(0),
          others: state.badPage ? [login(0)] : others,
          next_cursor: state.items.length > start + 25 ? others.at(-1)!.id : null,
        },
      })
    }
    state.writes++
    expect(search).toBe('')
    expect(headers['x-csrf-token'] === profile.csrf_token).toBe(true)
    expect(headers['if-match']).toBeUndefined()
    const single = request.method() === 'DELETE'
    if (single) {
      expect(pathname).toBe('/api/v1/account/logins/' + other.id)
      expect(request.postData() === null).toBe(true)
      expect(headers['content-type']).toBeUndefined()
    } else {
      expect(headers['content-type']).toBe('application/json')
      const payload = request.postDataJSON()
      expect(payload.current_password === current).toBe(true)
      if (request.method() === 'POST') {
        expect(pathname).toBe('/api/v1/account/logins/revoke-others')
        expect(Object.keys(payload)).toEqual(['current_password'])
      } else {
        expect(request.method()).toBe('PUT')
        expect(pathname).toBe('/api/v1/account/password')
        expect(Object.keys(payload).sort()).toEqual(['current_password', 'new_password'])
        expect(payload.new_password === next).toBe(true)
      }
    }
    switch (state.result) {
      case 'delayed':
        await hold
        break
      case 'password':
        return fail('current_password_invalid', 403)
      case 'rate':
        return fail('rate_limited', 429)
      case 'expired':
        return fail('csrf_invalid', 403)
      case 'conflict':
        return fail('operation_conflict', 409)
      case 'gone':
        return fail('not_found', 404)
      case 'invalid':
        return fail('invalid_input', 400)
      case 'unknown':
        await page.route('**/api/v1/auth/me', (r) =>
          r.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
        )
        return route.abort()
      case 'lost':
        return route.abort()
    }
    state.items = single ? state.items.slice(1) : []
    return route.fulfill({ status: 204 })
  })
  return { state, release }
}
async function enter(page: Page) {
  await button(page, '账户 RE').click()
  await button(page, '账户安全').click()
  await expect(page.locator('.login-current')).toBeVisible()
}
async function values(page: Page, fresh = next, repeat = fresh) {
  await field(page, '当前密码').fill(current)
  await field(page, '新密码').fill(fresh)
  await field(page, '确认新密码').fill(repeat)
}
async function cleared(page: Page) {
  const clear = await page
    .locator('input[type=password]')
    .evaluateAll((inputs) => inputs.every((el) => (el as HTMLInputElement).value === ''))
  expect(clear).toBe(true)
  expect(
    await page.evaluate(
      () =>
        Object.keys(localStorage).every((key) => key === 'dn7.language') &&
        sessionStorage.length === 0,
    ),
  ).toBe(true)
  expect(new URL(page.url()).search).toBe('')
}
async function screenshot(page: Page, name: string) {
  const dir = process.env.DN7_SECURITY_PREVIEW
  if (dir) {
    await expect(page.locator('input[type=password]')).toHaveCount(0)
    await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
  }
}
async function layout(page: Page) {
  const result = await modal(page).evaluate((root) => {
    const tests = [
      root,
      ...root.querySelectorAll<HTMLElement>(
        '.login-client,.login-row,.security-content,button,footer,input:not([type=hidden])',
      ),
    ]
    return tests
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.tagName, el.className, el.clientWidth, el.scrollWidth])
  })
  expect(result, 'security layout at ' + page.viewportSize()?.width).toEqual([])
}

test('separates this login, shows UTC estimates and restores keyboard focus on return', async ({
  page,
}) => {
  const { state } = await setup(page)
  await enter(page)
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('.login-current')).toContainText('Chrome · macOS')
  await expect(page.locator('.login-current button')).toHaveCount(0)
  await expect(page.locator('.security-summary')).toContainText('仅供辨识')
  await expect(rows(page).first()).toContainText('Safari · iOS')
  await expect(rows(page).first()).toContainText('2027-01-15 07:50:00 UTC')
  await expect(rows(page).first()).toContainText('#' + short)
  await screenshot(page, 'security-zh')
  await accessible(page)
  await revoke(page).focus()
  await page.keyboard.press('Enter')
  await expect(modal(page)).toContainText('此登录的终端')
  await expect(modal(page)).toContainText('上传可能已提交')
  await expect(modal(page)).toContainText('#' + short)
  await screenshot(page, 'security-review-zh')
  await button(page, '取消').click()
  await expect(revoke(page)).toBeFocused()
  await button(page, '返回账户').click()
  await expect(button(page, '账户安全')).toBeFocused()
  await expect(page.locator('.account-benefits')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button(page, '账户 RE')).toBeFocused()
  expect(state.writes).toBe(0)
})
test('loads 25 plus 5 rows with a unique short ID and restarts after a 412 cursor', async ({
  page,
}) => {
  const { state } = await setup(page, 30)
  state.items[1]!.id = other.id.replace('897f', '897e')
  await enter(page)
  await expect(rows(page)).toHaveCount(25)
  await expect(rows(page).nth(0)).toContainText('#' + other.id.slice(0, 13))
  await expect(rows(page).nth(1)).toContainText('#' + state.items[1]!.id.slice(0, 13))
  await button(page, '加载更多登录').click()
  await expect(rows(page)).toHaveCount(30)
  await expect(rows(page).nth(25)).toBeFocused()
  await expect(button(page, '加载更多登录')).toHaveCount(0)
  expect(state.reads).toEqual(['', '?after=' + state.items[24]!.id])
  await button(page, '刷新登录记录').click()
  state.badCursor = true
  await button(page, '加载更多登录').click()
  await expect(problem(page)).toContainText('登录记录已变化')
  await expect(rows(page)).toHaveCount(0)
  await expect(button(page, '修改密码')).toHaveCount(0)
  await button(page, '刷新登录记录').click()
  await expect(rows(page)).toHaveCount(25)
  expect(state.reads.at(-1)).toBe('')
  expect(state.writes).toBe(0)
})
test('only explicit confirmation revokes the chosen login once and leaves this browser active', async ({
  page,
}) => {
  const { state, release } = await setup(page)
  state.result = 'delayed'
  await enter(page)
  await revoke(page).click()
  expect(state.writes).toBe(0)
  await button(page, '确认撤销').evaluate((node) => {
    ;(node as HTMLButtonElement).click()
    ;(node as HTMLButtonElement).click()
  })
  await expect.poll(() => state.writes).toBe(1)
  await expect(button(page, '确认撤销')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(modal(page)).toBeVisible()
  release()
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('.login-current')).toBeVisible()
  await expect(revoke(page)).toHaveCount(0)
  expect(state.account.exits).toBe(0)
})
test('wrong credentials and throttling keep this login active and require explicit resubmission', async ({
  page,
}) => {
  const { state } = await setup(page, 29)
  await enter(page)
  await button(page, '退出其他登录').click()
  await expect(modal(page)).toContainText('尚未加载')
  await expect(modal(page)).toContainText('Agent 保留')
  for (const [code, text] of [
    ['password', '当前密码不正确'],
    ['rate', '稍后再试'],
  ] as const) {
    state.result = code
    await field(page, '当前密码').fill(current)
    await button(page, '确认退出其他登录').click()
    await expect(problem(page)).toContainText(text)
    await cleared(page)
  }
  state.result = 'ok'
  await field(page, '当前密码').fill(current)
  await button(page, '确认退出其他登录').click()
  await expect(modal(page)).toContainText('暂无其他登录')
  await expect(page.locator('.login-current')).toHaveCount(1)
  expect(state.writes).toBe(3)
})
test('new passwords preserve UTF-8, reject mismatches and sign out locally on exact success', async ({
  page,
}) => {
  const { state } = await setup(page)
  await enter(page)
  await button(page, '修改密码').click()
  await expect(modal(page)).toContainText('所有浏览器')
  await accessible(page)
  for (const [first, repeat, issue] of [
    ['a', 'a', '12–128'],
    ['密'.repeat(43), '密'.repeat(43), '12–128'],
    [current, current, '须与当前密码不同'],
    [next, next + ' ', '不一致'],
  ] as const) {
    await values(page, first, repeat)
    await submit(page).click()
    await expect(problem(page)).toContainText(issue)
  }
  expect(state.writes).toBe(0)
  await values(page)
  await submit(page).click()
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('密码已更新')
  expect(state.writes).toBe(1)
  expect(state.account.exits).toBe(0)
  await cleared(page)
})
test('a lost response never replays a signed-out login or a password write', async ({ page }) => {
  const { state } = await setup(page)
  await enter(page)
  state.result = 'lost'
  await revoke(page).click()
  await button(page, '确认撤销').click()
  await expect(problem(page)).toContainText('撤销结果未确认')
  await expect(rows(page)).toHaveCount(0)
  await button(page, '刷新登录记录').click()
  await button(page, '修改密码').click()
  await values(page)
  await submit(page).click()
  await expect(problem(page)).toContainText('密码更新结果未确认')
  await cleared(page)
  await button(page, '刷新登录记录').click()
  await expect(rows(page)).toHaveCount(3)
  expect(state.writes).toBe(2)
})
test('an interrupted update followed by an expired session does not imply password success', async ({
  page,
}) => {
  const { state } = await setup(page)
  await enter(page)
  state.result = 'unknown'
  await button(page, '修改密码').click()
  await values(page)
  await submit(page).click()
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(problem(page)).toContainText('无法确认密码是否已更新')
  expect(state.writes).toBe(1)
  await cleared(page)
})
test('a changed session prevents a pending decision from reaching another account', async ({
  page,
}) => {
  const { state } = await setup(page)
  await enter(page)
  await revoke(page).click()
  state.account.token = 'another-session'
  await button(page, '确认撤销').click()
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  expect(state.writes).toBe(0)
})
test('duplicate current login, stale entries and a rejected CSRF check leave no usable stale action', async ({
  page,
}) => {
  const { state } = await setup(page)
  state.badPage = true
  await button(page, '账户 RE').click()
  await button(page, '账户安全').click()
  await expect(problem(page)).toContainText('无法核实登录记录')
  state.badPage = false
  for (const reason of ['conflict', 'gone', 'expired'] as const) {
    state.result = reason
    await button(page, '刷新登录记录').click()
    await revoke(page).click()
    await button(page, '确认撤销').click()
    if (reason !== 'expired') {
      await expect(problem(page)).toContainText('登录记录已变化')
      await expect(rows(page)).toHaveCount(0)
    }
  }
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  expect(state.writes).toBe(3)
})
test('security works without plan data and abandons a pending list request on return', async ({
  page,
}) => {
  const { state, release } = await setup(page)
  state.account.status = 404
  state.holdRead = true
  await button(page, '账户 RE').click()
  await expect(problem(page)).toContainText('未提供会员')
  await button(page, '账户安全').click()
  await expect.poll(() => state.reads.length).toBe(1)
  await button(page, '返回账户').click()
  release()
  await expect(button(page, '账户安全')).toBeFocused()
  await expect(problem(page)).toContainText('未提供会员')
  await expect(rows(page)).toHaveCount(0)
  await button(page, '账户安全').click()
  await expect(rows(page)).toHaveCount(3)
  expect(state.writes).toBe(0)
})
test('reactivation clears pending credentials and revalidates the login list', async ({ page }) => {
  const { state } = await setup(page)
  await enter(page)
  await button(page, '修改密码').click()
  await values(page)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  state.items = []
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(modal(page)).toContainText('暂无其他登录')
  await button(page, '修改密码').click()
  await cleared(page)
  expect(state.writes).toBe(0)
})
test('a rejected password change clears credentials and does not sign out the current login', async ({
  page,
}) => {
  const { state } = await setup(page)
  await enter(page)
  await button(page, '修改密码').click()
  for (const [reason, message] of [
    ['invalid', '提交内容无效'],
    ['password', '当前密码不正确'],
  ] as const) {
    state.result = reason
    await values(page)
    await submit(page).click()
    await expect(problem(page)).toContainText(message)
    await cleared(page)
  }
  await button(page, '取消').click()
  await expect(page.locator('.login-current')).toBeVisible()
  expect(state.account.exits).toBe(0)
  expect(state.writes).toBe(2)
})
test('an unauthorized list immediately returns the user to sign-in', async ({ page }) => {
  const { state } = await setup(page)
  await page.route('**/api/v1/account/logins', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
  )
  await button(page, '账户 RE').click()
  await button(page, '账户安全').click()
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(problem(page)).toContainText('登录状态已变更')
  expect(state.writes).toBe(0)
})

test('English security and password pages fit compact screens and remain reachable by keyboard', async ({
  page,
}) => {
  const { state } = await setup(page, 5)
  await button(page, 'English').click()
  await button(page, 'Account RE').click()
  await button(page, 'Account security').click()
  await expect(rows(page)).toHaveCount(5)
  for (const width of [540, 401, 390, 320, 280]) {
    await page.setViewportSize({ width, height: 690 })
    await layout(page)
    if (width === 320) {
      await screenshot(page, 'security-en-mobile')
      await accessible(page)
    }
  }
  await button(page, 'Change password').click()
  await expect(field(page, 'Current password')).toHaveAttribute('type', 'password')
  await expect(field(page, 'New password')).toHaveAttribute('autocomplete', 'new-password')
  await expect(field(page, 'Confirm new password')).toHaveAttribute('type', 'password')
  for (const size of [
    { width: 280, height: 650 },
    { width: 320, height: 640 },
    { width: 540, height: 380 },
  ]) {
    await page.setViewportSize(size)
    await layout(page)
  }
  await button(page, 'Cancel').click()
  await expect(button(page, 'Change password')).toBeFocused()
  await button(page, 'Back to account').click()
  await expect(button(page, 'Account security')).toBeFocused()
  expect(state.writes).toBe(0)
})
