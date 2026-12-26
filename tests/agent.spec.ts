import { test, expect, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import fixtures from './agent-v1.json' with { type: 'json' }
import { type AgentDevice, type Binding, type Request, referenceOf } from '../src/agent/wire'
import { randomUUID } from 'node:crypto'
import { snapshot, rule } from './monitor-fixture'
import { periodSchema, ruleSchema, type Report } from '../src/agent/monitor/model'

const data = {
  user: { id: randomUUID(), email: 'agent@example.invalid', plan: 'free' },
  csrf_token: 'agent-test',
}
const metrics = JSON.parse(
  fixtures.cases.find((c) => c.name === 'control-request.metrics.json')!.raw,
).payload.metrics
const old: AgentDevice = {
  device_id: randomUUID(),
  agent_id: randomUUID(),
  device_name: 'Studio NAS',
  online: true,
  metrics,
}
const next: Binding = { device_id: old.device_id, agent_id: randomUUID() }
const pending = {
  pairing_id: randomUUID(),
  preview_id: randomUUID(),
  device_name: 'Studio <Desk>',
  expires_at: '2099-01-01T00:00:00.000Z',
}

async function fixture(page: Page, initial: AgentDevice[] = [], enabled = true) {
  const mock = {
    routes: [] as Array<Binding & { ready: boolean }>,
    items: initial,
    stale: false,
    posts: [] as Request[],
    enabled,
  }
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: data }))
  for (const resource of ['identities', 'devices']) {
    await page.route('**/api/v1/' + resource, (route) =>
      route.fulfill({ json: { items: [], next_cursor: null } }),
    )
  }
  await page.route('**/api/v1/agent/devices', (route) =>
    mock.stale
      ? route.abort()
      : route.fulfill({ json: { enabled: mock.enabled, items: mock.items } }),
  )
  await page.route('**/api/v1/agent/routes', (route) =>
    route.fulfill({ json: { items: mock.routes } }),
  )
  await page.route('**/api/v1/agent/**', async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    expect(route.request().headers()['x-csrf-token']).toBe(data.csrf_token)
    const message = route.request().postDataJSON() as Request
    mock.posts.push(message)
    if (message.type === 'pairing.preview') {
      return reply(route, 'pairing.previewed', { ...pending, replace: message.payload.replace })
    }
    if (message.type === 'pairing.confirm') {
      mock.items = [{ ...next, device_name: pending.device_name, online: true, metrics }]
      return reply(route, 'pairing.confirmed', { pairing_id: pending.pairing_id, binding: next })
    }
    mock.items = []
    return reply(route, 'agent.revoke_confirmed', message.payload)
  })
  const loaded = page.waitForResponse((r) => r.url().endsWith('/agent/devices'))
  await page.goto('/')
  await loaded
  await expect(page.getByRole('button', { name: /刷新列表|Refresh list/ }).first()).toBeEnabled()
  return mock
}
function reply(route: Route, type: string, payload: unknown, status = 200) {
  return route.fulfill({
    status,
    json: { v: 1, type, request_id: route.request().postDataJSON().request_id, payload },
  })
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first()
const click = (page: Page, name: string) => button(page, name).click()
async function open(page: Page) {
  await click(page, '添加设备')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Agent 设备/ })
    .click()
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => ({ id: v.id, target: v.nodes.map((n) => n.target) }))).toEqual([])
}
async function review(page: Page) {
  await page.getByLabel('一次性配对码').fill('01234567')
  await click(page, '核对设备')
}
test('pairs only after reviewing the full identifier, then reads exact telemetry and revokes', async ({
  page,
}) => {
  const api = await fixture(page)
  await open(page)
  await page.getByLabel('一次性配对码').fill('01234')
  await expect(button(page, '核对设备')).toBeDisabled()
  await accessible(page)
  await review(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(pending.device_name)
  await expect(dialog).toContainText(pending.pairing_id)
  await expect(dialog).not.toContainText(pending.preview_id)
  await expect(button(page, '确认绑定')).toBeDisabled()
  expect(api.posts).toHaveLength(1)
  await accessible(page)
  await page.getByRole('checkbox').check()
  await click(page, '确认绑定')
  await expect(page.getByRole('heading', { name: pending.device_name })).toBeVisible()
  expect(api.posts.map((p) => p.payload)).toEqual([
    { code: '01234567' },
    { pairing_id: pending.pairing_id, preview_id: pending.preview_id, confirm: true },
  ])
  const panel = page.getByRole('main')
  await expect(panel).toContainText('6.25%')
  await expect(panel).toContainText('704 bit/s')
  await expect(button(page, '连接')).toHaveCount(0)
  await accessible(page)
  await click(page, '撤销绑定')
  await expect(dialog).toContainText(next.device_id)
  await expect(dialog).toContainText(next.agent_id)
  await click(page, '确认撤销')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  expect(api.posts[2]?.payload).toEqual(next)
  expect(
    await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)]),
  ).toEqual(['dn7.language'])
})

