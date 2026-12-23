// Exercise a production build against the standard account, two independently
// authorized Relay roles and a restricted, disposable OpenSSH SFTP root.
import { mkdirSync } from 'node:fs'
import { expect } from '@playwright/test'
import { fileOrigin, login, origin, withWorkspace } from './workspace-fixture.mjs'

const authority = origin + '/api/v1/transfers'
const browser = process.env.DN7_BROWSER === 'firefox' ? 'firefox' : 'chromium'
const button = (page, name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).first()
const click = (page, name) => button(page, name).click()
const log = (message) => process.stdout.write(message + '\n')

function audit(page, account) {
  const transfers = []
  const events = []
  const names = new Set()
  const issues = []
  page.on('pageerror', () => issues.push('application error'))
  page.on('request', (request) => {
    const url = new URL(request.url())
    const method = request.method()
    if (url.href === authority && method === 'POST') {
      const body = request.postDataJSON()
      const headers = request.headers()
      if (
        !headers['x-csrf-token'] ||
        !headers['idempotency-key'] ||
        headers.authorization ||
        body.device_id !== account.device_id ||
        body.identity_id !== account.identity_id
      )
        issues.push('invalid control request')
      if (names.has(headers['idempotency-key'])) issues.push('creation replay')
      names.add(headers['idempotency-key'])
      transfers.push(body.operation)
    }
    if (url.origin !== fileOrigin || method === 'OPTIONS') return
    const path = /^\/transfer\/v1\/(list|upload|download)\/[0-9a-f-]{36}$/.exec(url.pathname)
    if (!path || url.search || url.hash) issues.push('invalid target')
    if (method !== (path?.[1] === 'upload' ? 'PUT' : 'GET')) issues.push('wrong method')
    events.push(
      request.allHeaders().then(
        (headers) => {
          if (
            headers.origin !== origin ||
            !/^Bearer dn7f1_[a-zA-Z0-9_-]{43}$/.test(headers.authorization ?? '') ||
            headers.cookie ||
            headers['x-csrf-token'] ||
            headers['idempotency-key']
          )
            issues.push('header isolation')
          return path?.[1]
        },
        () => {
          issues.push('header inspection')
        },
      ),
    )
  })
  return async () => {
    const observed = await Promise.all(events)
    expect(issues).toEqual([])
    expect(observed).toEqual(transfers)
    expect(new Set(observed)).toEqual(new Set(['list', 'download', 'upload']))
  }
}

async function deliver(page, name, expected) {
  await click(page, '下载 ' + name)
  await expect(page.getByText('等待保存', { exact: true })).toBeVisible({ timeout: 15000 })
  const pending = page.waitForEvent('download')
  await click(page, '保存到本机')
  const local = await pending
  const parts = []
  for await (const part of await local.createReadStream()) parts.push(part)
  if (!Buffer.concat(parts).equals(expected))
    throw Error('Downloaded bytes do not match the test data')
  await click(page, '移除任务 ' + name)
  await click(page, /SFTP OpenSSH PTY/)
}

async function send(page, name, buffer) {
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
  await expect(page.getByLabel('远端文件名')).toHaveValue(name)
  await click(page, '确认上传')
  return page.getByRole('article', { name }).first()
}
async function refresh(page) {
  const response = page.waitForResponse(
    (r) => r.url().startsWith(fileOrigin + '/transfer/v1/list/') && r.request().method() === 'GET',
  )
  await click(page, '刷新目录')
  expect((await response).status()).toBe(200)
}
async function roundTrip(page, name, buffer) {
  const job = await send(page, name, buffer)
  await expect(job.getByRole('status')).toHaveText('已完成', { timeout: 25000 })
  await click(page, /SFTP OpenSSH PTY/)
  await refresh(page)
  await deliver(page, name, buffer)
}

// A second tab deliberately keeps an old directory snapshot. Its upload
// must fail remotely without modifying the file created in the first tab.
async function staleUpload(page) {
  const stale = await page.context().newPage()
  stale.setDefaultTimeout(15000)
  await stale.goto(origin)
  await click(stale, 'SFTP')
  await expect(button(stale, '下载 welcome.txt')).toBeVisible()
  await expect(button(stale, '下载 块.bin')).toHaveCount(0)
  await page.bringToFront()
  return async (bytes) => {
    await stale.bringToFront()
    const rejected = await send(stale, '块.bin', Buffer.from('must not replace'))
    await expect(rejected.getByRole('status')).toHaveText('未完成', { timeout: 15000 })
    await stale.close()
    await page.bringToFront()
    await deliver(page, '块.bin', bytes)
    log('Verified a stale tab cannot replace an existing file')
  }
}

