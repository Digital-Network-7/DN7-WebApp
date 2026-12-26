import { test, expect, type Page, type Locator } from '@playwright/test'
import { createHmac, randomUUID } from 'node:crypto'
import { verifiedServer } from './verified-server'
import { accessible, button } from './account-page'

let lab: Awaited<ReturnType<typeof verifiedServer>>
const origin = 'http://localhost:5173'
const headers = { Origin: origin }
test.beforeAll(async () => {
  lab = await verifiedServer()
})
test.afterAll(async () => {
  await lab?.close()
})

// Offline authenticator for randomly generated lab accounts. No key or code is written to disk.
function token(secret: string, offset = 0) {
  if (!/^[A-Z2-7]{32}$/.test(secret)) throw Error('Invalid test authenticator')
  const bits = [...secret]
    .map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0'))
    .join('')
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((v) => parseInt(v, 2)))
  const time = Buffer.alloc(8)
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset))
  const tag = createHmac('sha1', bytes).update(time).digest()
  bytes.fill(0)
  return String((tag.readUInt32BE(tag.at(-1)! & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}
async function noOverflow(dialog: Locator) {
  expect(
    await dialog.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll('.mail-grid,.mail-proof,.mail-list,article,.mail-body pre'),
      ].every((n) => n.scrollWidth <= n.clientWidth + 1),
    ),
  ).toBe(true)
}
async function toggleVisibility(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}
async function enroll(page: Page, resume = false) {
  const name = 'box' + randomUUID().slice(0, 8)
  const auxiliary_email = randomUUID() + '@example.invalid'
  const password = 'Lab-' + randomUUID()
  const email = name + '@dn7.cn'
  async function post(path: string, data: unknown, status: number) {
    const response = await page.request.post('/api/v1/auth/' + path, { data, headers })
    expect(response.status()).toBe(status)
    return response.json()
  }
  const { challenge_id } = await post('signup/start', { source: 'web', name, auxiliary_email }, 202)
  const { grant } = await post(
    'signup/verify',
    { challenge_id, code: lab.code(auxiliary_email) },
    200,
  )
  await post('signup/finish', { challenge_id, grant, password }, 201)
  await post('login', { email, password }, 200)
  await page.goto('/')
  await button(page, '个人收件箱').click()
  await page.getByLabel('当前密码', { exact: true }).fill(password)
  await button(page, '开始绑定').click()
  const secret = await page.locator('.mail-secret').innerText()
  if (resume) {
    await toggleVisibility(page, true)
    await expect(page.locator('.mail-secret')).toHaveCount(0)
    await toggleVisibility(page, false)
    await button(page, '继续验证').click()
  }
  await page.getByLabel('验证器动态码').fill(token(secret))
  await button(page, '验证并绑定').click()
  await expect(page.locator('.mail-codes code')).toHaveCount(10)
  const confirmation = await page.locator('.mail-confirm code').innerText()
  const recovery = await page.locator('.mail-codes code').first().innerText()
  expect((await page.request.get('/api/v1/mail', { headers })).status()).toBe(403)
  await page.getByLabel('输入确认串').fill(confirmation)
  await button(page, '已保存，确认开通').click()
  await expect(page.locator('.mail-nav')).toBeVisible()
  await expect(page.locator('.mail-codes')).toHaveCount(0)
  const stored = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href]),
  )
  expect([confirmation, secret, password, recovery].some((s) => stored.includes(s))).toBe(false)
  return { email, password, secret, recovery, auxiliary_email }
}