test('mobile replacement shows the exact old installation, rejects substituted references and accepts a verified replacement', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const api = await fixture(page, [old])
  await click(page, '更换安装')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(old.agent_id)
  await expect(dialog).toContainText(old.device_id)
  await page.route(
    '**/agent/pairing/preview',
    (route) => reply(route, 'pairing.previewed', { ...pending, replace: next }),
    { times: 1 },
  )
  await review(page)
  await expect(dialog.getByRole('alert')).toContainText('无法校验')
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await review(page)
  await expect(dialog).toContainText(pending.pairing_id)
  await expect(dialog).toContainText(old.agent_id)
  await expect(dialog).toContainText(old.device_id)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.getByRole('checkbox').check()
  await click(page, '确认更换')
  await expect(page.getByRole('main')).toContainText(next.agent_id)
  expect(api.posts[0]?.payload).toEqual({ code: '01234567', replace: referenceOf(old) })
})

test('stale data never implies online status and disabled enrollment retains revocation', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  const main = page.getByRole('main')
  await expect(main).toContainText('6.25%')
  api.stale = true
  await click(page, '刷新列表')
  await expect(main).toContainText('状态未知')
  await expect(main).not.toContainText('6.25%')
  await expect(button(page, '撤销绑定')).toBeDisabled()
  api.stale = false
  api.enabled = false
  api.items = [{ ...old, online: false, metrics: undefined }]
  await click(page, '刷新列表')
  await expect(main).toContainText('设备离线')
  await expect(button(page, '更换安装')).toHaveCount(0)
  await click(page, '撤销绑定')
  await click(page, '确认撤销')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
})

test('expired previews never confirm and a lost confirmation is not repeated', async ({ page }) => {
  await fixture(page)
  await open(page)
  await page.route(
    '**/agent/pairing/preview',
    (route) =>
      reply(route, 'pairing.previewed', { ...pending, expires_at: '2020-01-01T00:00:00.000Z' }),
    { times: 1 },
  )
  await review(page)
  await expect(page.getByRole('dialog')).toContainText('预览已过期')
  await expect(page.getByRole('checkbox')).toBeDisabled()
  await click(page, '重新输入')
  await review(page)
  let attempts = 0
  await page.route('**/agent/pairing/confirm', (route) => {
    attempts++
    return route.abort()
  })
  await page.getByRole('checkbox').check()
  await click(page, '确认绑定')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('操作结果尚未确认')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await dialog.getByRole('button', { name: '刷新列表' }).click()
  expect(attempts).toBe(1)
})

