// Starts an isolated loopback OpenSSH fixture with a restricted command set.
// Only the two ephemeral leaf public keys are trusted by this browser process.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'
import { startLab } from './terminal-lab.mjs'

const bin = process.env.DN7_RELAY_BIN_DIR
if (!bin) throw Error('Set DN7_RELAY_BIN_DIR to built Relay lab binaries')
const script = process.env.DN7_OPENSSH_FIXTURE ?? join(bin, 'openssh.py')
const fixture = spawn('python3', [script, '--bin-dir', bin, '--web'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const stopped = once(fixture, 'exit')
let lab, browser
async function close() {
  try {
    await browser?.close()
  } finally {
    try {
      await lab?.close()
    } finally {
      if (fixture.exitCode === null) fixture.kill('SIGTERM')
      await stopped
    }
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close())
async function directory() {
  const lines = createInterface({ input: fixture.stdout })
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(20_000) }),
      stopped.then(() => {
        throw Error('OpenSSH fixture exited before startup')
      }),
    ])
    if (!line.startsWith('DN7_LAB_DIR=')) throw Error('Unexpected lab startup message')
    return line.slice('DN7_LAB_DIR='.length)
  } finally {
    lines.close()
  }
}

async function exercise() {
  lab = await startLab(await directory())
  browser = await chromium.launch({
    channel: process.env.DN7_BROWSER === 'chrome' ? 'chrome' : undefined,
    args: ['--ignore-certificate-errors-spki-list=' + lab.pins.join(',')],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } })
  page.setDefaultTimeout(12_000)
  const errors = []
  let acknowledged = 0
  let resizes = []
  let opens = 0
  let attachments = 0
  page.on('pageerror', (e) => {
    errors.push(e.name)
    process.stderr.write('Browser ' + e.name + '\n')
  })
  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/ws/v1/terminal')) return
    opens++
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const wire = JSON.parse(payload)
      if (wire.type === 'session.attach') attachments++
      if (wire.type === 'terminal.resize') resizes.push(wire.payload)
      if (wire.type === 'terminal.ack')
        acknowledged = Math.max(acknowledged, Number(wire.payload.consumed_bytes))
    })
  })
  await page.goto(lab.origin)
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const pane = page.locator('.shell-session:visible')
  const rows = pane.locator('.xterm-rows')
  const run = async (command) => {
    await pane.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
  }
  const ready = async () => {
    await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20_000 })
    await expect(rows).toContainText('DN7 test PTY')
    await expect(rows).toContainText('43 137')
  }
  await click('新建终端')
  await ready()
  process.stdout.write('SSH ready, PTY 137×43\n')
  await run('help')
  await expect(rows).toContainText('stty size | unicode')
  await click('91 × 27')
  await expect.poll(() => resizes.at(-1)).toEqual({ cols: 91, rows: 27 })
  await run('stty size')
  await expect(rows).toContainText('27 91')
  await run('unicode')
  await expect(rows).toContainText('第七网络')
  await run('wait')
  await expect(rows).toContainText('Interrupt me')
  await page.keyboard.press('Control+c')
  await expect(rows).toContainText('SIGINT')
  await click('137 × 43')
  await expect.poll(() => resizes.at(-1)).toEqual({ cols: 137, rows: 43 })
  await run('stty size')
  await expect(rows).toContainText(/SIGINT.*43 137/s)
  await click('新建终端')
  await ready()
  await run('help')
  await expect(rows).toContainText('stty size | unicode')
  await click('PTY 1')
  await expect(rows).toContainText('SIGINT')
  mkdirSync('test-results', { recursive: true })
  await page.screenshot({ path: 'test-results/terminal.png' })
  process.stdout.write('Verified resize, split UTF-8, Ctrl+C and independent tabs\n')

  await run('output')
  await expect.poll(() => acknowledged, { timeout: 20_000 }).toBeGreaterThanOrEqual(1024 * 1024)
  await expect(rows).toContainText('dn7$')
  await run('exit')
  await expect(pane.getByRole('status')).toContainText('退出码 7')
  await click('PTY 2')
  await click('撤销授权')
  await expect(pane.getByRole('status')).toHaveText('已撤销授权')
  await expect.poll(() => opens).toEqual(2)
  expect(attachments).toBe(2)
  expect(errors).toEqual([])
  expect(await page.evaluate(() => Object.keys(globalThis.sessionStorage))).toEqual([])
  expect(
    await page.evaluate(() =>
      Object.keys(globalThis.localStorage).filter(
        (k) => k.startsWith('dn7.') && k !== 'dn7.language',
      ),
    ),
  ).toEqual([])
  process.stdout.write(
    'Verified 1 MiB output, cumulative ACK, exit 7, revocation and single attach per session\n',
  )
}
try {
  await exercise()
} finally {
  await close()
}
