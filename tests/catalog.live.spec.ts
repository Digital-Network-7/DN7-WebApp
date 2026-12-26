import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
test('register, link a device and identity, sign out, sign back in, and remove both', async ({
  page,
}) => {
  const email = 'qa-' + randomUUID() + '@example.invalid'
  const password = 'Q!' + randomUUID()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const fill = (name: string, value: string) => page.getByLabel(name, { exact: true }).fill(value)
  const errors: string[] = []
  const browserWrites: Promise<boolean>[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/v1/')) {
      browserWrites.push(
        request.allHeaders().then((headers) => {
          const expected = new URL(request.url()).origin
          return (
            headers.origin === expected && (!headers.referer || headers.referer === expected + '/')
          )
        }),
      )
    }
  })
  page.on('pageerror', (e) => errors.push(e.name))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await accessible(page)
  await click('创建账户')
  await fill('邮箱', email)
  await fill('密码', password)
  await click('创建账户')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  await click('身份')
  await click('新建身份')
  await fill('身份名称', 'Operations')
  await fill('SSH 用户名', 'operator')
  await accessible(page)
  await click('保存')
  await expect(page.getByRole('heading', { name: 'Operations' })).toBeVisible()
  await click('设备')
  await click('添加设备')
  await fill('设备名称', 'demo-host')
  await fill('主机地址', 'demo.example.com')
  await fill('分组', '研发环境')
  await fill('标签', 'qa,开发,qa')
  await page.getByLabel('SSH 身份').selectOption({ index: 1 })
  await click('保存')
  await expect(page.getByRole('heading', { name: 'demo-host' })).toBeVisible()
  await expect(page.getByText('operator', { exact: true })).toBeVisible()
  await accessible(page)
  await click('编辑')
  await fill('端口', '2202')
  await click('保存')
  await expect(page.getByText('demo.example.com:2202')).toBeVisible()
  await click('Operations')
  await click('删除身份')
  await expect(page.getByRole('dialog')).toContainText('有设备正在使用此身份')
  await click('取消')
  const beforeMembership = Date.now()
  await click('账户 QA')
  await expect(page.locator('.account-summary')).toContainText('Free')
  await expect(page.locator('.account-benefits .account-heading span')).toHaveText('高速 常规')
  await expect(page.locator('.usage-empty')).toContainText('暂无已确认')
  const pricing = page.locator('.plan-table tbody tr:nth-child(-n+2) td')
  await expect(pricing).toHaveCount(6)
  // A request can straddle the end of the promotion on the local test server.
  const expected = [beforeMembership, Date.now()].map((now) =>
    now < Date.parse('2027-07-01T00:00:00+08:00')
      ? ['¥0', '¥0.99', '¥9.90', '¥0', '¥9.90', '¥99']
      : ['¥0', '¥2.99', '¥9.90', '¥0', '¥29.90', '¥99'],
  )
  expect(expected).toContainEqual(await pricing.allTextContents())
  await accessible(page)
  await click('退出登录')
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await fill('邮箱', email)
  await fill('密码', password)
  await click('登录')
  await expect(page.getByText('demo.example.com:2202')).toBeVisible()
  await page.reload()
  await expect(page.getByText('demo.example.com:2202')).toBeVisible()
  await click('删除设备')
  await click('确认删除')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  await click('身份')
  await click('删除身份')
  await click('确认删除')
  await expect(page.getByRole('heading', { name: '创建第一个 SSH 身份' })).toBeVisible()
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['dn7.language'])
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([])
  expect(errors).toEqual([])
  expect(browserWrites.length).toBeGreaterThan(5)
  expect((await Promise.all(browserWrites)).every(Boolean)).toBe(true)
})