test('busy cooldown survives dialog dismissal with no automatic resubmit', async ({ page }) => {
  const api = await fixture(page, [old])
  await open(page)
  let attempts = 0
  await page.route('**/agent/pairing/preview', (route) => {
    attempts++
    return reply(route, 'owner.error', { code: 'busy', retry_after_ms: 60_000 }, 429)
  })
  await review(page)
  await expect(page.getByRole('alert')).toContainText('请求过于频繁')
  await click(page, '取消')
  await open(page)
  await page.getByLabel('一次性配对码').fill('01234567')
  await expect(page.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
  await click(page, '取消')
  await click(page, '更换安装')
  await expect(page.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
  await click(page, '取消')
  await click(page, '撤销绑定')
  await expect(button(page, '确认撤销')).toBeEnabled()
  await click(page, '确认撤销')
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  expect(api.posts.map((post) => post.type)).toEqual(['agent.revoke'])
  expect(attempts).toBe(1)
})
test('a revocation cooldown survives reopening without blocking a pairing preview', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  await page.route('**/agent/revoke', (route) =>
    reply(route, 'owner.error', { code: 'busy', retry_after_ms: 60_000 }, 429),
  )
  await click(page, '撤销绑定')
  await click(page, '确认撤销')
  await expect(page.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
  await click(page, '取消')
  await click(page, '撤销绑定')
  await expect(page.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
  await click(page, '取消')
  await open(page)
  await page.getByLabel('一次性配对码').fill('01234567')
  await expect(button(page, '核对设备')).toBeEnabled()
  await click(page, '核对设备')
  await expect(page.getByRole('dialog')).toContainText(pending.pairing_id)
  expect(api.posts.map((post) => post.type)).toEqual(['pairing.preview'])
})
test('standby requires an exact online match and grants neither a terminal nor files', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  const badge = page.locator('.agent-standby')
  await expect(badge).toHaveText('待命状态不可用')
  api.routes = [{ ...referenceOf(old), ready: false }]
  await click(page, '刷新列表')
  await expect(badge).toHaveText('未待命')
  api.routes = [{ ...referenceOf(old), ready: true }]
  await click(page, '刷新列表')
  await expect(badge).toHaveText('待命已确认')
  await page.setViewportSize({ width: 320, height: 650 })
  const main = page.getByRole('main')
  await expect(badge).toBeVisible()
  await expect(main.getByRole('button', { name: /连接|文件/ })).toHaveCount(0)
  expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await accessible(page)
  await page.setViewportSize({ width: 1280, height: 830 })
  api.routes = [{ ...next, ready: true }]
  await click(page, '刷新列表')
  await expect(badge).toHaveText('待命状态不可用')
  await expect(button(page, '撤销绑定')).toBeEnabled()
  api.routes = [{ ...referenceOf(old), ready: true }]
  await click(page, '刷新列表')
  await expect(badge).toHaveText('待命已确认')
  await page.route('**/agent/routes', (r) => r.abort(), { times: 1 })
  await click(page, '刷新列表')
  await expect(badge).toHaveText('待命状态不可用')
  await expect(main.locator('.presence')).toHaveText('在线')
  await expect(button(page, '撤销绑定')).toBeEnabled()
  await click(page, '刷新列表')
  await expect(badge).toHaveText('待命已确认')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(badge).toHaveText('待命状态不可用')
  await expect(main.locator('.presence')).toHaveText('状态未知')
  api.items = [{ ...old, online: false, metrics: undefined }]
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(main.locator('.presence')).toHaveText('离线')
  await expect(badge).toHaveText('待命状态不可用')
})
test('an account change during a standby read removes all previous bindings', async ({ page }) => {
  const api = await fixture(page, [old])
  api.routes = [{ ...referenceOf(old), ready: true }]
  await click(page, '刷新列表')
  await expect(page.locator('.agent-standby')).toHaveText('待命已确认')
  await page.route('**/agent/routes', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
  )
  await click(page, '刷新列表')
  await expect(page.getByRole('heading', { name: '登录 DN7' })).toBeVisible()
  await expect(page.locator('.agent-standby')).toHaveCount(0)
  await expect(page.getByText('Studio NAS')).toHaveCount(0)
})

async function monitor(page: Page, current: Report) {
  const traffic = { reads: 0, writes: 0, conflict: false }
  await page.route('**/agent/monitoring/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    expect(url.pathname).toBe('/api/v1/agent/monitoring/' + old.agent_id)
    if (request.method() === 'GET') {
      traffic.reads++
      const period = periodSchema.parse(url.searchParams.get('period'))
      const report = snapshot(old, period, current.revision > 1)
      return route.fulfill({ json: { ...current, history: report.history } })
    }
    expect(request.method()).toBe('PUT')
    expect(url.search).toBe('')
    traffic.writes++
    expect(request.headers()['if-match']).toBe('"' + current.revision + '"')
    expect(request.headers()['x-csrf-token']).toBe(data.csrf_token)
    const { confirm, ...value } = request.postDataJSON()
    expect(confirm).toBe(true)
    const rule = ruleSchema.parse(value)
    if (traffic.conflict)
      return route.fulfill({ status: 412, json: { error: { code: 'version_conflict' } } })
    current.policy = rule
    current.revision++
    return route.fulfill({ json: current })
  })
  return traffic
}

test('recording needs local opt-in and explicit consent for every policy write', async ({
  page,
}) => {
  await fixture(page, [old])
  const current = snapshot(old, 'hour', false)
  current.capable = false
  const traffic = await monitor(page, current)
  expect(traffic.reads).toBe(0)
  await click(page, '历史与告警')
  await expect(button(page, '开启历史与告警')).toBeDisabled()
  current.capable = true
  await click(page, '刷新监控')
  await click(page, '开启历史与告警')
  const submit = button(page, '保存设置')
  await expect(submit).toBeDisabled()
  const editor = page.getByRole('form', { name: '开启历史与告警' })
  await editor.getByRole('checkbox').check()
  await editor.getByLabel('CPU (%)').fill('101')
  await expect(submit).toBeDisabled()
  await editor.getByLabel('CPU (%)').fill('74')
  await submit.click()
  await expect(page.locator('.monitor-head')).toContainText('历史记录已开启')
  expect(current.policy).toEqual({ ...rule, cpu_percent: 74 })
  await click(page, '调整阈值')
  await page.locator('.monitor-editor').getByRole('checkbox').check()
  await expect(submit).toBeDisabled()
  await page.getByLabel('内存 (%)').fill('76')
  await submit.click()
  await expect(page.locator('.monitor-panel')).toContainText('内存 76%')
  await click(page, '停止记录')
  await click(page, '取消')
  expect(traffic.writes).toBe(2)
  await click(page, '停止记录')
  await page.locator('.monitor-editor').getByRole('checkbox').check()
  await click(page, '确认停止')
  await expect(page.locator('.monitor-head')).toContainText('历史记录已关闭')
  expect(traffic.writes).toBe(3)
  expect(current.policy.enabled).toBe(false)
})

test('keeps the CPU trigger value separate from absent or zero live readings', async ({ page }) => {
  const noCpu = { ...metrics }
  delete noCpu.cpu_busy_bp
  const api = await fixture(page, [{ ...old, metrics: noCpu }])
  const current = snapshot(old)
  current.alerts.active[0]!.kind = 'cpu'
  const traffic = await monitor(page, current)
  await click(page, '历史与告警')
  const alerts = page.locator('.monitor-alerts')
  await expect(alerts).toContainText('触发时 93%')
  await expect(alerts).toContainText('等待新的 CPU 采样')
  await expect(alerts.locator('.active')).toContainText('CPU 使用率过高')
  api.items = [{ ...old, metrics: { ...metrics, cpu_busy_bp: 0 } }]
  await click(page, '刷新列表')
  await expect(alerts).toContainText('设备最近上报的 CPU 使用率 0%')
  await expect(alerts).not.toContainText('等待新的 CPU 采样')
  await expect(alerts).toContainText('触发时 93%')
  await click(page, 'English')
  await expect(alerts).toContainText('At trigger 93%')
  await expect(alerts).toContainText('Latest reported CPU use 0%')
  api.items = [{ ...old, metrics: noCpu }]
  await click(page, 'Refresh list')
  await expect(alerts).toContainText('Waiting for new CPU samples')
  await expect(alerts.locator('.active')).toContainText('High CPU use')
  expect(traffic.writes).toBe(0)
})
test('gaps, closed alerts, host traffic and the accessible interval view work at phone width', async ({
  page,
}) => {
  await fixture(page, [old])
  const current = snapshot(old)
  const traffic = await monitor(page, current)
  await click(page, '历史与告警')
  const panel = page.locator('.monitor-panel')
  await expect(panel).toContainText('根磁盘使用率过高')
  await expect(panel).toContainText('117.7 MiB')
  await expect(panel).toContainText('0 B')
  await expect(panel).toContainText('20 分钟')
  await expect(panel.getByRole('img', { name: /CPU/ })).toBeVisible()
  await expect(panel.locator('polyline')).toHaveCount(4)
  await panel.locator('.monitor-alerts summary').click()
  await expect(panel.getByText('已恢复')).toBeVisible()
  await panel.getByRole('slider').press('Home')
  await panel.getByRole('slider').press('ArrowRight')
  await panel.getByRole('slider').press('ArrowRight')
  await expect(panel.getByRole('slider')).toHaveAttribute('aria-valuetext', /暂无数据/)
  await click(page, '7 天')
  await expect(panel.getByRole('slider')).toHaveAttribute('max', '167')
  await click(page, '接收速率')
  await expect(panel.getByRole('img', { name: /接收速率/ })).toBeVisible()
  await panel.locator('.trend-observations summary').click()
  await expect(panel.locator('tbody tr')).toHaveCount(168)
  await page.setViewportSize({ width: 320, height: 760 })
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await accessible(page)
  await page.setViewportSize({ width: 1320, height: 900 })
  await click(page, '24 小时')
  await expect(panel.getByRole('slider')).toHaveAttribute('max', '95')
  expect(traffic.writes).toBe(0)
  await accessible(page)
})

test('a stale update or a foreign installation invalidates the whole report without an automatic retry', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  const current = snapshot(old)
  const traffic = await monitor(page, current)
  traffic.conflict = true
  await click(page, '历史与告警')
  await click(page, '调整阈值')
  await page.getByLabel('内存 (%)').fill('80')
  await page.locator('.monitor-editor').getByRole('checkbox').check()
  await click(page, '保存设置')
  await expect(page.getByText(/设备状态或设置已变化/)).toBeVisible()
  await expect(page.locator('.monitor-panel')).toHaveCount(0)
  current.agent_id = next.agent_id
  await click(page, '重新读取')
  await expect(page.getByText(/无法核对监控数据/)).toBeVisible()
  current.agent_id = old.agent_id
  await click(page, '重新读取')
  await expect(page.locator('.monitor-panel')).toBeVisible()
  api.items = [{ ...old, ...next }]
  await click(page, '刷新列表')
  await expect(page.locator('.monitor-panel')).toHaveCount(0)
  await expect(button(page, '历史与告警')).toHaveAttribute('aria-expanded', 'false')
  expect(traffic.writes).toBe(1)
})