test('activate mailbox and read only plain text, paginate, search, move and lock', async ({
  page,
  browser,
}) => {
  const errors: string[] = []
  const remote: string[] = []
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('https://tracker.invalid/**', (route) => {
    remote.push('request')
    return route.abort()
  })
  const { email, password } = await enroll(page, true)
  const dialog = page.getByRole('dialog')
  const click = (title: string) => button(page, title).click()
  const other = await browser.newContext({ baseURL: origin })
  try {
    const tab = await other.newPage()
    const loggedIn = await tab.request.post('/api/v1/auth/login', {
      headers,
      data: { email, password },
    })
    expect(loggedIn.status()).toBe(200)
    await tab.goto('/')
    await button(tab, '个人收件箱').click()
    await expect(tab.getByLabel('验证器动态码')).toBeVisible()
    await expect(tab.locator('.mail-grid')).toHaveCount(0)
  } finally {
    await other.close()
  }
  expect((await page.request.get('/api/v1/mail', { headers })).status()).toBe(200)
  await expect(page.locator('.mail-rows')).toContainText('没有符合条件的邮件')
  const first = '北京节点巡检'
  const plain = '<img src="https://tracker.invalid/pixel"><script>confirm(1)</script>'
  await lab.deliver(email, 'older record', 'oldest')
  await lab.deliver(email, first, plain + '机'.repeat(23500) + 'last part', true)
  await click('刷新邮件')
  const row = page.locator('.mail-rows button').filter({ hasText: first })
  await row.click()
  await expect(page.locator('article pre')).toContainText(plain)
  await expect(page.locator('article img,article script')).toHaveCount(0)
  await expect(page.locator('.mail-attachment')).toContainText('已隔离')
  await expect(page.locator('.mail-attachment a')).toHaveCount(0)
  await click('下一段')
  await expect(page.locator('article pre')).toContainText('last part')
  await click('上一段')
  await expect(page.locator('article pre')).toContainText(plain)
  await click('标为已读')
  await click('添加星标')
  await expect(button(page, '取消星标')).toBeVisible()
  await accessible(page)
  await noOverflow(dialog)
  await click('归档邮件')
  await expect(row).toHaveCount(0)
  await click('星标')
  await row.click()
  await click('移入垃圾邮件')
  await expect(row).toHaveCount(0)
  await click('垃圾邮件')
  await row.click()
  await click('移入回收站')
  await click('回收站')
  await row.click()
  await click('恢复邮件')
  await click('垃圾邮件')
  await row.click()
  await click('移至收件箱')
  await expect(row).toHaveCount(0)
  await click('全部邮件')
  await page.getByLabel('发件人或主题').fill('巡检')
  await click('搜索邮件')
  await expect(row).toHaveCount(1)
  await expect(page.locator('.mail-rows button')).toHaveCount(1)
  await page.setViewportSize({ width: 350, height: 680 })
  await noOverflow(dialog)
  await row.click()
  await expect(page.locator('article pre')).toBeVisible()
  await noOverflow(dialog)
  await click('返回列表')
  await click('按日期筛选')
  await page.getByLabel('从', { exact: true }).fill('2024-01-30')
  await page.getByLabel('至', { exact: true }).fill('2024-01-01')
  await click('应用')
  await expect(dialog.getByRole('alert')).toContainText('日期范围')
  await page.getByLabel('从', { exact: true }).fill('2024-01-01')
  await click('应用')
  await expect(page.locator('.mail-rows')).toContainText('没有符合条件的邮件')
  await noOverflow(dialog)
  await page.setViewportSize({ width: 1366, height: 850 })
  for (let i = 0; i < 24; i++) await lab.deliver(email, 'Background ' + i, 'small body')
  await page.locator('.mail-nav button').first().click()
  await expect(page.locator('.mail-rows button')).toHaveCount(25)
  await click('下一页')
  await expect(page.locator('.mail-rows')).toContainText('older record')
  await click('上一页')
  await expect(page.locator('.mail-rows')).toContainText('Background 23')
  await click('锁定收件箱')
  await expect(page.getByLabel('验证器动态码')).toBeVisible()
  expect((await page.request.get('/api/v1/mail', { headers })).status()).toBe(403)
  expect((await page.request.get('/api/v1/auth/me', { headers })).status()).toBe(200)
  expect(remote).toEqual([])
  expect(errors).toEqual([])
})

test('recover a lost permanent removal acknowledgement by checking the original decision', async ({
  page,
}) => {
  const { email, password, secret } = await enroll(page)
  await lab.deliver(email, 'fixture to discard', 'local test only')
  const click = (label: string) => button(page, label).click()
  await click('刷新邮件')
  await page.locator('.mail-rows button').first().click()
  await click('移入回收站')
  await click('回收站')
  await page.locator('.mail-rows button').first().click()
  await click('永久移除')
  await page.getByLabel('当前密码').fill(password)
  await page.getByLabel('验证器动态码').fill(token(secret, 1))
  await click('验证移除请求')
  let commits = 0,
    checks = 0
  await page.route('**/api/v1/mail/removals/*', async (route) => {
    if (route.request().method() === 'POST') {
      commits++
      const result = await route.fetch()
      expect(result.status()).toBe(200)
      return route.abort('failed')
    }
    checks++
    return route.continue()
  })
  await click('确认永久移除')
  await click('查询处理结果')
  await expect(page.getByRole('status')).toContainText('邮件已移除')
  await expect(page.locator('.mail-rows button')).toHaveCount(0)
  expect({ commits, checks }).toEqual({ commits: 1, checks: 1 })
})

test('an inactive tab drops the reader and cannot recover it after revocation', async ({
  page,
}) => {
  const { email } = await enroll(page)
  await lab.deliver(email, 'sensitive fixture', 'protected content')
  await button(page, '刷新邮件').click()
  await page.locator('.mail-rows button').first().click()
  await expect(page.locator('article pre')).toHaveText('protected content')
  await toggleVisibility(page, true)
  await expect(page.locator('article')).toHaveCount(0)
  const { csrf_token } = await (await page.request.get('/api/v1/auth/me', { headers })).json()
  const lock = await page.request.post('/api/v1/account/protection/lock', {
    headers: { ...headers, 'X-CSRF-Token': csrf_token },
  })
  expect(lock.status()).toBe(204)
  await toggleVisibility(page, false)
  await button(page, '重新检查').click()
  await expect(page.getByLabel('验证器动态码')).toBeVisible()
  await expect(page.locator('article')).toHaveCount(0)
})

