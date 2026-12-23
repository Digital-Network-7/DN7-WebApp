// One local account. Read only byte lengths from the PTY and use a
// deterministic SFTP payload. All billing limits come from the lab profile.
import { expect } from '@playwright/test'
import { button, click, roundTrip, useBrowserDownloads } from './file-actions.mjs'
import { endpoint, login, origin, withWorkspace } from './workspace-fixture.mjs'

const membership = origin + '/api/v1/account/membership'
const sessions = origin + '/api/v1/sessions'
const fields = ['uploaded_bytes', 'downloaded_bytes', 'high_speed_bytes', 'reserved_bytes']
const totals = (reading) => reading && fields.map((key) => reading[key])

function track(page) {
  const io = { up: 0, down: 0, channels: 0 }
  page.on('websocket', (socket) => {
    expect(socket.url() === endpoint).toBe(true)
    io.channels++
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') io.up += payload.length
    })
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') io.down += payload.length
    })
  })
  return io
}

async function snapshotFor(page, action) {
  const snapshot = page.waitForResponse((r) => r.url() === membership)
  await click(page, action)
  const response = await snapshot
  expect(response.status()).toBe(200)
  expect(response.request().method()).toBe('GET')
  const { plan, plans, usage } = await response.json()
  expect(plan).toBe('free')
  expect(plans.find((item) => item.plan === plan)).toMatchObject({
    monthly_high_speed_bytes: '4100',
    overage_kbps: 8000,
  })
  return totals(usage)
}

async function openAccount(page, expected) {
  let first = true
  // Publication is asynchronous. Refresh the account through the same
  // browser UI without ever replaying the underlying task.
  await expect
    .poll(
      async () => {
        const action = first ? /^账户 / : '刷新会员资料'
        first = false
        return snapshotFor(page, action)
      },
      { timeout: 12_000 },
    )
    .toEqual(expected)
  if (!expected) {
    await expect(page.locator('.usage-empty')).toBeVisible()
    await expect(page.locator('.usage-data')).toHaveCount(0)
    return
  }
  await expect(page.locator('.usage-total data').first()).toHaveAttribute('value', expected[2])
  await expect(page.locator('.usage-total data').last()).toHaveAttribute('value', '4100')
  await page.locator('.usage-exact summary').click()
  await expect(page.locator('.usage-exact code')).toHaveText(expected.map((v) => v + ' B'))
}

async function settle(page, io, fileSize = 0) {
  const expected = [
    String(io.up + fileSize),
    String(io.down + fileSize),
    fileSize ? '4100' : '4',
    '0',
  ]
  await openAccount(page, expected)
  if (fileSize) await compareHistory(page, expected)
}

async function compareHistory(page, expected) {
  const requests = []
  const watch = (request) => {
    if (request.url().startsWith(origin + '/api/v1/account/usage'))
      requests.push(request.method() + ' ' + new URL(request.url()).search)
  }
  page.on('request', watch)
  await click(page, '历史用量')
  const rows = page.locator('.history-list>li')
  await expect(rows).toHaveCount(6)
  await expect(page.locator('.history-note')).toHaveCount(0)
  if (expected) {
    await click(page, '近 12 个月')
    await expect(rows).toHaveCount(12)
    const current = rows.first()
    await current.locator('summary').click()
    await expect(current.locator('dd')).toHaveText([...expected, '0'].map((n) => n + ' B'))
    await expect(page.locator('.history-missing')).toHaveCount(11)
    await expect(current.locator('data')).toHaveAttribute(
      'value',
      String(BigInt(expected[0]) + BigInt(expected[1])),
    )
  } else {
    await expect(page.locator('.history-missing')).toHaveCount(6)
  }
  await click(page, '历史用量')
  page.off('request', watch)
  expect(requests).toEqual(expected ? ['GET ?limit=6', 'GET ?limit=12'] : ['GET ?limit=6'])
}

async function exercise(page, account) {
  const io = track(page)
  await useBrowserDownloads(page)
  await login(page, account, sessions)
  await openAccount(page, null)
  await compareHistory(page, null)
  await page.keyboard.press('Escape')
  await click(page, '连接')
  const pane = page.locator('.shell-session:visible')
  await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20_000 })
  await pane.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('help')
  await page.keyboard.press('Enter')
  await expect(pane.locator('.xterm-rows')).toContainText('stty size | unicode')
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await expect(pane.getByRole('status')).toContainText('退出码 7')
  expect(io.up).toBe(10)
  expect(io.down).toBeGreaterThan(40)
  await settle(page, io)
  await page.keyboard.press('Escape')
  await click(page, '关闭终端 OpenSSH PTY')
  await click(page, 'SFTP')
  await expect(button(page, '下载 welcome.txt')).toBeVisible()
  const file = Buffer.alloc(8192 + 7, 0x5a)
  await roundTrip(page, 'usage.bin', file)
  await settle(page, io, file.length)
  await expect(page.locator('.usage-ratio meter')).toHaveAttribute('aria-valuetext', '100%')
  await page.setViewportSize({ width: 390, height: 920 })
  await expect(page.locator('.file-overlay:not([open])')).toHaveCount(1)
  await expect(page.locator('.account-dialog:modal')).toBeVisible()
  await page.locator('.usage-exact summary').click()
  await expect(page.locator('.usage-exact code').first()).toBeHidden()
  await page.locator('.usage-exact summary').click()
  await expect(page.locator('.usage-exact code').last()).toHaveText('0 B')
  expect(io.channels).toBe(1)
  process.stdout.write(
    'Verified empty usage, PTY and SFTP payload totals, high-speed ceiling, released reservations and exact monthly history\n',
  )
}
await withWorkspace(exercise, { files: true, metered: true })