test('English offline history labels do not imply successful recovery', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dn7.language', 'en'))
  await fixture(page, [{ ...old, online: false, metrics: undefined }])
  const current = snapshot(old)
  current.capable = false
  current.online = false
  current.alerts.active.push({
    ...current.alerts.recent[0]!,
    kind: 'offline',
    id: '1',
    outcome: null,
    ended_at: null,
  })
  current.alerts.recent = []
  await monitor(page, current)
  await click(page, 'History and alerts')
  const panel = page.locator('.monitor-panel')
  await expect(panel).toContainText('Heartbeat missing')
  await expect(panel).toContainText('Readings are interrupted')
  await expect(panel).not.toContainText('Recovered')
  await click(page, 'Stop recording')
  await expect(button(page, 'Confirm stop')).toBeDisabled()
})

async function pagedDirectory(page: Page) {
  const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const first = Array.from({ length: 128 }, (_, index) => ({
    device_id: id(index + 1),
    agent_id: id(index + 200),
    device_name: 'Offline rack ' + (index + 1),
    online: false,
  }))
  const last = { ...old, device_id: id(129) }
  const api = await fixture(page, [last])
  const paths: string[] = []
  await page.route(/\/api\/v1\/agent\/(devices|routes)(\?.*)?$/, (route) => {
    const endpoint = new URL(route.request().url())
    const path = endpoint.pathname.split('/').at(-1)! + endpoint.search
    paths.push(path)
    if (path === 'devices') {
      if (api.stale) return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
      return route.fulfill({
        json: { enabled: true, items: first, next_cursor: api.items.length ? id(128) : undefined },
      })
    }
    if (path === 'devices?after=' + id(128))
      return route.fulfill({ json: { enabled: true, items: api.items } })
    if (path === 'routes?after=' + id(128))
      return route.fulfill({ json: { items: [{ ...referenceOf(last), ready: true }] } })
    return route.abort()
  })
  await click(page, '刷新列表')
  await expect(button(page, '下一批')).toBeEnabled()
  expect(paths).toEqual(['devices'])
  await expect(page.getByText('Offline rack 128', { exact: true })).toHaveCount(1)
  await click(page, '下一批')
  await expect(page.getByRole('main').getByText('待命已确认')).toBeVisible()
  expect(paths.slice(-2)).toEqual(['devices?after=' + id(128), 'routes?after=' + id(128)])
  await expect(page.getByText('Offline rack 128', { exact: true })).toHaveCount(0)
  await expect(button(page, '下一批')).toBeDisabled()
  return { api, paths, first, id }
}

