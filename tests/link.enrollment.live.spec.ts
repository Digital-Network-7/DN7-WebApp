import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { verifiedServer } from './verified-server'
import { accessible, button, fits } from './account-page'

let lab: Awaited<ReturnType<typeof verifiedServer>>
const headers = { Origin: 'http://localhost:5173' }
test.beforeAll(async () => {
  lab = await verifiedServer()
})
test.afterAll(async () => {
  await lab?.close()
})
async function post(target: APIRequestContext, path: string, data: unknown, status = 200) {
  const answer = await target.post('/api/v1/auth/' + path, { headers, data })
  expect(answer.status()).toBe(status)
  return answer.json()
}
async function prepare(page: Page) {
  const name = 'tree' + randomUUID().slice(0, 8)
  const auxiliary_email = randomUUID() + '@example.invalid'
  const password = 'Lab-' + randomUUID()
  const { challenge_id, email } = await post(
    page.request,
    'signup/start',
    { name, auxiliary_email, source: 'web' },
    202,
  )
  const { grant } = await post(page.request, 'signup/verify', {
    challenge_id,
    code: lab.code(auxiliary_email),
  })
  await post(page.request, 'signup/finish', { challenge_id, grant, password }, 201)
  const signed = await post(page.request, 'login', { email, password })
  await page.goto('/')
  const enter = async () => {
    await button(page, '账户 TR').click()
    await button(page, '小程序绑定').click()
  }
  const start = async () => {
    await page.getByLabel('当前密码', { exact: true }).fill(password)
    await button(page, '生成绑定码').click()
    const locator = page.locator('.mini-entry')
    await expect(locator).toBeVisible()
    const code = await locator.innerText()
    expect(code).toMatch(/^[A-Z2-7]{8}$/)
    return code
  }
  await enter()
  return { name, email, password, auxiliary_email, uid: signed.user.id, start, enter }
}
async function approve(request: APIRequestContext, link_code: string, email: string) {
  const subject = randomUUID()
  const assertion = () => lab.assertion(subject)
  const preview = await post(request, 'mini/link/preview', {
    platform_code: assertion(),
    link_code,
  })
  expect(preview.account).toBe(email)
  const { approval_code } = await post(request, 'mini/link/approve', {
    platform_code: assertion(),
    proof: preview.proof,
    account: email,
    confirm: true,
  })
  await post(request, 'mini/login', { platform_code: assertion() }, 404)
  return { approval_code, proof: preview.proof, assertion }
}
async function fill(page: Page, approval: string, factor: string) {
  await page.getByLabel('小程序确认码', { exact: true }).fill(approval.toLowerCase())
  await page.getByLabel('辅助邮箱验证码', { exact: true }).fill(factor)
  await page.getByRole('checkbox', { name: /退出全部/ }).check()
}
test('both clients approve one account and retiring the browser requires a fresh sign-in', async ({
  page,
  request,
}) => {
  const { password, email, auxiliary_email, start, uid, enter } = await prepare(page)
  const submit = button(page, '确认绑定并退出')
  const code = await start()
  const otp = lab.linkCode(auxiliary_email)
  await expect(page.getByLabel('当前密码')).toHaveCount(0)
  await expect(submit).toBeDisabled()
  await accessible(page)
  await page.setViewportSize({ width: 320, height: 680 })
  await fits(page)
  const { assertion, approval_code, proof } = await approve(request, code, email)
  const bad = otp === '000000' ? '000001' : '000000'
  await fill(page, approval_code, bad)
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('未通过')
  await expect(page.getByLabel('辅助邮箱验证码')).toHaveValue('')
  await fill(page, approval_code, otp)
  await submit.click()
  await expect(page.getByRole('status')).toContainText('小程序已绑定')
  const saved = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href, document.body.innerText]),
  )
  expect([password, otp, approval_code, proof, code].some((v) => saved.includes(v))).toBe(false)
  const mobile = await post(request, 'mini/login', { platform_code: assertion() })
  expect(mobile.user.id).toBe(uid)
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await button(page, '登录').click()
  await enter()
  await expect(page.getByRole('dialog')).toContainText('已绑定小程序')
  await expect(page.getByLabel('当前密码')).toHaveCount(0)
})
test('cancelling in the browser invalidates the mobile preview before returning', async ({
  page,
  request,
}) => {
  const { start } = await prepare(page)
  const link_code = await start()
  await button(page, '取消绑定').click()
  await expect(page.locator('.account-summary')).toBeVisible()
  await post(
    request,
    'mini/link/preview',
    { platform_code: lab.assertion(randomUUID()), link_code },
    400,
  )
})
test('a lost final reply is checked without retrying or claiming success', async ({
  page,
  request,
}) => {
  const { start, auxiliary_email, email } = await prepare(page)
  const { approval_code, assertion } = await approve(request, await start(), email)
  let posts = 0
  await page.route('**/api/v1/account/mini/confirm', async (route) => {
    posts++
    expect((await route.fetch()).status()).toBe(204)
    await route.abort()
  })
  await fill(page, approval_code, lab.linkCode(auxiliary_email))
  await button(page, '确认绑定并退出').click()
  await expect(page.getByRole('alert')).toContainText('无法确认绑定结果')
  await expect(page.locator('.mini-entry')).toHaveCount(0)
  expect(posts).toBe(1)
  expect((await post(request, 'mini/login', { platform_code: assertion() })).user.email).toBe(email)
})

test('leaving the page masks the code and clears inputs, a backward clock expires it', async ({
  page,
}) => {
  const { start } = await prepare(page)
  await start()
  await fill(page, 'ABCDEFGH', '000000')
  const visibility = async (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visibility(true)
  await expect(page.locator('.mini-entry')).toHaveCount(0)
  await visibility(false)
  await expect(page.getByLabel('小程序确认码')).toHaveValue('')
  await expect(page.getByLabel('辅助邮箱验证码')).toHaveValue('')
  await expect(button(page, '确认绑定并退出')).toBeDisabled()
  await page.evaluate(() => {
    const now = Date.now()
    Date.now = () => now - 60000
  })
  await expect(page.getByRole('alert')).toContainText('已过期')
  await expect(page.locator('.mini-entry')).toHaveCount(0)
  await expect(button(page, '确认绑定并退出')).toHaveCount(0)
})