async function applyChange(page: Page) {
  const owner = await enroll(page)
  const destination = randomUUID() + '@example.invalid'
  const dialog = page.getByRole('dialog')
  const click = (label: string) => button(page, label).click()
  const field = (label: string) => page.getByLabel(label, { exact: true })
  await click('关闭')
  await click('账户 BO')
  await click('更换辅助邮箱')
  await page.setViewportSize({ width: 320, height: 720 })
  const verify = async (purpose: 'request' | 'review') => {
    await field('新辅助邮箱').fill(destination)
    await field('当前密码').fill(owner.password)
    await field('验证器动态码').fill(token(owner.secret, purpose === 'request' ? 1 : 0))
    await click('发送新邮箱验证码')
    await expect(field('新邮箱验证码')).toBeVisible()
    return lab.auxiliaryCode(purpose, destination)
  }
  await field('当前密码').fill(owner.password)
  await toggleVisibility(page, true)
  await expect(field('当前密码')).toHaveCount(0)
  await toggleVisibility(page, false)
  await expect(field('当前密码')).toHaveValue('')
  await noOverflow(dialog)
  const code = await verify('request')
  await accessible(page)
  await noOverflow(dialog)
  const submit = async (value: string) => {
    await field('新邮箱验证码').fill(value)
    await field('一次性恢复码').fill(owner.recovery)
    await dialog.getByRole('checkbox').check()
    await click('提交换绑申请')
  }
  await submit(code === '000000' ? '000001' : '000000')
  await expect(dialog).toContainText('验证未通过')
  await expect(field('一次性恢复码')).toHaveValue('')
  await submit(code)
  await expect(dialog).toContainText('等待原邮箱通知回执')
  await expect
    .poll(() => lab.notices(owner.email, 'auxiliary_requested'))
    .toEqual([owner.auxiliary_email])
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/v1/account/auxiliary', { headers })
      return (await response.json()).pending?.stage
    })
    .toBe('waiting')
  await click('刷新状态')
  await expect(dialog).toContainText('申请处于等待期')
  await expect(dialog).not.toContainText(destination)
  await expect(field('新辅助邮箱')).toHaveCount(0)
  await noOverflow(dialog)
  const stored = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href]),
  )
  expect(
    [destination, owner.password, owner.recovery, owner.secret].some((s) => stored.includes(s)),
  ).toBe(false)
  return { owner, destination, dialog, verify, click, field }
}
test('auxiliary change can be cancelled during review delay without leaking the destination', async ({
  page,
}) => {
  const { owner, dialog, click, field } = await applyChange(page)
  await click('取消换绑申请')
  await click('保留申请')
  await expect(dialog).toContainText('申请处于等待期')
  await click('取消换绑申请')
  await click('确认取消申请')
  await expect(dialog).toContainText('申请已取消')
  await expect(field('新辅助邮箱')).toBeVisible()
  await expect
    .poll(() => lab.notices(owner.email, 'auxiliary_cancelled'))
    .toEqual([owner.auxiliary_email])
})
test('auxiliary change asks for fresh proof after the delay and ends all logins', async ({
  page,
  browser,
}) => {
  const { owner, destination, dialog, verify, click, field } = await applyChange(page)
  const other = await browser.newContext({ baseURL: origin })
  try {
    const { email, password } = owner
    expect(
      (
        await other.request.post('/api/v1/auth/login', { headers, data: { email, password } })
      ).status(),
    ).toBe(200)
    lab.advanceReview(email)
    await click('刷新状态')
    await expect(dialog).toContainText('请完成换绑复核')
    const code = await verify('review')
    await expect(field('一次性恢复码')).toHaveCount(0)
    await noOverflow(dialog)
    await field('新邮箱验证码').fill(code)
    await dialog.getByRole('checkbox').check()
    await click('确认换绑并退出')
    await expect(page.getByRole('status')).toContainText('辅助邮箱已换绑')
    for (const client of [page.request, other.request])
      expect((await client.get('/api/v1/auth/me', { headers })).status()).toBe(401)
    await expect
      .poll(() => lab.notices(email, 'auxiliary_changed'))
      .toEqual([owner.auxiliary_email, destination].sort())
  } finally {
    await other.close()
  }
})

test('lost final receipt checks the login once without repeating the change', async ({ page }) => {
  const { owner, dialog, verify, click, field } = await applyChange(page)
  lab.advanceReview(owner.email)
  await click('刷新状态')
  await expect(dialog).toContainText('请完成换绑复核')
  const code = await verify('review')
  let attempts = 0
  await page.route('**/api/v1/account/auxiliary/confirm', async (route) => {
    ++attempts
    const reply = await route.fetch({ maxRetries: 0 })
    expect(reply.status()).toBe(204)
    await route.abort('failed')
  })
  await field('新邮箱验证码').fill(code)
  await dialog.getByRole('checkbox').check()
  await click('确认换绑并退出')
  await expect(page.getByRole('alert')).toContainText('无法确认换绑结果')
  expect(attempts).toBe(1)
  expect((await page.request.get('/api/v1/auth/me', { headers })).status()).toBe(401)
})