test('directory paging keeps standby on the same page and installation without loading every page', async ({
  page,
}) => {
  const { paths, id } = await pagedDirectory(page)
  await click(page, '刷新列表')
  await expect(button(page, '返回首批')).toBeEnabled()
  expect(paths.slice(-2)).toEqual(['devices?after=' + id(128), 'routes?after=' + id(128)])
  await accessible(page)
  await click(page, '返回首批')
  await expect(button(page, '下一批')).toBeEnabled()
  expect(paths.at(-1)).toBe('devices')
  await expect(page.getByRole('main').getByText('待命已确认')).toHaveCount(0)
})

for (const action of ['revoke', 'removed elsewhere', 'all removed', 'first page unavailable']) {
  test('empty Agent continuation recovers once after ' + action, async ({ page }) => {
    const { api, paths, first, id } = await pagedDirectory(page)
    paths.length = 0
    if (action === 'revoke') {
      await click(page, '撤销绑定')
      await click(page, '确认撤销')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    } else {
      api.items = []
      if (action === 'all removed') first.length = 0
      api.stale = action === 'first page unavailable'
      await click(page, '刷新列表')
    }
    await expect(button(page, '刷新列表')).toBeEnabled()
    const after = 'devices?after=' + id(128)
    expect(paths).toEqual([after, 'devices'])
    expect(api.posts.map((post) => post.type)).toEqual(action === 'revoke' ? ['agent.revoke'] : [])
    const empty = page.getByRole('heading', { name: '添加第一台设备' })
    if (api.stale) {
      await expect(empty).toHaveCount(0)
      await expect(page.getByText('暂无设备')).toHaveCount(0)
      await expect(page.getByRole('main')).toContainText('无法获取 Agent 最新状态')
      await expect(button(page, '撤销绑定')).toBeDisabled()
      await expect(button(page, '返回首批')).toBeEnabled()
      await click(page, '返回首批')
      await expect(button(page, '刷新列表')).toBeEnabled()
      await expect(empty).toHaveCount(0)
      await expect(button(page, '返回首批')).toBeEnabled()
      await expect(page.getByRole('main')).toContainText('无法获取 Agent 最新状态')
      api.stale = false
      await click(page, '刷新列表')
      await expect(button(page, '刷新列表')).toBeEnabled()
      expect(paths).toEqual([after, 'devices', 'devices', after, 'devices'])
    }
    if (first.length) {
      await expect(page.getByText('Offline rack 128', { exact: true })).toHaveCount(1)
      await expect(page.locator('.browser .count')).toHaveText('128')
      await expect(empty).toHaveCount(0)
    } else await expect(empty).toBeVisible()
    await expect(page.getByText('待命已确认')).toHaveCount(0)
    await expect(button(page, '返回首批')).toHaveCount(0)
    paths.length = 0
    await click(page, '刷新列表')
    await expect(button(page, '刷新列表')).toBeEnabled()
    expect(paths).toEqual(['devices'])
  })
}

