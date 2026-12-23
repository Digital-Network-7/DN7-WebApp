import { test, expect, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import fixtures from './agent-v1.json' with { type: 'json' }
import { type AgentDevice, type Binding, type Request, referenceOf } from '../src/agent/wire'
import { randomUUID } from 'node:crypto'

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
  const mock = { items: initial, stale: false, posts: [] as Request[], enabled }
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
  await expect(page.getByRole('button', { name: '刷新列表' })).toBeEnabled()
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
  await page.getByRole('button', { name: /^Agent 设备/ }).click()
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
  await fixture(page)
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
  expect(attempts).toBe(1)
})
