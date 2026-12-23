// Exercise the deployable application against an isolated, real Server,
// Relay, signer and command-restricted OpenSSH PTY. Do not inject tokens,
// replace network handlers or enable the development terminal lab.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { build, preview } from 'vite'
import { certPin, credentials } from './localhost.mjs'
import { withFixture, withBrowser } from './fixture.mjs'

const bin = process.env.DN7_RELAY_BIN_DIR
const server = process.env.DN7_LIVE_SERVER
if (!bin || !server) throw Error('Set DN7_RELAY_BIN_DIR and DN7_LIVE_SERVER')
const script = process.env.DN7_INTEGRATED_FIXTURE ?? '../DN7-Relay/tools/lab/integrated.py'
const origin = 'https://localhost:5173'
const endpoint = 'wss://127.0.0.1:17443/ws/v1/terminal'
const sessions = origin + '/api/v1/sessions'
const scratch = mkdtempSync(join(tmpdir(), 'dn7-web-preview-'))
try {
  const outDir = join(scratch, 'dist')
  const https = credentials(scratch)
  // Supply an independent approval before the authority even exists.
  process.env.VITE_DN7_RELAY_ALLOWLIST = endpoint
  await build({ mode: 'production', logLevel: 'warn', build: { outDir, emptyOutDir: false } })
  await withFixture(
    { script, bin, args: ['--server', server], prefix: 'DN7_TEST_DIR=' },
    async (directory) => {
      const account = JSON.parse(readFileSync(join(directory, 'account.json'), 'utf8'))
      if (account.relay_url !== endpoint) throw Error('Unexpected fixture relay')
      const pins = [certPin(https.cert), certPin(readFileSync(join(directory, 'terminal.der')))]
      const site = await preview({
        mode: 'production',
        build: { outDir },
        preview: { https },
        logLevel: 'warn',
      })
      try {
        await withBrowser(pins, (page) => exercise(page, account))
      } finally {
        await site.close()
      }
    },
  )
} finally {
  rmSync(scratch, { force: true, recursive: true })
}

// Let the real Server finish creating a session but pause response delivery.
// Closing the UI first must still consume the eventual result by revoking it.
// A second browser tab holds the old device revision for the deletion check.
async function pendingGrant(page) {
  const stale = await page.context().newPage()
  stale.setDefaultTimeout(12_000)
  await stale.setViewportSize({ width: 390, height: 844 })
  let attempts = 0
  stale.on('websocket', () => attempts++)
  await stale.goto(origin)
  const connect = stale.getByRole('button', { name: '连接', exact: true })
  await expect(connect).toBeVisible()
  const protocol = await page.context().newCDPSession(stale)
  await protocol.send('Fetch.enable', {
    patterns: [{ urlPattern: sessions, requestStage: 'Response' }],
  })
  const paused = once(protocol, 'Fetch.requestPaused', { signal: AbortSignal.timeout(12_000) })
  await connect.click()
  const [{ requestId, responseStatusCode }] = await paused
  expect(responseStatusCode).toBe(201)
  await stale.getByRole('button', { name: '关闭终端 OpenSSH PTY' }).click()
  await expect(stale.locator('.shell-session')).toHaveCount(0)
  const revoked = stale.waitForResponse(
    (r) => r.url().startsWith(sessions + '/') && r.request().method() === 'DELETE',
  )
  await protocol.send('Fetch.continueRequest', { requestId })
  expect((await revoked).status()).toBe(204)
  await protocol.send('Fetch.disable')
  await protocol.detach()
  expect(attempts).toBe(0)
  process.stdout.write('Verified cancellation of a real delayed grant on a narrow viewport\n')
  return async function verifyDeleted() {
    const denied = stale.waitForResponse((r) => r.url() === sessions)
    await connect.click()
    expect((await denied).status()).toBe(403)
    await expect(stale.locator('.shell-session')).toContainText('未获连接许可')
    expect(attempts).toBe(0)
    await stale.close()
    process.stdout.write('Verified stale approvals cannot open a deleted device\n')
  }
}

