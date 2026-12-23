// Two clean, independent browser profiles share the same disposable
// account. No request interception or test-only application endpoints.
import { randomBytes } from 'node:crypto'
import { expect } from '@playwright/test'
import { button, click, deliver, useBrowserDownloads } from './file-actions.mjs'
import { endpoint, login, origin, withWorkspace } from './workspace-fixture.mjs'

const sessions = origin + '/api/v1/sessions'
const logins = origin + '/api/v1/account/logins'
const password = origin + '/api/v1/account/password'

function observe(page) {
  const audit = { opened: 0, closed: 0, changes: [], errors: [] }
  page.on('websocket', (socket) => {
    if (socket.url() !== endpoint) audit.errors.push('unexpected endpoint')
    audit.opened++
    socket.on('close', () => audit.closed++)
  })
  page.on('pageerror', () => audit.errors.push('application error'))
  page.on('request', (request) => {
    if (request.method() === 'GET') return
    const url = request.url()
    if (!url.startsWith(logins) && url !== password) return
    if (
      !request.headers()['x-csrf-token'] ||
      request.headers().authorization ||
      new URL(url).search
    )
      audit.errors.push('invalid account headers')
    audit.changes.push(request.method())
  })
  return audit
}

async function openTerminal(page) {
  await click(page, '连接')
  await expect(page.locator('.shell-session:visible').getByRole('status')).toHaveText(
    'SSH 已连接',
    { timeout: 20000 },
  )
}
async function send(page, command, expected) {
  const pane = page.locator('.shell-session:visible')
  await pane.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  await expect(pane.locator('.xterm-rows')).toContainText(expected)
}

async function fillSecret(page, label, value) {
  try {
    await page.getByLabel(label, { exact: true }).fill(value)
  } catch {
    throw Error('Temporary account form input was unavailable')
  }
}

async function accepted(page, name, method, matches) {
  const response = page.waitForResponse((r) => r.request().method() === method && matches(r.url()))
  await click(page, name)
  const result = await response
  expect(result.status()).toBe(204)
  expect(result.headers()['cache-control']).toBe('no-store')
}

async function exercise(owner, account, withPeer) {
  const a = observe(owner)
  const changed = { ...account, password: ' 新口令 ' + randomBytes(24).toString('hex') + ' ' }
  await useBrowserDownloads(owner)
  await login(owner, account, sessions)
  await openTerminal(owner)
  await withPeer(async (peer) => {
    const b = observe(peer)
    for (const step of ['one', 'others', 'rotate']) {
      await login(peer, account, sessions)
      await openTerminal(peer)
      await click(owner, /^账户 /)
      const query = owner.waitForResponse(
        (r) => r.url() === logins && r.request().method() === 'GET',
      )
      await click(owner, '账户安全')
      const listed = await query
      expect(listed.status()).toBe(200)
      const page = await listed.json()
      if (page.others.length !== 1 || page.others[0].id === page.current.id)
        throw Error('Expected a separate peer login')
      const id = page.others[0].id
      const single = owner.getByRole('button', { name: /^撤销登录 / })
      await expect(single).toHaveCount(1)
      if (step === 'one') {
        await single.click()
        await accepted(owner, '确认撤销', 'DELETE', (url) => url === logins + '/' + id)
      } else if (step === 'others') {
        await click(owner, '退出其他登录')
        await fillSecret(owner, '当前密码', account.password)
        await accepted(
          owner,
          '确认退出其他登录',
          'POST',
          (url) => url === logins + '/revoke-others',
        )
      } else {
        await click(owner, '修改密码')
        await fillSecret(owner, '当前密码', account.password)
        await fillSecret(owner, '新密码', changed.password)
        await fillSecret(owner, '确认新密码', changed.password)
        await accepted(owner, '更新密码并退出', 'PUT', (url) => url === password)
      }
      await expect.poll(() => b.closed).toBe(b.opened)
      await peer.reload()
      await expect(peer.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
      if (step === 'rotate') {
        await expect(owner.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
        await expect.poll(() => a.closed).toBe(1)
      } else {
        await expect(single).toHaveCount(0)
        await click(owner, '返回账户')
        await click(owner, '返回工作台')
        expect(a.closed).toBe(0)
        if (step === 'one') await send(owner, 'help', 'stty size | unicode')
        else await send(owner, 'unicode', '第七网络')
      }
    }
    expect(b).toEqual({ opened: 3, closed: 3, changes: [], errors: [] })
  })
  expect(a).toEqual({ opened: 1, closed: 1, changes: ['DELETE', 'POST', 'PUT'], errors: [] })
  await login(owner, changed, sessions)
  await click(owner, 'SFTP')
  await expect(button(owner, '下载 welcome.txt')).toBeVisible()
  await deliver(owner, 'welcome.txt', Buffer.from('DN7\n'))
  expect(a.errors).toEqual([])
  process.stdout.write(
    'Verified separate browser retirement, surviving PTY, password change and fresh SFTP access\n',
  )
}

await withWorkspace(exercise, { files: true, metered: true })
