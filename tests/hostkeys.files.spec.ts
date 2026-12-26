import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { HostKey } from '../src/hostkeys/model'
import { account, apiPath, host, oldHost, missing, sample } from './hostkeys'
import { catalog, origin, ids } from './file-helpers'

const grant = { ...ids, device_version: 1, identity_version: 1 }
const alternate = '83c1b67e-7324-49a6-bc4f-4724eec6f487'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const modal = (page: Page) => page.getByRole('dialog')
const checkbox = (page: Page) => modal(page).getByRole('checkbox')
const accept = (page: Page, name = '信任此配置') =>
  modal(page).getByRole('button', { name, exact: true })

async function fixture(page: Page, initial: HostKey | null, other = false) {
  const state = {
    record: initial,
    actor: account,
    outcome: 'apply' as 'apply' | 'conflict' | 'lost' | 'delayed' | 'stale',
    held: false,
    permissions: true,
    reads: 0,
    writes: 0,
    launches: 0,
    discoveries: 0,
  }
  let release = () => {}
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const secondary = { ...catalog.devices[0]!, name: 'Backup', id: alternate }
  const list = other ? [...catalog.devices, secondary] : catalog.devices
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const { pathname, search } = new URL(req.url())
    const json = (item: unknown, status = 200) => route.fulfill({ status, json: item })
    const report = (item: HostKey) =>
      route.fulfill({
        status: 200,
        json: item,
        headers: { 'cache-control': 'no-store', etag: '"' + item.version + '"' },
      })
    switch (pathname) {
      case '/api/v1/auth/me':
        return json(state.actor)
      case '/api/v1/devices':
        return json({ items: list, next_cursor: null })
      case '/api/v1/identities':
        return json({ items: catalog.identities, next_cursor: null })
      case '/api/v1/agent/devices':
        return json({ enabled: false, items: [] })
      case '/api/v1/sessions/capabilities':
        state.discoveries++
        return json({
          items: state.permissions
            ? [{ ...grant, relay_url: 'wss://terminal.example.invalid:17443/ws/v1/terminal' }]
            : [],
        })
      case '/api/v1/transfers/capabilities':
        return json({
          items: state.permissions
            ? [{ ...grant, relay_origin: origin, operations: ['list'], max_bytes: '8192' }]
            : [],
        })
      case '/api/v1/sessions':
      case '/api/v1/transfers':
        state.launches++
        return json({ error: { code: 'forbidden' } }, 403)
      case '/api/v1/host-keys/' + alternate:
        return json(missing, 404)
      case apiPath: {
        const previous = state.record
        const headers = await req.allHeaders()
        expect(search).toBe('')
        expect(headers.authorization).toBeUndefined()
        if (req.method() === 'GET') {
          state.reads++
          expect(headers['x-csrf-token']).toBeUndefined()
          if (state.held) await wait
          return previous ? report(previous) : json(missing, 404)
        }
        state.writes++
        expect(req.method()).toBe('PUT')
        expect(headers['if-match']).toBe('"' + previous!.version + '"')
        expect(headers['x-csrf-token']).toBe(account.csrf_token)
        expect(headers['content-type']).toBe('application/json')
        const action = previous!.state === 'trusted' ? 'revoke' : 'confirm'
        expect(req.postDataJSON()).toEqual({ action, target: previous!.target })
        if (state.outcome === 'delayed') await wait
        if (state.outcome === 'conflict') {
          state.record = sample('changed', previous!.version + 1)
          return json({ error: { code: 'version_conflict' } }, 412)
        }
        const updated = sample(action === 'confirm' ? 'trusted' : 'revoked', previous!.version + 1)
        if (state.outcome !== 'stale') state.record = updated
        if (state.outcome === 'lost') return route.abort()
        return report(updated)
      }
      default:
        return json(missing, 404)
    }
  })
  return { state, release }
}
async function noLaunch(page: Page) {
  await expect(button(page, '连接')).toHaveCount(0)
  await expect(button(page, 'Connect')).toHaveCount(0)
  await expect(button(page, 'SFTP')).toHaveCount(0)
}
async function permitted(page: Page) {
  await expect(button(page, '连接')).toBeVisible()
  await expect(button(page, 'SFTP')).toBeVisible()
}
async function review(page: Page) {
  await button(page, '核对指纹').click()
  await checkbox(page).check()
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([])
}
async function preview(page: Page, name: string) {
  const dir = process.env.DN7_HOST_PREVIEW
  if (dir) await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
}

