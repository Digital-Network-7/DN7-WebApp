// Use a disposable, command-restricted PTY. Compare the synthetic input in
// memory. Never record terminal payloads, tokens or account information.
import { expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { origin, withWorkspace, login } from './workspace-fixture.mjs'

const sessions = origin + '/api/v1/sessions'
await withWorkspace(exercise, { allowFirefox: true })

async function exercise(page, account) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const preview = page.getByRole('dialog')
  const pane = page.locator('.shell-session:visible')
  const rows = pane.locator('.xterm-rows')
  const focus = pane.locator('.xterm-helper-textarea')
  const expected = Buffer.from('unicode')
  const exact = []
  let watching = false
  page.on('websocket', (ws) =>
    ws.on('framesent', ({ payload }) => {
      if (watching && typeof payload !== 'string') exact.push(payload.equals(expected))
    }),
  )
  await login(page, account, sessions)
  await click('快捷指令')
  await click('新建指令')
  await page.getByLabel('指令名称').fill('示例')
  await page.getByLabel('单行内容').fill('unicode')
  await click('保存指令')
  await expect(preview.locator('.snippet-list code')).toHaveText('unicode')
  await expect(preview.getByRole('button', { name: /预览指令/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const grant = page.waitForResponse((r) => r.url() === sessions)
  await click('连接')
  const { session_id } = await (await grant).json()
  await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20_000 })
  await focus.focus()
  await page.keyboard.type('help')
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('stty size | unicode')
  watching = true
  async function review() {
    await click('粘贴快捷指令')
    await click('预览指令 示例')
    await expect(preview.locator('pre')).toHaveText('unicode')
    await expect(preview.locator('.snippet-target')).toContainText('OpenSSH PTY')
    await expect(button('仅粘贴文本')).toBeDisabled()
    await preview.getByRole('checkbox').check()
    await expect(button('仅粘贴文本')).toBeEnabled()
  }
  await review()
  await page.keyboard.press('Escape')
  expect(exact).toEqual([])
  await page.setViewportSize({ width: 360, height: 720 })
  await review()
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
  expect(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await click('仅粘贴文本')
  await expect(preview).toHaveCount(0)
  await expect.poll(() => exact.length).toBe(1)
  expect(exact).toEqual([true])
  await expect(rows).not.toContainText('第七网络')
  await expect(focus).toBeFocused()
  watching = false
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('第七网络')
  process.stdout.write(
    'Verified exact one-frame paste without Return and explicit keyboard execution\n',
  )
  watching = true
  await review()
  const status = await page.evaluate(async (id) => {
    const auth = await fetch('/api/v1/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
    const session = await auth.json()
    const result = await fetch('/api/v1/sessions/' + id, {
      method: 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'strict-origin',
      headers: { 'X-CSRF-Token': session.csrf_token },
    })
    return result.status
  }, session_id)
  expect(status).toBe(204)
  await expect(button('仅粘贴文本')).toBeDisabled()
  await expect(preview.getByRole('alert')).toContainText('失效')
  await page.keyboard.press('Escape')
  await expect(button('粘贴快捷指令')).toHaveCount(0)
  expect(exact).toEqual([true])
  expect(
    await page.evaluate(() =>
      [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(
        (k) => k !== 'dn7.language',
      ),
    ),
  ).toEqual([])
  process.stdout.write('Verified revocation disarms the current review without replay\n')
}