test('an older server with no Agent directory still supports an empty SSH workspace', async ({
  page,
}) => {
  await fixture(page)
  await page.route('**/agent/devices', (route) =>
    route.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
  )
  await page.reload()
  await expect(button(page, '刷新列表')).toBeEnabled()
  await expect(page.getByRole('heading', { name: '添加第一台设备' })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('无法获取 Agent 最新状态')
  await click(page, '添加设备')
  await expect(page.getByRole('dialog')).not.toContainText('Agent 设备')
})

test('confirmed revocation clears the installation while the directory is slow or unavailable', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  api.routes = [{ ...referenceOf(old), ready: true }]
  await click(page, '刷新列表')
  const main = page.getByRole('main')
  await expect(main).toContainText('待命已确认')
  await monitor(page, snapshot(old))
  await click(page, '历史与告警')
  await expect(main).toContainText('根磁盘使用率过高')
  await click(page, '撤销绑定')
  let delayed: Route | undefined
  await page.route(
    '**/agent/devices',
    (route) => {
      delayed = route
    },
    { times: 1 },
  )
  await click(page, '确认撤销')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => !!delayed).toBe(true)
  const retired = async () => {
    await expect(page.getByText(old.device_name, { exact: true })).toHaveCount(0)
    await expect(main).not.toContainText(old.agent_id)
    await expect(main).not.toContainText('已绑定')
    await expect(main).not.toContainText('待命已确认')
    await expect(main).not.toContainText('6.25%')
    await expect(page.locator('.presence.online, .monitor-panel')).toHaveCount(0)
    await expect(button(page, '更换安装')).toHaveCount(0)
    await expect(button(page, '撤销绑定')).toHaveCount(0)
    await expect(page.getByText('暂无设备')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '添加第一台设备' })).toHaveCount(0)
    await expect(page.locator('.browser .count')).not.toHaveText('0')
  }
  await retired()
  await delayed!.fulfill({ json: { enabled: true, items: [old] } })
  await expect(main).toContainText('无法获取 Agent 最新状态')
  await retired()
  await page.route(
    '**/agent/devices',
    (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
    { times: 1 },
  )
  await click(page, '刷新列表')
  await expect(button(page, '刷新列表')).toBeEnabled()
  await expect(main).toContainText('无法获取 Agent 最新状态')
  await retired()
  api.items = [{ ...next, device_name: pending.device_name, online: true }]
  await click(page, '刷新列表')
  await expect(main).toContainText(next.agent_id)
  await expect(main).not.toContainText('待命已确认')
  await expect(button(page, '历史与告警')).toHaveAttribute('aria-expanded', 'false')
  await expect(button(page, '撤销绑定')).toBeEnabled()
  expect(api.posts.map((post) => post.type)).toEqual(['agent.revoke'])
})