async function exercise(page, account) {
  const failures = []
  const handshakes = []
  const requests = []
  const resizes = []
  let attaches = 0,
    closed = 0
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Network.enable')
  devtools.on('Network.webSocketWillSendHandshakeRequest', ({ request }) => {
    const headers = Object.entries(request.headers)
    handshakes.push({
      fromApp: headers.some(([name, value]) => name.toLowerCase() === 'origin' && value === origin),
      hasCredentials: headers.some(([name]) =>
        /^(cookie|authorization|x-csrf-token|idempotency-key)$/i.test(name),
      ),
    })
  })
  page.on('pageerror', (error) => failures.push(error.name))
  page.on('request', (request) => {
    if (request.url() === sessions && request.method() === 'POST') {
      const body = request.postDataJSON()
      requests.push({
        target: body.device_id === account.device_id && body.identity_id === account.identity_id,
        purpose: body.purpose,
        csrf: Boolean(request.headers()['x-csrf-token']),
        operation: Boolean(request.headers()['idempotency-key']),
      })
    }
  })
  page.on('websocket', (socket) => {
    if (socket.url() !== endpoint) failures.push('unexpected socket')
    socket.on('close', () => closed++)
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const wire = JSON.parse(payload)
      if (wire.type === 'session.attach') attaches++
      if (wire.type === 'terminal.resize') resizes.push(wire.payload)
    })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const pane = page.locator('.shell-session:visible')
  const rows = pane.locator('.xterm-rows')
  const run = async (command) => {
    await pane.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
  }
  await page.goto(origin)
  await page.getByLabel('邮箱').fill(account.email)
  try {
    await page.getByLabel('密码', { exact: true }).fill(account.password)
  } catch {
    throw Error('Unable to fill temporary password')
  }
  const capabilities = page.waitForResponse((r) => r.url() === sessions + '/capabilities')
  await click('登录')
  expect((await capabilities).status()).toBe(200)
  await expect(page.getByRole('main')).toContainText('DN7 OpenSSH')
  const checkDeleted = await pendingGrant(page)
  await page.bringToFront()
  const grant = page.waitForResponse((r) => r.url() === sessions)
  await click('连接')
  expect((await grant).status()).toBe(201)
  await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20_000 })
  await expect(rows).toContainText('DN7 test PTY')
  expect(requests).toEqual([{ target: true, purpose: 'terminal', csrf: true, operation: true }])
  expect(handshakes).toEqual([{ fromApp: true, hasCredentials: false }])
  process.stdout.write(
    'Signed in and opened the approved device with an isolated Relay handshake\n',
  )
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => ({ id: v.id, elements: v.nodes.map((n) => n.target) }))).toEqual([])
  await run('help')
  await expect(rows).toContainText('stty size | unicode')
  await run('unicode')
  await expect(rows).toContainText('第七网络')
  await run('wait')
  await expect(rows).toContainText('Interrupt me')
  await page.keyboard.press('Control+c')
  await expect(rows).toContainText('SIGINT')
  const initial = await pane.locator('.dimensions').textContent()
  await page.setViewportSize({ width: 1260, height: 810 })
  await expect(pane.locator('.dimensions')).not.toHaveText(initial)
  const [cols, rowsCount] = (await pane.locator('.dimensions').textContent())
    .split(' × ')
    .map(Number)
  await expect.poll(() => resizes.at(-1)).toEqual({ cols, rows: rowsCount })
  await run('stty size')
  await expect(rows).toContainText(rowsCount + ' ' + cols)
  // The PTY uses whole cells. Any remaining pixels below the last row
  // must show the same surface, even in a viewport between row boundaries.
  const colors = await pane.evaluate((element) => {
    const read = (el) => globalThis.getComputedStyle(el).backgroundColor
    return {
      surface: read(element.ownerDocument.documentElement),
      viewport: read(element.querySelector('.xterm-viewport')),
    }
  })
  expect(colors.viewport).toBe(colors.surface)
  mkdirSync('test-results', { recursive: true })
  await page.screenshot({ path: 'test-results/workspace.png' })
  process.stdout.write('Verified live UTF-8, interrupt and terminal size after window resize\n')

  await page.getByRole('button', { name: /^查看所选条目 / }).click()
  await click('编辑')
  await page.getByLabel('设备名称').fill('OpenSSH PTY updated')
  const refreshed = page.waitForResponse((r) => r.url() === sessions + '/capabilities')
  await click('保存')
  expect(await (await refreshed).json()).toEqual({ items: [] })
  await expect(button('连接')).toHaveCount(0)
  await page.getByRole('group', { name: '终端标签' }).locator('[aria-pressed]').click()
  await expect(pane.getByRole('status')).toHaveText('已撤销授权')
  await expect.poll(() => closed).toBe(1)
  await page.getByRole('button', { name: /^查看所选条目 / }).click()
  await click('删除设备')
  await click('确认删除')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  await checkDeleted()
  await page.getByRole('button', { name: /^账户 / }).click()
  await click('退出登录')
  await expect(button('登录')).toBeVisible()
  await expect(page.locator('.shell-session')).toHaveCount(0)
  expect(
    await page.evaluate(() =>
      [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter(
        (key) => key !== 'dn7.language',
      ),
    ),
  ).toEqual([])
  expect(attaches).toBe(1)
  expect(requests).toHaveLength(1)
  expect(handshakes).toHaveLength(1)
  expect(failures).toEqual([])
  process.stdout.write('Verified automatic revocation after asset change and complete sign-out\n')
}