test('only a verified 404 leaves optional review absent and independent grants unchanged', async ({
  page,
}) => {
  const { state } = await fixture(page, null)
  await page.goto('/')
  await permitted(page)
  await expect(page.locator('.host-review')).toHaveCount(0)
  state.permissions = false
  await button(page, '刷新列表').click()
  await expect.poll(() => state.reads).toBeGreaterThanOrEqual(2)
  await expect.poll(() => state.discoveries).toBeGreaterThanOrEqual(2)
  await noLaunch(page)
  expect(state.launches).toBe(0)
})

test('pending trust needs a full explicit review, one decision and a separate user action', async ({
  page,
}) => {
  const { state, release } = await fixture(page, sample())
  state.outcome = 'delayed'
  await page.goto('/')
  await expect(page.getByText(host.fingerprint, { exact: true })).toBeVisible()
  await noLaunch(page)
  await expect(page.getByText(/未实时探测/)).toBeVisible()
  await button(page, '核对指纹').focus()
  await page.keyboard.press('Enter')
  await expect(accept(page)).toBeDisabled()
  await expect(checkbox(page)).not.toBeChecked()
  await expect(modal(page)).toContainText('独立可信渠道')
  await expect(modal(page)).toContainText(host.identity_id)
  await expect(modal(page)).toContainText(host.device_id)
  await checkbox(page).focus()
  await page.keyboard.press('Space')
  await expect(accept(page)).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(modal(page)).toHaveCount(0)
  await expect(button(page, '核对指纹')).toBeFocused()
  await button(page, '核对指纹').click()
  await expect(checkbox(page)).not.toBeChecked()
  await checkbox(page).check()
  await accept(page).evaluate((node) => {
    ;(node as HTMLButtonElement).click()
    ;(node as HTMLButtonElement).click()
  })
  await expect.poll(() => state.writes).toBe(1)
  await expect(accept(page)).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(modal(page)).toBeVisible()
  release()
  await expect(page.getByText('已信任', { exact: true })).toBeVisible()
  await permitted(page)
  expect(state.writes).toBe(1)
  expect(state.launches).toBe(0)
  expect(state.discoveries).toBeGreaterThanOrEqual(2)
  await button(page, 'SFTP').click()
  await expect.poll(() => state.launches).toBe(1)
})

test('a changed configuration shows both full fingerprints on desktop and narrow screens', async ({
  page,
}) => {
  const { state } = await fixture(page, sample('changed'))
  await page.goto('/')
  await expect(page.getByText('配置已变更', { exact: true })).toBeVisible()
  await noLaunch(page)
  const pair = page.locator('.host-review > .key-pair .key-material')
  await expect(pair.nth(0)).toContainText(oldHost.fingerprint)
  await expect(pair.nth(1)).toContainText(host.fingerprint)
  const positions = await pair.evaluateAll((nodes) =>
    nodes.map((el) => el.getBoundingClientRect().top),
  )
  expect(positions[0]).toBe(positions[1])
  await preview(page, 'host-changed')
  await accessible(page)
  await button(page, '核对指纹').click()
  await preview(page, 'host-changed-review')
  await accessible(page)
  await page.keyboard.press('Escape')
  await button(page, 'English').click()
  await page.setViewportSize({ width: 320, height: 740 })
  await expect(page.getByText('Configuration changed', { exact: true })).toBeVisible()
  await preview(page, 'host-changed-en-mobile')
  await accessible(page)
  await button(page, 'Review fingerprint').click()
  await expect(modal(page)).toContainText(oldHost.fingerprint)
  await expect(modal(page)).toContainText(host.fingerprint)
  await expect(modal(page)).toContainText('independent trusted channel')
  await preview(page, 'host-changed-review-en-mobile')
  for (const width of [280, 320, 390, 740, 1200]) {
    await page.setViewportSize({ width, height: 740 })
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)
    const clipped = await modal(page).evaluate((root) =>
      [root, ...root.querySelectorAll('code,.key-material,button')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.tagName, el.parentElement?.className, el.clientWidth, el.scrollWidth]),
    )
    expect(clipped, 'review at ' + width).toEqual([])
  }
  await checkbox(page).check()
  state.permissions = false
  await accept(page, 'Trust configuration').click()
  await expect(page.getByText('Trusted', { exact: true })).toBeVisible()
  await expect.poll(() => state.discoveries).toBeGreaterThanOrEqual(2)
  await noLaunch(page)
  expect(state.launches).toBe(0)
})

