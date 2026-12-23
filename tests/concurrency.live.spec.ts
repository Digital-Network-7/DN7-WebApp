import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('a stale tab cannot replace newer device settings or keep data after logout', async ({
  context,
  page,
}) => {
  const email = 'qa-' + randomUUID() + '@example.invalid'
  await page.goto('/')
  await page.getByRole('button', { name: '创建账户' }).click()
  await page.getByLabel('邮箱').fill(email)
  await page.getByLabel('密码', { exact: true }).fill(randomUUID())
  await page.getByRole('button', { name: '创建账户' }).click()
  await page.getByRole('button', { name: '添加设备' }).last().click()
  await page.getByLabel('设备名称').fill('alpha')
  await page.getByLabel('主机地址').fill('alpha.example.com')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('heading', { name: 'alpha' })).toBeVisible()

  const other = await context.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: '编辑' }).click()
  await other.getByLabel('设备名称').fill('stale')
  await page.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('设备名称').fill('beta')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('heading', { name: 'beta' })).toBeVisible()
  await other.getByRole('button', { name: '保存' }).click()
  await expect(other.getByRole('alert')).toContainText('其他页面更新')
  await expect(other.getByLabel('设备名称')).toHaveValue('stale')
  await other.getByRole('dialog').getByRole('button', { name: '刷新列表' }).click()
  await expect(other.getByRole('heading', { name: 'beta' })).toBeVisible()
  await page.getByRole('button', { name: '账户 QA' }).click()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(other.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(other.getByText('beta', { exact: true })).toHaveCount(0)
})