test('confirmed revocation preserves the other installation without focusing its revoke control', async ({
  page,
}) => {
  const other = {
    device_id: randomUUID(),
    agent_id: randomUUID(),
    device_name: 'Other',
    online: false,
  }
  await fixture(page, [old, other])
  await click(page, '撤销绑定')
  let delayed: Route | undefined
  await page.route(
    '**/agent/devices',
    (route) => {
      delayed = route
    },
    { times: 1 },
  )
  await click(page, '确认撤销')
  await expect.poll(() => !!delayed).toBe(true)
  const main = page.getByRole('main')
  await expect(main).toContainText(other.agent_id)
  await expect(main).not.toContainText(old.agent_id)
  await expect(button(page, '撤销绑定')).not.toBeFocused()
  await delayed!.fulfill({ json: { enabled: true, items: [other] } })
  await expect(button(page, '刷新列表')).toBeEnabled()
  await expect(main).toContainText(other.agent_id)
  await expect(button(page, '撤销绑定')).toBeEnabled()
  // Retiring a second installation must not allow a stale copy of the first.
  await click(page, '撤销绑定')
  await page.route(
    '**/agent/devices',
    (route) => route.fulfill({ json: { enabled: true, items: [old] } }),
    { times: 1 },
  )
  await click(page, '确认撤销')
  await expect(main).toContainText('无法获取 Agent 最新状态')
  await expect(main).not.toContainText(old.agent_id)
  await expect(main).not.toContainText(other.agent_id)
  await expect(button(page, '撤销绑定')).toHaveCount(0)
})

for (const failure of ['lost', 'substituted']) {
  test(
    failure + ' revocation reply leaves the binding for an explicit read without replay',
    async ({ page }) => {
      await fixture(page, [old])
      let posts = 0
      await page.route('**/agent/revoke', (route) => {
        posts++
        return failure === 'lost' ? route.abort() : reply(route, 'agent.revoke_confirmed', next)
      })
      await click(page, '撤销绑定')
      await click(page, '确认撤销')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('操作结果尚未确认')
      await expect(page.getByRole('main', { includeHidden: true })).toContainText(old.agent_id)
      await dialog.getByRole('button', { name: '刷新列表' }).click()
      await expect(button(page, '刷新列表')).toBeEnabled()
      await expect(page.getByRole('main')).toContainText(old.agent_id)
      await expect(button(page, '撤销绑定')).toBeEnabled()
      expect(posts).toBe(1)
    },
  )
}