test('revocation explains uncertain uploads, withdraws both grants and allows a new deliberate review', async ({
  page,
}) => {
  const { state } = await fixture(page, sample('trusted'))
  await page.goto('/')
  await permitted(page)
  await button(page, '撤回信任').click()
  await expect(modal(page)).toContainText('上传可能已提交')
  await expect(accept(page, '撤回信任')).toBeDisabled()
  await checkbox(page).check()
  await accept(page, '撤回信任').click()
  await expect(page.getByText('已撤回', { exact: true })).toBeVisible()
  await noLaunch(page)
  await review(page)
  await accept(page).click()
  await permitted(page)
  expect(state.writes).toBe(2)
  expect(state.launches).toBe(0)
})

for (const outcome of ['conflict', 'lost', 'stale'] as const) {
  test(
    'never retries a ' + outcome + ' decision, blocks stale grants and requires a fresh review',
    async ({ page }) => {
      const { state } = await fixture(page, sample())
      state.outcome = outcome
      await page.goto('/')
      await review(page)
      await accept(page).click()
      await expect(page.getByRole('alert')).toContainText(
        outcome === 'lost' ? '结果不确定' : '已变化',
      )
      await noLaunch(page)
      expect(state.writes).toBe(1)
      if (outcome === 'stale') state.record = sample('trusted', 8)
      await button(page, '刷新设备').click()
      if (outcome === 'conflict') {
        await expect(page.getByText('配置已变更', { exact: true })).toBeVisible()
        await noLaunch(page)
        await button(page, '核对指纹').click()
        await expect(checkbox(page)).not.toBeChecked()
      } else await permitted(page)
      expect(state.writes).toBe(1)
      expect(state.launches).toBe(0)
    },
  )
}

test('a stale identity or an unexpected response cannot grant access', async ({ page }) => {
  const { state } = await fixture(page, {
    ...sample('trusted'),
    target: { ...host, identity_version: 9 },
  })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('已变化')
  await noLaunch(page)
  state.record = { ...sample('trusted'), target: { ...host, fingerprint: 'SHA256:incomplete' } }
  await button(page, '刷新设备').click()
  await expect(page.getByRole('alert')).toContainText('无法核实')
  await noLaunch(page)
  expect(state.writes).toBe(0)
})

async function delayedTerminal(page: Page) {
  await fixture(page, sample('trusted'))
  const url = 'wss://terminal.example.invalid:17443/ws/v1/terminal'
  const input: string[] = []
  const sessions: { ready: () => void; exit: () => void }[] = []
  let size: { cols: number; rows: number }
  await page.route('**/api/v1/sessions', (route) => {
    size = route.request().postDataJSON().terminal
    return route.fulfill({
      status: 201,
      json: {
        session_id: sessions.length ? ids.device_id : alternate,
        ticket: 'synthetic-grant',
        relay_url: url,
        expires_at: new Date(Date.now() + 30000).toISOString(),
      },
    })
  })
  await page.routeWebSocket(url, (route) => {
    route.onMessage((data) => {
      if (typeof data !== 'string') {
        input.push(data.toString())
        return
      }
      const message = JSON.parse(data)
      if (message.type !== 'session.attach') return
      const payload = {
        session_id: message.payload.session_id,
        ...size,
        output_window_bytes: 262144,
      }
      sessions.push({
        ready: () =>
          route.send(
            JSON.stringify({
              v: 1,
              type: 'session.ready',
              request_id: message.request_id,
              payload,
            }),
          ),
        exit: () =>
          route.send(JSON.stringify({ v: 1, type: 'session.closed', payload: { reason: 'exit' } })),
      })
    })
  })
  await page.goto('/')
  await permitted(page)
  await button(page, '连接').click()
  await expect.poll(() => sessions.length).toBe(1)
  return { input, sessions, search: page.getByLabel('搜索设备或地址') }
}

