import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
  expect(
    await page
      .getByRole('dialog')
      .evaluate((node) =>
        [node, ...node.querySelectorAll('.snippet-body')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
  ).toBe(true)
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('a real personal library preserves text, detects a stale tab and isolates users', async ({
  page,
  context,
  browser,
}) => {
  const register = async (p: Page) => {
    await p.goto('/')
    await button(p, '创建账户').click()
    await p.getByLabel('邮箱').fill('qa-' + randomUUID() + '@example.invalid')
    await p.getByLabel('密码', { exact: true }).fill(randomUUID())
    await button(p, '创建账户').click()
    await button(p, '快捷指令').click()
    await expect(button(p, '新建指令')).toBeEnabled()
  }
  await register(page)
  await expect(page.getByRole('dialog')).toContainText('还没有快捷指令')
  await button(page, '新建指令').click()
  await expect(page.getByRole('dialog')).toContainText('请勿保存密码')
  const command = page.getByLabel('单行内容')
  await page.getByLabel('指令名称').fill('  示例  ')
  await command.fill('First\nSecond')
  await expect(button(page, '保存指令')).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('隐藏字符')
  await command.fill('A\u202eB')
  await expect(button(page, '保存指令')).toBeDisabled()
  await command.fill('  第七网络  ')
  await accessible(page)
  await button(page, '保存指令').click()
  await expect(page.locator('.snippet-list code')).toHaveText('第七网络')
  await expect(page.locator('.snippet-list code')).toHaveJSProperty('textContent', '  第七网络  ')
  await expect(page.getByRole('button', { name: /预览指令/ })).toHaveCount(0)
  await accessible(page)
  await page.getByLabel('搜索指令名称').fill('other')
  await expect(page.locator('.snippet-list li')).toHaveCount(0)
  await page.getByLabel('搜索指令名称').clear()
  const stale = await context.newPage()
  await stale.goto('/')
  await button(stale, '快捷指令').click()
  await button(stale, '编辑指令 示例').click()
  await stale.getByLabel('单行内容').fill('stale')
  await page.setViewportSize({ width: 320, height: 600 })
  await accessible(page)
  await button(page, '编辑指令 示例').click()
  await page.getByLabel('单行内容').fill('newer')
  await accessible(page)
  await button(page, '保存指令').click()
  await expect(page.locator('.snippet-list code')).toHaveText('newer')
  await button(stale, '保存指令').click()
  await expect(stale.getByRole('alert')).toContainText('其他页面更新')
  await expect(stale.getByLabel('单行内容')).toHaveValue('stale')
  await expect(button(stale, '保存指令')).toBeDisabled()
  await button(stale, '取消').click()
  await expect(stale.locator('.snippet-list code')).toHaveText('newer')
  const second = await browser.newContext({ baseURL: 'http://localhost:5173' })
  try {
    const other = await second.newPage()
    await register(other)
    await expect(other.locator('.snippet-list li')).toHaveCount(0)
  } finally {
    await second.close()
  }
  await button(page, '删除指令 示例').click()
  await expect(page.locator('pre')).toHaveText('newer')
  await accessible(page)
  await button(page, '确认删除').click()
  await expect(page.locator('.snippet-list li')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toContainText('还没有快捷指令')
  await page.keyboard.press('Escape')
  await expect(button(page, '快捷指令')).toBeFocused()
  expect(
    await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]),
  ).toEqual(['dn7.language'])
  await button(page, '账户 QA').click()
  await button(page, '退出登录').click()
  await expect(stale.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(stale.getByText('newer')).toHaveCount(0)
})
