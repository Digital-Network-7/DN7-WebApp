// Real terminal tabs. Only counters are retained. Never store PTY text,
// authentication frames, credentials or command history.
import { expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { origin, endpoint, login, withWorkspace } from './workspace-fixture.mjs'

const sessions = origin + '/api/v1/sessions'
const path = sessions + '/capabilities'
await withWorkspace(exercise, { files: true })

async function exercise(page, account) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const pane = page.locator('.shell-session:visible')
  const rows = pane.locator('.xterm-rows')
  const streams = [],
    issues = [],
    keys = new Set()
  let creates = 0
  page.on('pageerror', (e) => issues.push(e.name))
  page.on('request', (r) => {
    if (r.url() !== sessions || r.method() !== 'POST') return
    creates++
    const key = r.headers()['idempotency-key']
    if (!key || keys.has(key)) issues.push('reused operation')
    keys.add(key)
  })
  page.on('websocket', (socket) => {
    if (socket.url() !== endpoint) issues.push('unexpected endpoint')
    const stream = { attached: 0, ready: false, out: 0, ack: 0, input: 0 }
    streams.push(stream)
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') {
        if (!stream.ready) issues.push('premature input')
        stream.input += payload.length
        return
      }
      const frame = JSON.parse(payload)
      if (frame.type === 'session.attach') stream.attached++
      if (frame.type === 'terminal.ack') {
        const n = Number(frame.payload.consumed_bytes)
        if (n <= stream.ack || n > stream.out) issues.push('invalid receipt')
        stream.ack = n
      }
    })
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') stream.out += payload.length
      else if (JSON.parse(payload).type === 'session.ready') stream.ready = true
    })
  })
  const ready = async () => {
    await expect(pane.getByRole('status')).toHaveText('SSH 已连接', { timeout: 20_000 })
    await expect(rows).toContainText('DN7 test PTY')
  }
  const run = async (command) => {
    await pane.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
  }
  const narrow = async (width, height) => {
    await page.setViewportSize({ width, height })
    await expect
      .poll(() =>
        page.evaluate(() => {
          const strip = globalThis.document.querySelector('.tab-strip').getBoundingClientRect()
          const selected = globalThis.document
            .querySelector('.terminal-tab.current')
            .getBoundingClientRect()
          const objects = [
            '.stage',
            '.toolbar',
            '.status-bar',
            '.shell-session:not([hidden]) .session-state',
            '.shell-session:not([hidden]) .terminal-keys',
          ]
          return (
            selected.left >= strip.left - 1 &&
            selected.right <= strip.right + 1 &&
            objects.every((selector) => {
              const el = globalThis.document.querySelector(selector)
              return (
                el && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
              )
            })
          )
        }),
      )
      .toBe(true)
  }
  await login(page, account, sessions)
  for (let i = 0; i < 2; i++) {
    if (i > 0) await click('查看所选条目 OpenSSH PTY')
    await click('连接')
    await ready()
    if (i === 0 && process.env.DN7_TEST_IDLE === '1') {
      // Native control frames must survive an entire Relay probe deadline.
      await expect.poll(() => streams[0].out === streams[0].ack).toBe(true)
      const before = { ...streams[0] }
      await new Promise((resolve) => setTimeout(resolve, 60_000))
      await ready()
      expect(creates).toBe(1)
      expect(streams).toEqual([before])
      process.stdout.write('Verified a minute of idle SSH without reconnect or extra payload\n')
    }
    await run('help')
    await expect(rows).toContainText('stty size | unicode')
  }
  await click('OpenSSH PTY')
  await run('output')
  await click('OpenSSH PTY 2')
  await run('unicode')
  await expect(rows).toContainText('第七网络')
  await expect.poll(() => streams[0].ack, { timeout: 30_000 }).toBeGreaterThanOrEqual(1024 * 1024)
  await expect.poll(() => streams[0].ack === streams[0].out).toBe(true)
  expect(streams[1].out).toBeLessThan(1024)
  expect(issues).toEqual([])
  process.stdout.write(
    'Verified 1 MiB background output and independent foreground UTF-8 and ACKs\n',
  )
  for (const width of [1024, 741, 740, 390, 320]) await narrow(width, 700)
  await narrow(320, 360)
  await narrow(390, 780)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.length])).toEqual([])
  await run('wait')
  await expect(rows).toContainText('Interrupt me')
  await click('Ctrl+C')
  await expect(rows).toContainText('SIGINT')
  await click('OpenSSH PTY')
  // The test PTY appends its prompt directly to a 1 MiB unbroken line.
  // It never redraws it on SIGWINCH. Check the tail after reflow in both
  // directions, then verify that the same session remains interactive.
  await expect(rows).toContainText('dn7$')
  await narrow(1024, 700)
  await expect(rows).toContainText('dn7$')
  await narrow(320, 550)
  await expect(rows).toContainText('dn7$')
  await run('help')
  await expect(rows).toContainText('stty size | unicode')
  await narrow(390, 780)
  await run('exit')
  await expect(pane.getByRole('status')).toContainText('退出码 7')
  await expect(button('重新连接')).toBeVisible()
  process.stdout.write(
    'Verified narrow and keyboard-sized screens keep the active tab and touch keys reachable\n',
  )

  // Delay the preflight read without synthesizing a grant or response.
  const release = Promise.withResolvers()
  let pending = false
  const pause = async (route) => {
    pending = true
    await release.promise
    await route.continue().catch(() => {})
  }
  await page.route(path, pause)
  try {
    await click('重新连接')
    await expect.poll(() => pending).toBe(true)
    await expect(button('重新连接')).toBeDisabled()
    await click('OpenSSH PTY 2')
    await expect(rows).toContainText('SIGINT')
  } finally {
    release.resolve()
    await page.unroute(path, pause)
  }
  await click('OpenSSH PTY')
  await expect(pane.getByRole('status')).toContainText('退出码 7')
  expect(creates).toBe(2)
  await click('重新连接')
  await ready()
  await expect(button('OpenSSH PTY 3')).toHaveAttribute('aria-pressed', 'true')
  expect(creates).toBe(3)
  expect(streams.map((s) => s.attached)).toEqual([1, 1, 1])
  expect(streams[2].input).toBe(0)
  await expect(rows).not.toContainText('stty size | unicode')
  await run('help')
  await expect(rows).toContainText('stty size | unicode')
  await click('OpenSSH PTY')
  await expect(pane.getByRole('status')).toContainText('退出码 7')
  await page.setViewportSize({ width: 1366, height: 850 })
  // Change the real asset in another page. A stale workbench must reject
  // a manual retry during preflight, before requesting a replacement ticket.
  const editor = await page.context().newPage()
  editor.setDefaultTimeout(12000)
  try {
    await editor.goto(origin)
    await editor.getByRole('button', { name: '编辑', exact: true }).click()
    await editor.getByLabel('设备名称').fill('Revised test host')
    const changed = editor.waitForResponse((r) => r.url() === path)
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    expect(await (await changed).json()).toEqual({ items: [] })
  } finally {
    await editor.close()
  }
  await page.bringToFront()
  const denied = page.waitForResponse((r) => r.url() === path)
  await click('重新连接')
  expect(await (await denied).json()).toEqual({ items: [] })
  await expect(pane.getByRole('alert')).toContainText('授权已变更')
  // Once the catalog is current the same tab must explain the stale
  // approval without offering the user another futile retry.
  const refreshed = page.waitForResponse((r) => r.url() === path)
  await click('刷新列表')
  expect(await (await refreshed).json()).toEqual({ items: [] })
  await expect(pane.getByRole('alert')).toContainText('主机信任的授权已变更')
  await expect(button('重新连接')).toHaveCount(0)
  await click('OpenSSH PTY 2')
  await expect(pane.getByRole('status')).toHaveText('已撤销授权')
  await expect(button('重新连接')).toHaveCount(0)
  expect(creates).toBe(3)
  expect(issues).toEqual([])
  process.stdout.write(
    'Verified explicit reconnect, cancellation, fresh grants, no replay and stale access denial\n',
  )
}