test('delayed SSH readiness keeps search text and Return local', async ({ page }) => {
  const { sessions, input, search } = await delayedTerminal(page)
  await search.fill('local')
  sessions[0]!.ready()
  await expect(button(page, '断开连接')).toBeVisible()
  await page.keyboard.type('only')
  await page.keyboard.press('Enter')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('localonly')
  expect(input).toEqual([])
})

test('delayed SSH readiness leaves the open dialog in control', async ({ page }) => {
  const { sessions, input } = await delayedTerminal(page)
  await button(page, '账户 RE').click()
  const action = modal(page).getByRole('button').first()
  await action.focus()
  sessions[0]!.ready()
  await expect(page.locator('.shell-session .phase.active')).toHaveCount(1)
  await expect(action).toBeFocused()
  expect(input).toEqual([])
})

test('SSH focus follows deliberate tab selection and respects later input during reconnect', async ({
  page,
}) => {
  const { sessions, input, search } = await delayedTerminal(page)
  const terminal = page.locator('.shell-session:visible .xterm-helper-textarea')
  sessions[0]!.ready()
  await expect(button(page, '断开连接')).toBeVisible()
  await expect(terminal).toBeFocused()
  await page.keyboard.press('a')
  await expect.poll(() => input.join('')).toBe('a')
  await terminal.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'x'.repeat(65537))
    const event = new Event('paste', { bubbles: true })
    el.dispatchEvent(Object.defineProperty(event, 'clipboardData', { value: clipboardData }))
  })
  await button(page, '恢复输入').click()
  await expect(terminal).toBeFocused()
  expect(input.join('')).toBe('a')
  sessions[0]!.exit()
  await expect(button(page, '重新连接')).toBeVisible()
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/sessions/capabilities', async (route) => {
    await held
    await route.fallback()
  })
  await button(page, '重新连接').click()
  await search.fill('local')
  release()
  await expect.poll(() => sessions.length).toBe(2)
  await expect(search).toBeFocused()
  await search.clear()
  await button(page, '查看所选条目 Workspace').click()
  sessions[1]!.ready()
  await expect(page.locator('.shell-session .phase.active')).toHaveCount(1)
  await button(page, 'Workspace 2').click()
  await expect(terminal).toBeFocused()
  await page.keyboard.press('b')
  await expect.poll(() => input.join('')).toBe('ab')
})

test('a delayed SSH grant arriving after revocation is cancelled once without a socket', async ({
  page,
}) => {
  const { state } = await fixture(page, sample('trusted'))
  const url = 'wss://terminal.example.invalid:17443/ws/v1/terminal'
  let sockets = 0
  let launches = 0
  let cancellations = 0
  let grant = () => {}
  const held = new Promise<void>((resolve) => {
    grant = resolve
  })
  await page.routeWebSocket(url, (route) => {
    sockets++
    void route.close()
  })
  await page.route('**/api/v1/sessions', async (route) => {
    launches++
    await held
    await route.fulfill({
      status: 201,
      json: {
        session_id: alternate,
        ticket: 'synthetic-grant',
        relay_url: url,
        expires_at: new Date(Date.now() + 30000).toISOString(),
      },
    })
  })
  await page.route('**/api/v1/sessions/' + alternate, (route) => {
    expect(route.request().method()).toBe('DELETE')
    cancellations++
    return route.fulfill({ status: 204 })
  })
  await page.goto('/')
  await permitted(page)
  await button(page, '连接').click()
  await expect.poll(() => launches).toBe(1)
  await button(page, '查看所选条目 Workspace').click()
  await button(page, '撤回信任').click()
  await checkbox(page).check()
  await accept(page, '撤回信任').click()
  await expect(page.getByText('已撤回', { exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: '终端标签' })).toHaveCount(0)
  grant()
  await expect.poll(() => cancellations).toBe(1)
  await noLaunch(page)
  expect(sockets).toBe(0)
  expect(state.writes).toBe(1)
})