// Interrupt a real transfer after grant delivery but before PUT redemption.
// This barrier controls scheduling only. No responses are synthesized.
async function stopBeforeRedeem(page) {
  const pattern = fileOrigin + '/transfer/v1/upload/**'
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers()
  const pause = async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    entered.resolve()
    await release.promise
    await route.continue().catch(() => {})
  }
  await page.route(pattern, pause)
  try {
    const job = await send(page, 'cancel.bin', Buffer.from('must not be published'))
    await Promise.race([
      entered.promise,
      new Promise((_, reject) =>
        AbortSignal.timeout(10000).addEventListener('abort', () =>
          reject(Error('PUT did not start')),
        ),
      ),
    ])
    const response = page.waitForResponse(
      (r) => r.url().startsWith(authority + '/') && r.request().method() === 'DELETE',
    )
    await job.getByRole('button', { name: '取消任务' }).click()
    const deleted = await response
    expect(deleted.status()).toBe(200)
    expect((await deleted.json()).phase).toBe('cancelled')
    release.resolve()
    await expect(job.getByRole('status')).toHaveText('已取消')
  } finally {
    release.resolve()
    await page.unroute(pattern, pause)
  }
  await click(page, /SFTP OpenSSH PTY/)
  await refresh(page)
  await expect(button(page, '下载 welcome.txt')).toBeVisible()
  await expect(button(page, '下载 cancel.bin')).toHaveCount(0)
  log('Verified Server cancellation before ticket redemption and no remote publication')
}

async function desktop(page, terminal) {
  const input = terminal.locator('.xterm-helper-textarea')
  await input.focus()
  for (const name of ['help', 'unicode', 'stty size']) {
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
    // The fixture deliberately splits the UTF-8 output across writes.
    // Wait for it before the next command's terminal echo.
    if (name === 'help')
      await expect(terminal.locator('.xterm-rows')).toContainText('stty size | unicode')
    if (name === 'unicode') await expect(terminal.locator('.xterm-rows')).toContainText('第七网络')
  }
  await expect(terminal.locator('.xterm-rows')).toContainText(/stty size\d+ \d+dn7\$/)
  if (!process.env.CI)
    await page.screenshot({
      path: 'test-results/files-desktop-' + browser + '.png',
      mask: [
        page.locator('.session-state > code:first-of-type'),
        page.locator('.status-bar .email'),
      ],
      maskColor: '#1e2531',
    })
}

async function exercise(page, account) {
  const verify = audit(page, account)
  // Exercise the actual browser download manager without a headless OS
  // picker. File-system writer behavior is covered separately in both engines.
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'showSaveFilePicker', {
      configurable: true,
      value: undefined,
    })
  })
  await login(page, account, authority)
  await click(page, '连接')
  const terminal = page.locator('.shell-session:visible')
  await expect(terminal.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20000 })
  await click(page, 'SFTP · OpenSSH PTY')
  await expect(button(page, '下载 welcome.txt')).toBeVisible()
  await click(page, /^Notes/)
  await expect(button(page, '下载 欢迎.txt')).toBeVisible()
  if (!process.env.CI) {
    mkdirSync('test-results', { recursive: true })
    await page.locator('.file-panel').screenshot({ path: 'test-results/files-' + browser + '.png' })
  }
  await deliver(page, '欢迎.txt', Buffer.from('第七网络\n'))
  await click(page, '上级目录')
  await deliver(page, 'welcome.txt', Buffer.from('DN7\n'))
  log('Verified independent SSH and SFTP access, UTF-8 folders and byte-exact downloads')
  const verifyNoReplace = await staleUpload(page)
  await roundTrip(page, 'zero.bin', Buffer.alloc(0))
  const bytes = Buffer.alloc(1024 * 1024 + 7)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
  await roundTrip(page, '块.bin', bytes)
  log('Verified zero-length and multi-chunk uploads with full download comparison')
  await expect(terminal.getByRole('status')).toHaveText('SSH 已连接')
  await verifyNoReplace(bytes)
  await desktop(page, terminal)
  await stopBeforeRedeem(page)
  await click(page, '关闭终端 OpenSSH PTY')
  await expect(terminal).toHaveCount(0)
  await refresh(page)
  await expect(button(page, '下载 块.bin')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('dialog', { name: '文件与传输' })).toBeVisible()
  if (!process.env.CI)
    await page
      .locator('.file-panel')
      .screenshot({ path: 'test-results/files-mobile-' + browser + '.png' })
  await page.keyboard.press('Escape')
  await verify()
  await click(page, /^账户 /)
  await click(page, '退出登录')
  await expect(button(page, '登录')).toBeVisible()
  expect(
    await page.evaluate(() =>
      [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(
        (k) => k !== 'dn7.language',
      ),
    ),
  ).toEqual([])
  log('Verified independent tab closure, isolated headers, narrow layout and session cleanup')
}

await withWorkspace(exercise, { files: true })
