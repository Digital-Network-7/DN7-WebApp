// Run the production application with a real Server, separate terminal and
// file roles, a disposable OpenSSH host and online byte accounting. Never
// inject the trusted fingerprint into the page or replace network handlers.
import { expect } from '@playwright/test'
import { button, click, deliver, useBrowserDownloads } from './file-actions.mjs'
import { endpoint, login, origin, withWorkspace } from './workspace-fixture.mjs'

const sessions = origin + '/api/v1/sessions'
const transfers = origin + '/api/v1/transfers'

async function exercise(page, account) {
  const review = origin + '/api/v1/host-keys/' + account.device_id
  const expected = account.expected_host_fingerprint
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(expected)) throw Error('Missing reference fingerprint')
  const events = []
  const errors = []
  let open = 0,
    closed = 0
  page.on('pageerror', () => errors.push('application error'))
  page.on('websocket', (socket) => {
    if (socket.url() !== endpoint) errors.push('unexpected endpoint')
    open++
    socket.on('close', () => closed++)
  })
  page.on('request', (request) => {
    const url = request.url()
    if (request.method() === 'POST') {
      if (url === sessions) events.push('terminal')
      if (url === transfers) events.push(request.postDataJSON().operation)
    }
    if (url === review && request.method() === 'PUT') {
      const body = request.postDataJSON()
      const headers = request.headers()
      if (
        !headers['x-csrf-token'] ||
        headers.authorization ||
        body.target.device_id !== account.device_id ||
        body.target.identity_id !== account.identity_id ||
        body.target.fingerprint !== expected
      )
        errors.push('invalid approval request')
      events.push(body.action)
    }
  })

  async function blocked(state) {
    await expect(page.getByText(state, { exact: true })).toBeVisible()
    await expect(button(page, '连接')).toHaveCount(0)
    await expect(button(page, 'SFTP')).toHaveCount(0)
  }
  async function available() {
    await expect(page.getByText('已信任', { exact: true })).toBeVisible()
    await expect(button(page, '连接')).toBeVisible()
    await expect(button(page, 'SFTP')).toBeVisible()
  }
  async function decide(action, version) {
    const revoke = action === 'revoke'
    const inspect = page.locator('.host-review .key-digest code')
    await expect(inspect).toBeVisible()
    expect((await inspect.textContent()) === expected).toBe(true)
    await click(page, revoke ? '撤回信任' : '核对指纹')
    const dialog = page.getByRole('dialog')
    const choice = dialog.getByRole('checkbox')
    const submit = dialog.getByRole('button', {
      name: revoke ? '撤回信任' : '信任此配置',
      exact: true,
    })
    await expect(choice).not.toBeChecked()
    await expect(submit).toBeDisabled()
    expect((await dialog.locator('.key-digest code').textContent()) === expected).toBe(true)
    await choice.check()
    const response = page.waitForResponse(
      (r) => r.url() === review && r.request().method() === 'PUT',
    )
    await submit.click()
    const result = await response
    expect(result.status()).toBe(200)
    expect(result.request().headers()['if-match']).toBe('"' + version + '"')
    expect(result.headers().etag).toBe('"' + (version + 1) + '"')
    expect(result.headers()['cache-control']).toBe('no-store')
    if (revoke) await blocked('已撤回')
    else await available()
  }

  await useBrowserDownloads(page)
  await login(page, account, sessions)
  await blocked('待核对')
  expect(events).toEqual([])
  await decide('confirm', 1)
  await page.reload()
  await available()
  expect(events).toEqual(['confirm'])
  expect(open).toBe(0)
  await click(page, '连接')
  const pane = page.locator('.shell-session:visible')
  await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20000 })
  await pane.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('unicode')
  await page.keyboard.press('Enter')
  await expect(pane.locator('.xterm-rows')).toContainText('第七网络')
  await click(page, /^查看所选条目 /)
  await decide('revoke', 2)
  await expect.poll(() => closed).toBe(1)
  await expect(page.locator('.shell-session')).toHaveCount(0)
  await page.reload()
  await blocked('已撤回')
  await decide('confirm', 3)
  expect(events).toEqual(['confirm', 'terminal', 'revoke', 'confirm'])
  // Hold a second page at a real reconnect preflight. Identical inventory
  // and a fresh approval in the first page must not revive its old tab.
  const old = await page.context().newPage()
  old.setDefaultTimeout(15000)
  let requests = 0
  old.on('request', (request) => {
    if (request.url() === sessions && request.method() === 'POST') requests++
  })
  const release = Promise.withResolvers()
  try {
    await old.goto(origin)
    await click(old, '连接')
    const previous = old.locator('.shell-session:visible')
    await expect(previous.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20000 })
    await previous.locator('.xterm-helper-textarea').focus()
    await old.keyboard.type('exit')
    await old.keyboard.press('Enter')
    await expect(previous.getByRole('status')).toContainText('退出码 7')
    const lookup = sessions + '/capabilities'
    let held = false
    await old.route(lookup, async (route) => {
      held = true
      await release.promise
      await route.continue().catch(() => {})
    })
    await click(old, '重新连接')
    await expect.poll(() => held).toBe(true)
    await decide('revoke', 4)
    await decide('confirm', 5)
    const response = old.waitForResponse((r) => r.url() === lookup)
    release.resolve()
    expect((await (await response).json()).items).toHaveLength(1)
    await expect(previous.getByRole('alert')).toContainText('授权已变更')
    expect(requests).toBe(1)
  } finally {
    release.resolve()
    await old.close()
  }
  await page.bringToFront()
  await click(page, 'SFTP')
  await expect(button(page, '下载 welcome.txt')).toBeVisible()
  await deliver(page, 'welcome.txt', Buffer.from('DN7\n'))
  expect(events).toEqual([
    'confirm',
    'terminal',
    'revoke',
    'confirm',
    'revoke',
    'confirm',
    'list',
    'download',
  ])
  expect(open).toBe(1)
  expect(errors).toEqual([])
  process.stdout.write(
    'Verified owner review, PTY withdrawal, stale reconnect refusal and fresh SFTP download\n',
  )
}

await withWorkspace(exercise, { files: true, metered: true, hostKeys: true })
