import { test, expect, type Page } from '@playwright/test'
import { button } from './account-page'

const address = 'mapletest@dn7.cn'
const password = 'synthetic fixture'
async function start(page: Page, mode: 'verified' | 'local' = 'verified') {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
  )
  await page.route('**/api/v1/auth/registration', (route) => route.fulfill({ json: { mode } }))
  const writes: string[] = []
  await page.route('**/api/v1/auth/login', (route) => {
    writes.push('login')
    return route.abort()
  })
  await page.goto('/')
  await button(page, '创建账户').click()
  if (mode === 'local') {
    await page.getByLabel('邮箱', { exact: true }).fill(address)
    await page.getByLabel('密码', { exact: true }).fill(password)
    return writes
  }
  await page.route('**/api/v1/auth/signup/start', (route) =>
    route.fulfill({
      status: 202,
      json: {
        challenge_id: '7fb6384d-379c-49ba-a545-900c27bfdb1c',
        email: address,
        expires_at: 2000000000,
      },
    }),
  )
  await page.route('**/api/v1/auth/signup/verify', (route) =>
    route.fulfill({ json: { grant: 'A'.repeat(43) } }),
  )
  await page.getByLabel('用户名', { exact: true }).fill('mapletest')
  await button(page, '下一步').click()
  await page.getByLabel('辅助邮箱', { exact: true }).fill('synthetic@example.invalid')
  await button(page, '发送验证码').click()
  await page.getByLabel('六位验证码', { exact: true }).fill('012345')
  await button(page, '验证').click()
  await page.getByLabel('登录密码', { exact: true }).fill(password)
  await page.getByLabel('确认密码', { exact: true }).fill(password)
  return writes
}
for (const scenario of ['dropped', 'wrong address', 'unavailable', 'local']) {
  test('asks the user to check an unconfirmed registration after ' + scenario, async ({ page }) => {
    const local = scenario === 'local'
    const writes = await start(page, local ? 'local' : 'verified')
    await page.route('**/api/v1/auth/' + (local ? 'register' : 'signup/finish'), (route) => {
      writes.push('create')
      if (scenario === 'wrong address')
        return route.fulfill({ status: 201, json: { email: 'other@dn7.cn' } })
      if (scenario === 'unavailable')
        return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
      return route.abort()
    })
    await button(page, '创建账户').click()
    await expect(page.getByRole('alert')).toContainText('注册结果尚未确认')
    await expect(page.getByText(/账户已创建/)).toHaveCount(0)
    await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue(address)
    await expect(page.getByLabel('密码', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('确认密码', { exact: true })).toHaveCount(0)
    await button(page, 'English').click()
    await expect(page.getByRole('alert')).toContainText('Registration is unconfirmed')
    await expect(button(page, 'Sign in')).toBeEnabled()
    expect(writes).toEqual(['create'])
  })
}
test('keeps explicit expiry distinct from a lost registration result', async ({ page }) => {
  await start(page)
  await page.route('**/api/v1/auth/signup/finish', (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'verification_invalid' } } }),
  )
  await button(page, '创建账户').click()
  await expect(page.getByRole('alert')).toContainText('已过期')
  await expect(button(page, '发送验证码')).toBeEnabled()
  await expect(page.getByLabel('辅助邮箱', { exact: true })).toHaveValue(
    'synthetic@example.invalid',
  )
})
test('confirms registration only on a matching creation response', async ({ page }) => {
  const writes = await start(page)
  await page.route('**/api/v1/auth/signup/finish', (route) => {
    writes.push('create')
    return route.fulfill({ status: 201, json: { email: address } })
  })
  await button(page, '创建账户').click()
  await expect(page.getByRole('status')).toContainText('账户已创建')
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue(address)
  expect(writes).toEqual(['create'])
})