test('a previously revoked target cannot be replaced by an older trusted revision', async ({
  page,
}) => {
  const { state } = await fixture(page, sample('revoked', 9))
  await page.goto('/')
  await expect(page.getByText('已撤回', { exact: true })).toBeVisible()
  state.record = sample('trusted', 8)
  await button(page, '刷新列表').click()
  await expect(page.getByRole('alert')).toContainText('已变化')
  await noLaunch(page)
  state.record = sample('trusted', 9)
  await button(page, '刷新设备').click()
  await expect.poll(() => state.reads).toBeGreaterThanOrEqual(3)
  await expect(page.getByRole('alert')).toContainText('已变化')
  await noLaunch(page)
  expect(state.writes).toBe(0)
})

test('a visibility transition forgets the acknowledgement and reads the changed target again', async ({
  page,
}) => {
  const { state } = await fixture(page, sample())
  await page.goto('/')
  await review(page)
  state.record = sample('changed', 8)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(modal(page)).toHaveCount(0)
  await expect(page.getByText('配置已变更', { exact: true })).toBeVisible()
  await button(page, '核对指纹').click()
  await expect(checkbox(page)).not.toBeChecked()
  expect(state.writes).toBe(0)
})

test('a changed account between review and confirmation sends no decision', async ({ page }) => {
  const { state } = await fixture(page, sample())
  await page.goto('/')
  await review(page)
  state.actor = { ...account, csrf_token: 'replacement-session' }
  await accept(page).click()
  await expect(page.getByLabel('邮箱')).toBeVisible()
  await expect(page.getByText(host.fingerprint, { exact: true })).toHaveCount(0)
  expect(state.writes).toBe(0)
})

test('a slow prior device lookup cannot put a fingerprint on the next device', async ({ page }) => {
  const { state, release } = await fixture(page, sample('changed'), true)
  state.held = true
  await page.goto('/')
  await expect.poll(() => state.reads).toBeGreaterThan(0)
  await page.getByRole('button', { name: /Backup SSH/ }).click()
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible()
  release()
  state.held = false
  await expect(page.locator('.host-review')).toHaveCount(0)
  await page.getByRole('button', { name: /Workspace SSH/ }).click()
  await expect(page.getByText('配置已变更', { exact: true })).toBeVisible()
  await expect(page.locator('.host-review')).toHaveCount(1)
})

test('a missing review cannot downgrade an enrolled device to an optional policy', async ({
  page,
}) => {
  const { state } = await fixture(page, sample('revoked'))
  await page.goto('/')
  await expect(page.getByText('已撤回', { exact: true })).toBeVisible()
  await noLaunch(page)
  // Discovery still has independent, stale approvals. A subsequent 404 is
  // no longer evidence that this device has always been operator-managed.
  state.record = null
  await button(page, '刷新列表').click()
  await expect(page.getByRole('alert')).toContainText('已变化')
  await noLaunch(page)
  state.record = sample('trusted', 6)
  await button(page, '刷新设备').click()
  await expect.poll(() => state.reads).toBeGreaterThanOrEqual(3)
  await expect(page.getByRole('alert')).toContainText('已变化')
  await noLaunch(page)
  state.record = sample('trusted', 8)
  await button(page, '刷新设备').click()
  await permitted(page)
  expect(state.writes).toBe(0)
  expect(state.launches).toBe(0)
})