test('confirmed replacement retires the old installation before the directory returns', async ({
  page,
}) => {
  const api = await fixture(page, [old])
  api.routes = [{ ...referenceOf(old), ready: true }]
  await click(page, '刷新列表')
  const main = page.getByRole('main')
  await expect(main).toContainText('待命已确认')
  await monitor(page, snapshot(old))
  await click(page, '历史与告警')
  await expect(main).toContainText('根磁盘使用率过高')
  await click(page, '更换安装')
  await review(page)
  await page.getByRole('checkbox').check()
  let delayed: Route | undefined
  await page.route(
    '**/agent/devices',
    (route) => {
      delayed = route
    },
    { times: 1 },
  )
  await click(page, '确认更换')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => !!delayed).toBe(true)
  await expect(main).toContainText(next.agent_id)
  await expect(main).toContainText(pending.device_name)
  await expect(main).not.toContainText(old.agent_id)
  await expect(main.locator('.presence')).toHaveText('核对中')
  await expect(button(page, '更换安装')).toBeDisabled()
  await expect(button(page, '撤销绑定')).toBeDisabled()
  await expect(button(page, '历史与告警')).toBeDisabled()
  await expect(page.locator('.presence.online')).toHaveCount(0)
  await expect(main).not.toContainText('待命已确认')
  await expect(main).not.toContainText('6.25%')
  await expect(main.locator('.monitor-panel')).toHaveCount(0)
  // An old but well-formed response must never reinstate the retired installation.
  await delayed!.fulfill({ json: { enabled: true, items: [old] } })
  await expect(button(page, '刷新列表')).toBeEnabled()
  await expect(main.locator('.presence')).toHaveText('状态未知')
  await expect(button(page, '撤销绑定')).toBeDisabled()
  await expect(main).not.toContainText(old.agent_id)
  await expect(page.locator('.presence.online')).toHaveCount(0)
  api.items = [{ ...next, device_name: pending.device_name, online: false }]
  await click(page, '刷新列表')
  await expect(main).toContainText(next.agent_id)
  await expect(main.locator('.presence')).toHaveText('离线')
  await expect(button(page, '历史与告警')).toHaveAttribute('aria-expanded', 'false')
  await expect(button(page, '撤销绑定')).toBeEnabled()
})

test('active alerts open and clear without leaving the selected history page', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => localStorage.setItem('dn7.language', 'en'))
  await fixture(page, [old])
  const example = snapshot(old)
  const opened = { ...example.alerts.active[0]!, id: '51' }
  const paths: string[] = []
  let active = false
  await page.route('**/agent/monitoring/**', (route) => {
    const url = new URL(route.request().url())
    paths.push(url.search)
    const report = snapshot(old, periodSchema.parse(url.searchParams.get('period')))
    report.alerts.active = active ? [opened] : []
    if (!url.searchParams.has('before')) {
      report.alerts.recent = Array.from({ length: 20 }, (_, index) => ({
        ...example.alerts.recent[0]!,
        id: String(40 - index),
        kind: 'offline',
      }))
      report.alerts.next = '21'
    }
    return route.fulfill({ json: report })
  })
  await click(page, 'History and alerts')
  const alerts = page.locator('.monitor-alerts')
  await alerts.locator('summary').click()
  await click(page, 'Older alerts')
  await expect(alerts.getByText('Metrics missing')).toBeVisible()
  await expect(alerts).toContainText('No active alerts')
  active = true
  await page.clock.fastForward(30_100)
  await expect(alerts.locator('[aria-live="polite"]').getByText('High root disk use')).toBeVisible()
  await expect(alerts.getByText('Metrics missing')).toBeVisible()
  active = false
  await page.clock.fastForward(30_100)
  await expect(alerts).toContainText('No active alerts')
  await expect(alerts.getByText('High root disk use')).toHaveCount(0)
  await click(page, 'Refresh data')
  await expect(button(page, 'Back to latest')).toBeEnabled()
  await expect(alerts.getByText('Metrics missing')).toBeVisible()
  expect(paths).toEqual(['?period=hour', ...Array(4).fill('?period=hour&before=21')])
  await click(page, '24 hours')
  await expect(button(page, '24 hours')).toHaveAttribute('aria-pressed', 'true')
  await expect(alerts.getByText('Metrics missing')).toBeVisible()
  expect(paths.at(-1)).toBe('?period=day&before=21')
  await page.route('**/agent/monitoring/**', (route) => route.abort(), { times: 1 })
  await click(page, 'Refresh data')
  await expect(page.getByText(/Could not verify monitoring data/)).toBeVisible()
  await expect(alerts).toHaveCount(0)
  await click(page, 'Reload')
  await expect(alerts.getByText('Metrics missing')).toBeVisible()
  expect(paths.at(-1)).toBe('?period=day&before=21')
  await click(page, 'Back to latest')
  await expect(button(page, 'Back to latest')).toHaveCount(0)
  expect(paths.at(-1)).toBe('?period=day')
  await click(page, 'Edit thresholds')
  await page.clock.fastForward(30_100)
  await expect(page.getByRole('form', { name: 'Edit alert thresholds' })).toBeVisible()
  expect(paths).toHaveLength(8)
})
