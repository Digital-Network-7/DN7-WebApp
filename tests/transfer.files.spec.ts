import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { catalog, grant, origin, report, target } from './file-helpers'
import type { Create, Operation, Status } from '../src/transfer/wire'

const item = '项目 2026'
const literal = 'notes%2F代码.txt'
const entries = [
  { name: 'Archive', kind: 'directory' },
  { name: item, kind: 'directory' },
  { name: literal, kind: 'file', bytes: '3' },
  { name: 'too-large', kind: 'file', bytes: '33554433' },
  { name: 'readme.md', kind: 'file', bytes: '8192' },
  { name: 'remote-link', kind: 'link' },
  { name: 'dev', kind: 'other' },
]
const csrf = 'fixture-csrf'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first()
const click = (page: Page, name: string) => button(page, name).click()

async function fixture(
  page: Page,
  operations: Operation[] = ['list', 'download', 'upload'],
  override = {},
) {
  const intents = new Map<string, Create>()
  const measurements = {
    requests: [] as Create[],
    data: [] as Operation[],
    deletes: 0,
    checks: 0,
    failedChecks: 0,
    outcome: 'succeeded' as Status['phase'],
    hold: false,
    dropped: false,
    downloadBody: 'abc',
    truncated: false,
    revision: 1,
    capabilities: 0,
  }
  let release = () => {}
  const unblock = new Promise<void>((resolve) => {
    release = resolve
  })
  const headers = {
    'Access-Control-Allow-Origin': 'http://localhost:5173',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Expose-Headers':
      'Content-Length, Content-Type, X-DN7-Transfer-Id, Content-Encoding',
  }
  const account = {
    user: { id: randomUUID(), email: 'example@example.invalid', plan: 'free' },
    csrf_token: csrf,
  }
  await page.route('**/api/v1/host-keys/*', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
  )
  await page.route('**/api/v1/sessions/capabilities', (r) => r.fulfill({ json: { items: [] } }))
  await page.route('**/api/v1/auth/me', (r) => r.fulfill({ json: account }))
  await page.route('**/api/v1/agent/devices', (r) =>
    r.fulfill({ json: { enabled: false, items: [] } }),
  )
  await page.route('**/api/v1/devices', (r) =>
    r.fulfill({
      json: {
        items: catalog.devices.map((d) => ({ ...d, version: measurements.revision })),
        next_cursor: null,
      },
    }),
  )
  await page.route('**/api/v1/identities', (r) =>
    r.fulfill({ json: { items: catalog.identities, next_cursor: null } }),
  )
  await page.route('**/api/v1/transfers**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.endsWith('/capabilities')) {
      measurements.capabilities++
      const { name, permits, ...desc } = target
      expect(permits(origin)).toBeTruthy()
      expect(name).toBe(target.name)
      return route.fulfill({ json: { items: [{ ...desc, operations, ...override }] } })
    }
    if (req.method() !== 'GET') expect(req.headers()['x-csrf-token']).toBe(csrf)
    expect(req.headers().authorization).toBeUndefined()
    if (path.endsWith('/transfers')) {
      expect(req.headers()['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/)
      const op = req.postDataJSON() as Create
      const id = randomUUID()
      intents.set(id, op)
      measurements.requests.push(op)
      return route.fulfill({ status: 201, json: grant(op.operation, id) })
    }
    const id = path.split('/').at(-1)!
    const op = intents.get(id)!
    const cancel = req.method() === 'DELETE'
    if (cancel) measurements.deletes++
    else measurements.checks++
    if (!cancel && measurements.checks <= measurements.failedChecks)
      return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
    const phase = cancel ? 'cancelled' : measurements.outcome
    const size =
      op.operation === 'upload'
        ? Number(op.upload_bytes)
        : Buffer.byteLength(measurements.downloadBody)
    return route.fulfill({
      json: {
        ...report(
          op.operation,
          phase,
          phase === 'streaming' || cancel ? 0 : size,
          phase === 'streaming' ? 1 : 5,
        ),
        transfer_id: id,
        cleanup_pending: phase === 'uncertain',
      },
    })
  })
  await page.route(origin + '/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const id = req.url().split('/').at(-1)!
    const op = intents.get(id)!
    expect(req.url()).toBe(grant(op.operation, id).relay_url)
    const sent = await req.allHeaders()
    expect(sent['x-csrf-token']).toBeUndefined()
    expect(sent.cookie).toBeUndefined()
    expect(sent.authorization === 'Bearer ' + grant(op.operation, id).ticket).toBe(true)
    measurements.data.push(op.operation)
    if (op.operation === 'list')
      return route.fulfill({ headers, json: { transfer_id: id, entries: op.path ? [] : entries } })
    if (op.operation === 'download')
      return route.fulfill({
        headers: {
          ...headers,
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(Buffer.byteLength(measurements.downloadBody)),
          'X-DN7-Transfer-Id': id,
        },
        body: Buffer.from(measurements.truncated ? 'ab' : measurements.downloadBody),
      })
    expect(req.method()).toBe('PUT')
    expect(sent['content-type']).toBe('application/octet-stream')
    if (measurements.hold) await unblock
    if (measurements.dropped) return route.abort()
    return route.fulfill({
      headers,
      json: {
        ...report(op.operation, measurements.outcome, Number(op.upload_bytes)),
        transfer_id: id,
      },
    })
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined })
  })
  await page.goto('/')
  await expect.poll(() => measurements.capabilities).toBe(1)
  return { api: measurements, release }
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => ({ id: v.id, target: v.nodes.map((n) => n.target) }))).toEqual([])
}
async function select(page: Page, name = 'new.bin', body = 'abc') {
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) })
}
test('browses literal names, skips links, stages verified bytes and releases memory', async ({
  page,
}) => {
  const { api } = await fixture(page)
  expect(api.requests).toHaveLength(0)
  await click(page, 'SFTP')
  await expect(page.getByText(literal, { exact: true })).toBeVisible()
  await accessible(page)
  await expect(button(page, '下载 remote-link')).toHaveCount(0)
  await page.getByRole('button', { name: new RegExp(item) }).click()
  await expect(page.getByText('此目录为空')).toBeVisible()
  await click(page, '上级目录')
  await click(page, '下载 too-large')
  await expect(page.getByRole('alert')).toContainText('32 MiB')
  expect(api.data).toEqual(['list', 'list', 'list'])
  await click(page, '下载 ' + literal)
  await expect(page.getByText('等待保存')).toBeVisible()
  await accessible(page)
  const event = page.waitForEvent('download')
  await click(page, '保存到本机')
  const file = await event
  // Firefox sanitizes a literal percent sign in local download suggestions.
  // The exact remote path in the signed request is asserted below.
  expect([literal, literal.replace('%', '_')]).toContain(file.suggestedFilename())
  const bytes: Buffer[] = []
  for await (const chunk of await file.createReadStream()) bytes.push(chunk)
  expect(Buffer.concat(bytes).toString()).toBe('abc')
  expect(api.requests.map((r) => r.path)).toEqual(['', item, '', literal])
  await click(page, '移除任务 ' + literal)
  await expect(page.getByText('暂无文件任务')).toBeVisible()
})
test('ends a changed download without publishing it and permits another selection', async ({
  page,
}) => {
  const { api } = await fixture(page)
  await click(page, 'SFTP')
  await expect(page.getByText(literal, { exact: true })).toBeVisible()
  api.downloadBody = 'grown'
  await click(page, '下载 ' + literal)
  await expect(page.getByText(/文件大小已变化/)).toBeVisible()
  await expect(button(page, '保存到本机')).toHaveCount(0)
  await click(page, '移除任务 ' + literal)
  await page.getByRole('button', { name: /SFTP Workspace/ }).click()
  api.downloadBody = 'abc'
  await click(page, '下载 ' + literal)
  await expect(button(page, '保存到本机')).toBeVisible()
  expect(api.data).toEqual(['list', 'download', 'download'])
})
test('requires confirmation, handles zero bytes and forbids an existing destination', async ({
  page,
}) => {
  const { api } = await fixture(page, ['upload', 'list'])
  await click(page, 'SFTP')
  await expect(page.getByText('上传文件')).toBeVisible()
  await expect(button(page, '下载 ' + literal)).toHaveCount(0)
  await select(page, literal, '')
  await click(page, '确认上传')
  await expect(page.getByRole('alert')).toContainText('同名条目')
  expect(api.requests).toHaveLength(1)
  await page.getByLabel('远端文件名').fill('new%2F.txt')
  await click(page, '确认上传')
  await expect(page.getByText('已完成')).toBeVisible()
  expect(api.requests[1]).toMatchObject({
    operation: 'upload',
    path: 'new%2F.txt',
    upload_bytes: '0',
  })
  expect(api.data).toEqual(['list', 'upload'])
})
test('requires an explicit reconciliation after a lost creation and a missing lookup', async ({
  page,
}) => {
  const { api } = await fixture(page, ['upload'])
  const paths: string[] = []
  const keys = new Set<string | undefined>()
  const bodies = new Set<string | null>()
  let supported = false
  await page.route('**/api/v1/transfers**', async (route) => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.headers()['x-csrf-token']).toBe(csrf)
    keys.add(request.headers()['idempotency-key'])
    bodies.add(request.postData())
    const path = new URL(request.url()).pathname.split('/').at(-1)!
    paths.push(path)
    if (path === 'transfers')
      return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
    if (path === 'status')
      return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
    expect(path).toBe('reconcile')
    return supported
      ? route.fulfill({ json: { created: false } })
      : route.fulfill({ status: 405, json: { error: { code: 'method_not_allowed' } } })
  })
  await click(page, 'SFTP')
  await select(page)
  await click(page, '确认上传')
  const reconcile = '核对并阻止迟到创建'
  await expect(button(page, reconcile)).toBeVisible()
  await expect(button(page, '移除任务 new.bin')).toHaveCount(0)
  await click(page, '查询状态')
  await expect(button(page, reconcile)).toBeVisible()
  expect(paths).toEqual(['transfers', 'status', 'status'])
  await click(page, reconcile)
  await expect(button(page, reconcile)).toBeVisible()
  await expect(button(page, '移除任务 new.bin')).toHaveCount(0)
  supported = true
  await click(page, reconcile)
  await expect(page.getByText(/任务未创建/)).toBeVisible()
  await click(page, '移除任务 new.bin')
  expect(paths).toEqual(['transfers', 'status', 'status', 'reconcile', 'reconcile'])
  expect(keys.size).toBe(1)
  expect(keys.has(undefined)).toBe(false)
  expect(bodies.size).toBe(1)
  expect(api.data).toEqual([])
})
test('handles a lost PUT response as uncertain, including cleanup and status-only follow-up', async ({
  page,
}) => {
  const { api } = await fixture(page, ['upload', 'download'])
  api.dropped = true
  api.outcome = 'uncertain'
  await click(page, 'SFTP')
  await select(page)
  await page.getByLabel('上传目标路径').fill('../unsafe')
  await click(page, '确认上传')
  await expect(page.getByRole('alert')).toBeVisible()
  expect(api.requests).toHaveLength(0)
  await page.getByLabel('上传目标路径').fill('nested/new.bin')
  await click(page, '确认上传')
  await expect(page.getByText('提交待确认')).toBeVisible()
  await expect(page.getByText(/待清理/)).toBeVisible()
  await expect(button(page, '取消任务')).toHaveCount(0)
  await click(page, '查询状态')
  await expect.poll(() => api.checks).toBe(2)
  await page.getByRole('button', { name: /SFTP Workspace/ }).click()
  await select(page)
  await page.getByLabel('上传目标路径').fill('nested/new.bin')
  await click(page, '确认上传')
  await expect(page.getByRole('alert')).toContainText('相同路径')
  expect(api.requests).toHaveLength(1)
  expect(api.data).toEqual(['upload'])
  api.outcome = 'succeeded'
  await page.getByLabel('远端文件路径').fill('nested/new.bin')
  await click(page, '下载')
  await expect(button(page, '保存到本机')).toBeVisible()
  await click(page, '移除任务 new.bin')
  await expect(page.getByText('提交待确认')).toBeVisible()
  await expect(page.getByText(/可单独下载/)).toBeVisible()
  await expect(button(page, '移除任务 new.bin')).toHaveCount(0)
  expect(api.data).toEqual(['upload', 'download'])
  expect(api.deletes).toBe(0)
})
test('keeps a transfer independent of the dock and cancels it exactly once', async ({ page }) => {
  const { api, release } = await fixture(page, ['upload'])
  api.hold = true
  api.outcome = 'streaming'
  try {
    await click(page, 'SFTP')
    await select(page)
    await click(page, '确认上传')
    await expect.poll(() => api.data.length).toBe(1)
    await click(page, '收起文件面板')
    expect(api.deletes).toBe(0)
    await click(page, '文件任务 (1)')
    await click(page, '取消任务')
    await expect(page.getByText('已取消')).toBeVisible()
    expect(api.deletes).toBe(1)
  } finally {
    release()
  }
})
test('retries a lost cancellation on user action only after verifying a late grant is pending', async ({
  page,
}) => {
  const { api } = await fixture(page, ['upload'])
  const id = randomUUID()
  let grantReady = () => {}
  const gate = new Promise<void>((resolve) => {
    grantReady = resolve
  })
  const methods: string[] = []
  await page.route('**/api/v1/transfers**', async (route) => {
    const req = route.request()
    const method = req.method()
    methods.push(method)
    if (method === 'POST') {
      await gate
      return route.fulfill({ status: 201, json: grant('upload', id) })
    }
    expect(req.url().endsWith('/' + id)).toBe(true)
    if (method === 'DELETE' && methods.length === 2) return route.abort()
    return route.fulfill({
      json: {
        ...report('upload', method === 'GET' ? 'pending' : 'cancelled', 0, 0),
        transfer_id: id,
      },
    })
  })
  try {
    await click(page, 'SFTP')
    await select(page)
    await click(page, '确认上传')
    await expect.poll(() => methods).toEqual(['POST'])
    await click(page, '取消任务')
    grantReady()
    await expect(button(page, '查询状态')).toBeVisible()
    await expect(button(page, '再次取消')).toHaveCount(0)
    await click(page, '查询状态')
    await expect(button(page, '再次取消')).toBeVisible()
    expect(methods).toEqual(['POST', 'DELETE', 'GET'])
    await click(page, '再次取消')
    await expect(page.getByText('已取消')).toBeVisible()
    expect(methods).toEqual(['POST', 'DELETE', 'GET', 'DELETE'])
    expect(api.data).toEqual([])
  } finally {
    grantReady()
  }
})
test('revokes a stale in-flight transfer when the catalog version changes', async ({ page }) => {
  const { api, release } = await fixture(page, ['upload'])
  api.hold = true
  api.outcome = 'streaming'
  try {
    await click(page, 'SFTP')
    await select(page)
    await click(page, '确认上传')
    await expect.poll(() => api.data.length).toBe(1)
    api.revision = 2
    await click(page, '刷新列表')
    await expect(page.getByText('已取消')).toBeVisible()
    await expect(button(page, 'SFTP')).toHaveCount(0)
    expect(api.deletes).toBe(1)
  } finally {
    release()
  }
})
test('keeps an active account modal above the file drawer and preserves an upload draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.route('**/api/v1/account/membership', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'not_found' } } }),
  )
  const { api } = await fixture(page, ['upload'])
  await click(page, 'SFTP')
  await select(page, 'draft.bin')
  const draft = page.getByLabel('上传目标路径')
  await draft.fill('project/reviewed.bin')
  await click(page, '账户 EX')
  const account = page.locator('.account-dialog:modal')
  await expect(account).toBeVisible()
  for (const width of [390, 1201, 1200, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await expect(page.locator('.file-overlay:modal')).toHaveCount(0)
    await expect(
      page.locator(width <= 1200 ? '.file-overlay:not([open])' : '.file-dock[open]'),
    ).toHaveCount(1)
    await expect(page.locator('dialog:modal')).toHaveCount(1)
    await expect(account).toBeVisible()
    await expect
      .poll(() =>
        account.evaluate((e) => [
          e.ownerDocument.documentElement.clientWidth,
          e.ownerDocument.activeElement?.closest('dialog')?.className ||
            e.ownerDocument.activeElement?.tagName,
        ]),
      )
      .toEqual([width, expect.stringContaining('account-dialog')])
  }
  await page.keyboard.press('Escape')
  const drawer = page.locator('.file-overlay:modal')
  await expect(drawer).toBeVisible()
  await expect(draft).toHaveValue('project/reviewed.bin')
  await expect(page.locator('.file-selected .file-name')).toHaveText('draft.bin')
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.locator('.file-dock[open]')).toBeVisible()
  await expect(page.locator('dialog:modal')).toHaveCount(0)
  await expect(draft).toHaveValue('project/reviewed.bin')
  expect(api.requests).toHaveLength(0)
  await click(page, '确认上传')
  await expect.poll(() => api.requests.length).toBe(1)
  await expect(page.getByText('已完成')).toBeVisible()
  expect(api.requests[0]).toMatchObject({
    path: 'project/reviewed.bin',
    operation: 'upload',
    upload_bytes: '3',
  })
  expect(api.data).toEqual(['upload'])
})
test('uses an accessible narrow dialog, restores focus and permits a direct download only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 620 })
  const { api } = await fixture(page, ['download'])
  await click(page, 'SFTP')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(button(page, '上传文件')).toHaveCount(0)
  await accessible(page)
  await page.getByLabel('远端文件路径').fill('项目/notes.txt')
  await click(page, '下载')
  await expect(page.getByText('等待保存')).toBeVisible()
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button(page, 'SFTP')).toBeFocused()
  expect(api.data).toEqual(['download'])
})
test('ignores a valid but unapproved origin without sending transfer requests', async ({
  page,
}) => {
  const { api } = await fixture(page, ['list'], { relay_origin: 'https://different.invalid' })
  await expect(page.getByRole('heading', { name: target.name })).toBeVisible()
  await expect(button(page, 'SFTP')).toHaveCount(0)
  expect(api.data).toEqual([])
})
for (const scenario of ['complete body', 'truncation', 'transient status failure']) {
  test('direct file stream with ' + scenario, async ({ page }) => {
    const { api } = await fixture(page, ['download'])
    const truncated = scenario === 'truncation'
    if (scenario === 'transient status failure') api.failedChecks = 1
    api.truncated = truncated
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const file = await root.getFileHandle('local.txt', { create: true })
      const writer = await file.createWritable()
      await writer.write('original content')
      await writer.close()
      Object.defineProperty(window, 'showSaveFilePicker', {
        configurable: true,
        value: async () => file,
      })
    })
    await click(page, 'SFTP')
    await page.getByLabel('远端文件路径').fill('remote.txt')
    await click(page, '下载')
    await expect(page.getByText(truncated ? '未完成' : '已完成', { exact: true })).toBeVisible()
    const value = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle('local.txt')
      return (await handle.getFile()).text()
    })
    expect(value).toBe(truncated ? 'original content' : 'abc')
    expect(api.checks).toBe(api.failedChecks + 1)
    expect(api.data).toEqual(['download'])
  })
}
test('a dismissed native save picker never creates a task', async ({ page }) => {
  const { api } = await fixture(page, ['download'])
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async () => {
        throw new DOMException('cancel', 'AbortError')
      },
    })
  })
  await click(page, 'SFTP')
  await page.getByLabel('远端文件路径').fill('remote.txt')
  await click(page, '下载')
  await expect(button(page, '下载')).toBeEnabled()
  expect(api.requests).toHaveLength(0)
})
