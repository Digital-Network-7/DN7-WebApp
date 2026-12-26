import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { verifiedServer } from './verified-server'
import { accessible, button, fits } from './account-page'

let lab: Awaited<ReturnType<typeof verifiedServer>>
test.beforeAll(async () => {
  lab = await verifiedServer()
})
test.afterAll(async () => {
  await lab?.close()
})
test('signup, verify, authenticate, rename and restore one permanent account', async ({ page }) => {
  const password = 'DN7-' + randomUUID()
  const email = randomUUID() + '@example.invalid'
  const name = 'birch' + randomUUID().slice(0, 8)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.name))
  const click = (title: string) => button(page, title).click()
  const fill = (label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value)
  const dialog = page.getByRole('dialog')
  await page.goto('/')
  await click('创建账户')
  await expect(page.locator('form input')).toHaveCount(1)
  await expect(page.locator('.dn7-prefix span')).toHaveText('@dn7.cn')
  await fill('用户名', 'admin')
  await click('下一步')
  await expect(page.getByRole('alert')).toContainText('保留名')
  await fill('用户名', name.toUpperCase())
  await click('下一步')
  await fill('辅助邮箱', 'me@sub.dn7.cn')
  await click('发送验证码')
  await expect(page.getByRole('alert')).toContainText('以外')
  await fill('辅助邮箱', email)
  await click('发送验证码')
  await expect(page.locator('.signup-address')).toHaveText(name + '@dn7.cn')
  await expect(page.getByLabel('六位验证码')).toBeVisible()
  await accessible(page)
  const code = lab.code(email)
  await fill('六位验证码', code === '000000' ? '111111' : '000000')
  await click('验证')
  await expect(page.getByRole('alert')).toContainText('验证码')
  await fill('六位验证码', code)
  await click('验证')
  await fill('登录密码', password)
  await fill('确认密码', password)
  await click('创建账户')
  await expect(page.getByRole('status')).toContainText('账户已创建')
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue(name + '@dn7.cn')
  await fill('密码', password)
  await click('登录')
  await click('账户 BI')
  // Recreate a review loaded a second before New Year, using the previous
  // calendar year only for this one browser read. Both writes reach Server.
  const years: number[] = []
  let currentYear = 0
  let firstRead = true
  await page.route('**/api/v1/account/name', async (route) => {
    if (route.request().method() === 'PUT') years.push(route.request().postDataJSON().expected_year)
    if (!firstRead || route.request().method() !== 'GET') return route.continue()
    firstRead = false
    const response = await route.fetch()
    const body = await response.json()
    currentYear = body.year
    const boundary = Date.UTC(currentYear, 0, 1) / 1000 - 28800
    await route.fulfill({
      response,
      json: { ...body, year: currentYear - 1, next_reset_at: boundary, observed_at: boundary - 1 },
    })
  })
  await click('管理用户名')
  await fill('新用户名', 'maple' + name.slice(5))
  await click('核对改名')
  await expect(dialog).toContainText(String(currentYear - 1) + ' 年内')
  await fill('当前密码', password)
  await click('确认改名')
  await expect(dialog.getByRole('alert')).toContainText('北京时间已跨年')
  await expect(button(page, '确认改名')).toHaveCount(0)
  expect(years).toEqual([currentYear - 1])
  await click('刷新资料')
  await expect(dialog.locator('.name-quota')).toContainText('1 / 1')
  await fill('新用户名', 'maple' + name.slice(5))
  await click('核对改名')
  await expect(dialog).toContainText('迁移第三方')
  await fill('当前密码', password)
  await click('确认改名')
  await expect(dialog.getByRole('status')).toContainText('已更新')
  await expect(dialog.locator('.name-quota')).toContainText('0 / 1')
  await expect(dialog.getByLabel('新用户名')).toHaveCount(0)
  await expect(dialog.locator('.protected-address')).toContainText(name + '@dn7.cn')
  await accessible(page)
  await page.setViewportSize({ width: 350, height: 680 })
  await fits(page)
  await click('换回旧名')
  await fill('当前密码', password)
  await click('确认换回')
  await expect(dialog.getByRole('status')).toContainText('已更新')
  await expect(dialog.locator('.name-status strong')).toHaveText(name + '@dn7.cn')
  await expect(dialog.locator('.protected-address')).toContainText('不能再次换回')
  expect(years).toEqual([currentYear - 1, currentYear, currentYear])
  await expect(dialog.locator('.name-quota')).toContainText('0 / 1')
  await click('完成')
  await expect(page.locator('.account-summary')).toContainText(name + '@dn7.cn')
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  expect([password, code, email].some((v) => storage.includes(v))).toBe(false)
  expect(errors).toEqual([])
})
test('only MiniApp assigned names get a skippable prompt, with no credit spent', async ({
  page,
}) => {
  const headers = { Origin: 'http://localhost:5173' }
  const post = async (path: string, data: unknown, status: number) => {
    const result = await page.request.post('/api/v1/auth/' + path, { headers, data })
    expect(result.status()).toBe(status)
    return result.json()
  }
  const aux = randomUUID() + '@example.invalid',
    subject = randomUUID()
  const { challenge_id, email } = await post(
    'signup/start',
    { source: 'mini', platform_code: lab.assertion(subject), auxiliary_email: aux },
    202,
  )
  const { grant } = await post('signup/verify', { challenge_id, code: lab.code(aux) }, 200)
  const password = 'Case-' + randomUUID()
  await post('signup/finish', { challenge_id, grant, password }, 201)
  const { user } = await post('mini/login', { platform_code: lab.assertion(subject) }, 200)
  expect(user.email).toEqual(email)
  await page.goto('/')
  await expect(page.getByRole('dialog')).toContainText('小程序分配')
  await button(page, '跳过，保留默认名').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await button(page, '账户 WX').click()
  await button(page, '管理用户名').click()
  await expect(page.locator('.name-quota')).toContainText('1 / 1')
  await expect(page.getByText('小程序分配', { exact: false })).toHaveCount(0)
})
