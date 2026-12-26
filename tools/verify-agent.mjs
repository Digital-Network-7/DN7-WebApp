// Use the normal WebApp account and pairing UI. Neither a Playwright trace
// nor a screenshot of the pairing challenge is generated here.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { expect } from '@playwright/test'
import { preview } from 'vite'
import { withBrowser } from './fixture.mjs'

const agent = process.env.DN7_AGENT_BIN_DIR
const server = process.env.DN7_LIVE_SERVER
const relay = process.env.DN7_ROUTE_RELAY
const liveNetworks = process.env.DN7_TEST_NETWORKS === '1'
if (liveNetworks && !relay) throw Error('Network notices need the loopback Relay')
const liveMetrics = process.env.DN7_TEST_AGENT_METRICS === '1'
if (liveMetrics && process.platform !== 'linux')
  throw Error('Real Agent metrics require an isolated Linux host')
if (!agent || !server) throw Error('Set DN7_AGENT_BIN_DIR and DN7_LIVE_SERVER')
if (process.env.DN7_WEB_TLS_CERT || process.env.DN7_WEB_TLS_KEY)
  throw Error('Use the local test origin for this suite')

const fixture = spawn(
  'python3',
  ['-B', 'tools/agent-fixture.py', server, agent, ...(relay ? [relay] : [])],
  {
    stdio: ['pipe', 'pipe', 'inherit'],
  },
)
const stopped = once(fixture, 'exit')
const lines = createInterface({ input: fixture.stdout })
const messages = lines[Symbol.asyncIterator]()
const stop = () => {
  if (fixture.exitCode === null && !fixture.killed) fixture.kill('SIGTERM')
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
async function read(event, command) {
  if (command) fixture.stdin.write(command + '\n')
  const timer = setTimeout(stop, 25_000)
  try {
    const { value, done } = await messages.next()
    if (!done) {
      const body = JSON.parse(value)
      if (body.event === event) return body
    }
  } catch {
    /* Never report raw messages, codes or pairing identifiers. */
  } finally {
    clearTimeout(timer)
  }
  throw Error('Agent fixture did not reach ' + event)
}

try {
  await read('ready')
  const site = await preview({ logLevel: 'warn' })
  try {
    await withBrowser([], exercise)
    const [code] = await stopped
    expect(code).toBe(0)
  } finally {
    await site.close()
  }
} finally {
  lines.close()
  stop()
  await stopped
}

async function exercise(page) {
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('websocket', () => errors.push('unrequested socket'))
  await page.goto('http://localhost:5173')
  await click('创建账户')
  await page.getByLabel('邮箱').fill('qa-' + randomUUID() + '@example.invalid')
  try {
    await page.getByLabel('密码', { exact: true }).fill(randomUUID())
  } catch {
    throw Error('Unable to enter test password')
  }
  const initial = page.waitForResponse((r) => r.url().endsWith('/agent/devices'))
  await click('创建账户')
  expect((await initial).status()).toBe(200)
  await expect(page.getByRole('button', { name: '刷新列表' })).toBeEnabled()
  await click('添加设备')
  await page.getByRole('button', { name: /^Agent 设备/ }).click()
  async function accept(operation, previous) {
    const { code, pairing, name } = await read('pending', operation)
    try {
      await page.getByLabel('一次性配对码').fill(code)
      await click('核对设备')
      await expect(dialog.getByRole('checkbox')).toBeVisible()
      const text = await dialog.textContent()
      if (
        !text.includes(name) ||
        !text.includes(pairing) ||
        previous?.some((id) => !text.includes(id))
      )
        throw Error()
      await dialog.getByRole('checkbox').check()
      await click(previous ? '确认更换' : '确认绑定')
      await expect(dialog).toHaveCount(0)
    } catch {
      throw Error('Could not verify and approve the exact pairing')
    }
    await read(previous ? 'second' : 'first')
    await click('刷新列表')
    await expect(main.getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(main.locator('.presence')).toHaveText('在线')
    await expect(main.getByRole('button', { name: '连接' })).toHaveCount(0)
    if (relay) {
      const badge = main.locator('.agent-standby')
      if (previous)
        await expect(async () => {
          await click('刷新列表')
          await expect(badge).toHaveText('待命已确认', { timeout: 800 })
        }).toPass({ timeout: 12_000 })
      else await expect(badge).toHaveText('未待命')
    }
    await click('历史与告警')
    const monitor = main.locator('.monitor-panel')
    await expect(monitor).toContainText('历史记录已关闭')
    const enable = monitor.getByRole('button', { name: '开启历史与告警', exact: true })
    if (previous && liveMetrics) {
      await enable.click()
      const editor = monitor.getByRole('form', { name: '开启历史与告警' })
      const save = editor.getByRole('button', { name: '保存设置' })
      await expect(save).toBeDisabled()
      await editor.getByRole('checkbox').check()
      await save.click()
      await expect(monitor.locator('.monitor-head')).toContainText('历史记录已开启')
      await expect(monitor.getByRole('slider')).toBeVisible({ timeout: 75_000 })
      await click('7 天')
      await expect(monitor.getByRole('slider')).toHaveAttribute('max', '167')
      await click('停止记录')
      await monitor.getByRole('checkbox').check()
      await click('确认停止')
      await expect(monitor.locator('.monitor-head')).toContainText('历史记录已关闭')
      await expect(monitor.getByRole('slider')).toBeVisible()
      process.stdout.write(
        'Verified real Linux sampling, history, owner consent and stop recording\n',
      )
    } else {
      await expect(enable).toBeDisabled()
    }
    await click('历史与告警')
    return main.locator('dd code').allTextContents()
  }
  const first = await accept('pair')
  expect(first).toHaveLength(2)
  process.stdout.write('Verified a real owner confirmation and live Agent registration\n')
  await click('更换安装')
  const second = await accept('replace', first)
  expect(second).toHaveLength(2)
  expect(second[0] === first[0] && second[1] !== first[1]).toBe(true)
  process.stdout.write('Verified device continuity and retirement of the replaced Agent\n')
  if (relay) {
    const other = await page
      .context()
      .browser()
      .newContext({ locale: 'zh-CN', viewport: { width: 360, height: 740 } })
    try {
      const outsider = await other.newPage()
      await outsider.goto('http://localhost:5173')
      await outsider.getByRole('button', { name: '创建账户', exact: true }).click()
      await outsider.getByLabel('邮箱').fill('qa-' + randomUUID() + '@example.invalid')
      try {
        await outsider.getByLabel('密码', { exact: true }).fill(randomUUID())
      } catch {
        throw Error('Unable to enter independent password')
      }
      await outsider.getByRole('button', { name: '创建账户', exact: true }).click()
      await expect(outsider.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
      const list = await other.request.get('http://localhost:5173/api/v1/agent/routes')
      expect(list.status()).toBe(200)
      const body = await list.json()
      expect(Array.isArray(body.items) && body.items.length === 0).toBe(true)
      await expect(outsider.locator('.agent-standby')).toHaveCount(0)
    } finally {
      await other.close()
    }
    await page.bringToFront()
    await page.setViewportSize({ width: 390, height: 812 })
    await expect(main.locator('.agent-standby')).toHaveText('待命已确认')
    await expect(main.getByRole('button', { name: /连接|文件/ })).toHaveCount(0)
    process.stdout.write(
      'Verified online without Relay, confirmed standby on mobile and independent owner isolation\n',
    )
  }
  if (liveNetworks) {
    await click('私有网络')
    await click('新建私网')
    await page.getByLabel('私网名称').fill('Studio')
    await click('确认创建')
    await click('设备申请 Studio')
    await expect(dialog.getByText('暂无设备申请')).toBeVisible()
    await click('选择待命设备')
    await expect(dialog.getByText('Studio NAS 2')).toBeVisible()
    await click('申请')
    await click('取消')
    await click('申请')
    await click('确认申请')
    await expect(dialog.getByText('等待节点回执')).toBeVisible()
    await read('notices', 'notices')
    await expect(async () => {
      await click('刷新申请')
      await expect(dialog.getByText('节点已确认通知')).toBeVisible({ timeout: 1200 })
    }).toPass({ timeout: 15000 })
    await expect(dialog.getByText(/设备仍不能通过私网互通/)).toBeVisible()
    expect(
      await dialog.evaluate((node) =>
        [node, ...node.querySelectorAll('li, fieldset')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    ).toBe(true)
    if (process.env.DN7_TEST_NETWORK_SHOTS) {
      await dialog.screenshot({ path: process.env.DN7_TEST_NETWORK_SHOTS + '/receipt.png' })
    }
    await click('撤回')
    await click('确认撤回')
    await expect(dialog.getByText('暂无设备申请')).toBeVisible()
    await click('返回私网')
    await click('设备申请 Studio')
    await click('选择待命设备')
    await click('申请')
    let writes = 0
    await page.route('**/api/v1/networks/*/requests', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      writes++
      const reply = await route.fetch()
      expect(reply.status()).toBe(200)
      await route.abort()
    })
    await click('确认申请')
    await expect(dialog.getByText(/系统不会自动重试/)).toBeVisible()
    await click('刷新申请')
    await expect(dialog.getByText('Studio NAS 2')).toBeVisible()
    expect(writes).toBe(1)
    await page.unroute('**/api/v1/networks/*/requests')
    await click('关闭')
    await expect(main.locator('.agent-standby')).toHaveText('待命已确认')
    process.stdout.write(
      'Verified pending and acknowledged network notices, withdrawal and recovery after a lost reply.\n',
    )
  }
  if (!process.env.CI && !liveMetrics) {
    mkdirSync('test-results', { recursive: true })
    await page.screenshot({ path: 'test-results/agent.png' })
  }
  await click('撤销绑定')
  await click('确认撤销')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  await expect(main.locator('.agent-standby')).toHaveCount(0)
  await read('done', 'revoked')
  expect(
    await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)]),
  ).toEqual(['dn7.language'])
  expect(errors).toEqual([])
  process.stdout.write('Verified owner revocation and retirement of the second installation\n')
}
