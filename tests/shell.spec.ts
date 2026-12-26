import { test, expect, type Page } from '@playwright/test'
const session = {
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'alice@example.invalid',
    plan: 'free',
  },
  csrf_token: 'test-token',
}
const host = {
  id: '44444444-4444-4444-8444-444444444444',
  version: 1,
  name: 'build-node',
  host: '2001:db8::8',
  port: 22,
  tags: ['Linux', 'nightly'],
  group: 'Platform',
  identity_id: null,
}
async function mockCatalog(page: Page) {
  await page.route('**/api/v1/agent/devices', (route) =>
    route.fulfill({ json: { enabled: false, items: [] } }),
  )
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: session }))
  await page.route('**/api/v1/devices', (route) =>
    route.fulfill({ json: { items: [host], next_cursor: null } }),
  )
  await page.route('**/api/v1/identities', (route) =>
    route.fulfill({ json: { items: [], next_cursor: null } }),
  )
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
}
test('no login is submitted with an invalid password byte count', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
  )
  let writes = 0
  await page.route('**/api/v1/auth/login', (route) => {
    writes++
    return route.abort()
  })
  await page.goto('/')
  await page.getByLabel('邮箱').fill('user@example.invalid')
  await page.getByLabel('密码', { exact: true }).fill('汉'.repeat(43))
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('128')
  expect(writes).toBe(0)
})
test('sign-in sends the exact browser Origin without a path or query', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }),
  )
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'invalid_credentials' } } }),
  )
  await page.goto('/?private-view=example')
  await page.getByLabel('邮箱').fill('user@example.invalid')
  await page.getByLabel('密码', { exact: true }).fill('test-only-value')
  const sent = page.waitForRequest('**/api/v1/auth/login')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  const headers = await (await sent).allHeaders()
  const origin = new URL(page.url()).origin
  expect(headers.origin).toBe(origin)
  expect([undefined, origin + '/']).toContain(headers.referer)
})
test('handles an offline server without presenting a simulated account', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('连接中断')
  await expect(page.getByLabel('工作台')).not.toBeVisible()
  await mockCatalog(page)
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('heading', { name: 'build-node' })).toBeVisible()
})
test('keyboard search, collapse, escape and language switching', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/')
  const heading = page.getByRole('heading', { name: 'build-node' })
  await expect(heading).toBeVisible()
  await page.getByRole('button', { name: '隐藏列表' }).click()
  await page.keyboard.press('Control+k')
  const search = page.getByLabel('搜索设备或地址')
  await expect(search).toBeFocused()
  await search.fill('not-found')
  await expect(page.getByText('没有匹配项')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Platform' }).click()
  await expect(page.getByRole('button', { name: /build-node/ })).toBeHidden()
  await page.getByRole('button', { name: 'English' }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeFocused()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
})
test('mobile device list, details and edit dialog fit a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 })
  await mockCatalog(page)
  await page.goto('/')
  await expect(page.getByText('[2001:db8::8]:22')).toBeVisible()
  await fits(page)
  await page.getByRole('button', { name: '显示列表' }).click()
  await page.getByRole('button', { name: /build-node/ }).click()
  await page.getByRole('button', { name: '编辑' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await fits(page)
})
test('preserves a newly linked identity missing from an earlier page until explicitly unlinked', async ({
  page,
}) => {
  await mockCatalog(page)
  const rows = Array.from({ length: 100 }, (_, index) => ({
    ...host,
    id: '12345678-1234-4234-8234-' + String(index).padStart(12, '0'),
    name: 'node-' + index,
  }))
  const cursor = rows.at(-1)!.id
  const linked = '45544444-4444-4444-8444-444444444444'
  const last = { ...host, name: 'late-node', identity_id: linked, version: 3 }
  const writes: unknown[] = []
  await page.route('**/api/v1/devices**', (route) => {
    const req = route.request()
    if (req.method() === 'GET') {
      const after = new URL(req.url()).searchParams.get('after')
      if (!after) return route.fulfill({ json: { items: rows, next_cursor: cursor } })
      expect(after).toBe(cursor)
      return route.fulfill({ json: { items: [last], next_cursor: null } })
    }
    expect(req.method()).toBe('PUT')
    expect(req.url().endsWith('/' + last.id)).toBe(true)
    expect(req.headers()['if-match']).toBe('"' + (3 + writes.length) + '"')
    const data = req.postDataJSON()
    writes.push(data.identity_id)
    return route.fulfill({ json: { ...last, ...data, version: 3 + writes.length } })
  })
  await page.goto('/')
  await page.getByLabel('搜索设备或地址').fill(last.name)
  await page.getByRole('button', { name: /late-node/ }).click()
  await page.getByRole('button', { name: '编辑' }).click()
  await expect(page.getByLabel('SSH 身份')).toHaveValue(linked)
  await expect(page.getByRole('dialog')).toContainText('已关联身份')
  await page.getByLabel('分组', { exact: true }).fill('Updated')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([linked])
  await page.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('SSH 身份').selectOption('')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([linked, null])
})
test('SSH login input is checked before trimming or replacing unpaired surrogates', async ({
  page,
}) => {
  await mockCatalog(page)
  const writes: string[] = []
  await page.route('**/api/v1/identities', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { items: [], next_cursor: null } })
    const data = route.request().postDataJSON()
    writes.push(data.username)
    return route.fulfill({
      status: 201,
      json: { ...data, id: '45544444-4444-4444-8444-444444444444', version: 1 },
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '身份', exact: true }).first().click()
  await page.getByRole('button', { name: '新建身份', exact: true }).first().click()
  await page.getByLabel('身份名称').fill('ops')
  const input = page.getByLabel('SSH 用户名')
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: '保存' })
  await input.fill(' ops ')
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('SSH 用户名')
  await input.evaluate((field: HTMLInputElement) => {
    field.value = 'a' + String.fromCharCode(0xd800)
  })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('SSH 用户名')
  expect(writes).toEqual([])
  await input.fill('\ufeffops\ufeff')
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(writes).toEqual(['\ufeffops\ufeff'])
})
for (const path of ['devices', 'identities']) {
  test('requires a list check after a lost create response for ' + path, async ({ page }) => {
    await mockCatalog(page)
    const items: unknown[] = []
    const methods: string[] = []
    await page.route('**/api/v1/' + path, (route) => {
      const req = route.request()
      methods.push(req.method())
      if (req.method() === 'GET') return route.fulfill({ json: { items, next_cursor: null } })
      expect(req.method()).toBe('POST')
      const created = {
        ...req.postDataJSON(),
        version: 1,
        id: '46664444-4444-4444-8444-44444444444' + items.length,
      }
      items.push(created)
      if (items.length === 1) return route.abort()
      return route.fulfill({ status: 201, json: created })
    })
    const device = path === 'devices'
    const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
    const name = page.getByLabel(device ? '设备名称' : '身份名称')
    await page.goto('/')
    if (!device) await click('身份')
    async function create() {
      await click(device ? '添加设备' : '新建身份')
      await name.fill('duplicate allowed')
      await page
        .getByLabel(device ? '主机地址' : 'SSH 用户名')
        .fill(device ? 'test.invalid' : 'operator')
      await click('保存')
    }
    await create()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert')).toContainText('创建结果尚未确认')
    await expect(name).toHaveValue('duplicate allowed')
    await expect(dialog.getByRole('button', { name: '保存' })).toHaveCount(0)
    await dialog.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit())
    await dialog.getByRole('button', { name: '刷新列表核对' }).click()
    await expect(page.getByRole('heading', { name: 'duplicate allowed' })).toBeVisible()
    expect(methods).toEqual(['GET', 'POST', 'GET'])
    await create()
    await expect(dialog).toHaveCount(0)
    expect(methods).toEqual(['GET', 'POST', 'GET', 'POST'])
  })
}
test('failed writes never clear a draft or display arbitrary server text', async ({ page }) => {
  await mockCatalog(page)
  await page.route('**/api/v1/devices/*', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'unavailable', message: 'private info' } },
    }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('设备名称').fill('Keep my draft')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('alert')).not.toContainText('private info')
  await expect(page.getByLabel('设备名称')).toHaveValue('Keep my draft')
})
