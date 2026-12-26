import { afterEach, expect, it, vi } from 'vitest'
import {
  days,
  detail,
  protection,
  recovery,
  page,
  overview,
  matchesFolder,
  type Summary,
} from './schema'
import { mailApi } from './api'

const id = '37bc4913-9448-4601-b555-f8ff3104a0ad'
const auth = {
  user: { id, email: 'reader@dn7.cn', plan: 'free' as const },
  csrf_token: 'current-token',
}
const row: Summary = {
  id,
  subject: 'System',
  sender: 'user@example.invalid',
  arrived_at: 1900000000,
  size: 40,
  attachment_count: 0,
  read: false,
  starred: true,
  folder: 'inbox',
  revision: 2,
}
const box = {
  state: 'active',
  address: auth.user.email,
  address_revision: 1,
  used_bytes: 2000,
  quota_bytes: 1000,
  unread: 1,
  observed_at: 1900000000,
  unlocked_until: 1900000600,
}
const api = () => mailApi(auth, new AbortController().signal)
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('requires a confirmed independent authenticator before accepting an unlock', () => {
  const status = {
    authenticator: true,
    recovery_confirmed: true,
    remaining_codes: 10,
    observed_at: 1900000000,
    unlocked_until: 1900000600,
  }
  expect(protection.parse(status)).toEqual(status)
  for (const change of [
    { authenticator: false },
    { recovery_confirmed: false },
    { remaining_codes: 11 },
    { unlocked_until: 1900000000 },
    { unlocked_until: 1900000601 },
    { extra: 'data' },
  ])
    expect(protection.safeParse({ ...status, ...change }).success).toBe(false)
  expect(overview.safeParse(box).success).toBe(true)
  expect(overview.safeParse({ ...box, unlocked_until: box.observed_at + 601 }).success).toBe(false)
})
it('accepts only ten distinct codes with a separate confirmation', () => {
  const batch = {
    batch_id: id,
    codes: [...'ABCDEFGHIJ'].map((c) => c.repeat(26)),
    confirmation: 'A'.repeat(16),
    expires_at: 1000,
  }
  expect(recovery.safeParse(batch).success).toBe(true)
  for (const change of [
    { codes: new Array(10).fill('B'.repeat(26)) },
    { codes: batch.codes.slice(1) },
    { confirmation: 'wrong' },
    { code: 'A'.repeat(26) },
  ])
    expect(recovery.safeParse({ ...batch, ...change }).success).toBe(false)
})
it('keeps special folders out of aggregate views', () => {
  for (const folder of ['spam', 'trash'] as const) {
    const item = { ...row, folder }
    for (const aggregate of ['all', 'starred', 'unread'] as const)
      expect(matchesFolder(item, aggregate)).toBe(false)
    expect(matchesFolder(item, folder)).toBe(true)
  }
  expect(matchesFolder({ ...row, folder: 'archive' }, 'all')).toBe(true)
  expect(matchesFolder({ ...row, read: true }, 'unread')).toBe(false)
})
it('checks page cursor and date boundaries and rejects repeated messages', () => {
  const filter = {
    folder: 'inbox' as const,
    query: '',
    since: row.arrived_at,
    until: row.arrived_at + 1,
  }
  const values = { items: [row], next_cursor: null }
  expect(page(filter).parse(values)).toEqual(values)
  expect(page({ ...filter, after: row.id }).safeParse(values).success).toBe(false)
  expect(page({ ...filter, until: row.arrived_at }).safeParse(values).success).toBe(false)
  for (const change of [
    { items: [row, row] },
    { next_cursor: id },
    { items: [{ ...row, folder: 'trash' }] },
    { items: [{ ...row, revision: 0 }] },
  ])
    expect(page(filter).safeParse({ ...values, ...change }).success).toBe(false)
})
it('preserves historical BOMs for listing, detail and raw UTF-8 accounting', () => {
  const subject = '\ufeff 主题 \ufeff'
  const filename = '\ufeff 文件 \ufeff'
  const text = '正文'
  const size = new TextEncoder().encode(row.sender + subject + filename + text).length + 2
  const message = { ...row, subject, size, attachment_count: 1 }
  const attachment = { filename, size: 2, state: 'quarantined' }
  const values = { message, attachments: [attachment], text, parts: 1 }
  const listing = { items: [message], next_cursor: null }
  expect(page({ folder: 'inbox', query: '' }).parse(listing)).toEqual(listing)
  expect(detail.parse(values)).toEqual(values)
  expect(detail.safeParse({ ...values, message: { ...message, size: size - 1 } }).success).toBe(
    false,
  )
  for (const bad of [
    ' sender@example.invalid',
    '\ufeffuser@example.invalid',
    'user@example.invalid\ufeff',
  ]) {
    expect(
      detail.safeParse({ ...values, message: { ...message, sender: bad, size: 2048 } }).success,
    ).toBe(false)
  }
})
it('rejects unsafe labels and raw lengths while allowing legacy BOM-only metadata', () => {
  const validate = (subject: string, filename: string) =>
    detail.safeParse({
      message: { ...row, subject, size: 2048, attachment_count: 1 },
      attachments: [{ filename, size: 1, state: 'quarantined' }],
      text: 'x',
      parts: 1,
    }).success
  for (const label of ['\ufeff', '\ufeff.\ufeff', '\ufeff .. \ufeff', '\ufeff x \ufeff'])
    expect(validate(label, label)).toBe(true)
  for (const label of [
    ' x',
    'x\u00a0',
    '\u3000x',
    'x\u202e',
    'x\u2067',
    '\t\ufeff',
    '\ufeff\0',
    '\ud800',
  ]) {
    expect(validate(label, 'file')).toBe(false)
    expect(validate('subject', label)).toBe(false)
  }
  for (const filename of [
    '',
    '.',
    '..',
    '\ufeff../file',
    'folder\\x\ufeff',
    '\ufeff' + 'x'.repeat(180),
  ])
    expect(validate('subject', filename)).toBe(false)
  expect(validate('\ufeff' + 'x'.repeat(509), 'file')).toBe(true)
  expect(validate('\ufeff' + 'x'.repeat(510), 'file')).toBe(false)
})
it('renders literal text only and accepts quarantined metadata only', () => {
  const attachment = { filename: 'file', size: 2, state: 'quarantined' }
  const values = {
    message: { ...row, attachment_count: 1, size: 150 },
    text: '<p>message</p>',
    parts: 1,
    attachments: [attachment],
  }
  expect(detail.parse(values)).toEqual(values)
  for (const change of [
    { attachments: [] },
    { parts: 2 },
    { text: '\0' },
    { text: 'a'.repeat(65537) },
    { message: { ...row, subject: '\u202e', attachment_count: 1 } },
  ])
    expect(detail.safeParse({ ...values, ...change }).success).toBe(false)
  for (const change of [
    { filename: '../outside' },
    { filename: 'a\\b' },
    { size: 300 },
    { state: 'clean' },
    { url: 'https://outside.invalid/' },
  ])
    expect(
      detail.safeParse({ ...values, attachments: [{ ...attachment, ...change }] }).success,
    ).toBe(false)
})
it('searches through the end of the selected local calendar day', () => {
  expect(days('2028-02-29', '2028-02-29')).toEqual({
    since: +new Date(2028, 1, 29) / 1000,
    until: +new Date(2028, 2, 1) / 1000,
  })
  expect(days('2028-02-29', '2028-02-28')).toBeNull()
  expect(days('2027-02-29', '')).toBeNull()
  expect(days('Invalid', '')).toBeNull()
})
it('never sends local mail credentials to the hosted API', async () => {
  vi.stubEnv('VITE_DN7_API_ORIGIN', 'https://api.dn7.cn')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(api().begin('unused')).rejects.toMatchObject({ code: 'inbox_unavailable' })
  expect(fetch).not.toHaveBeenCalled()
})
it('rejects an old tab or a mismatched address before displaying mail', async () => {
  for (const [user, code] of [
    [{ ...auth, csrf_token: 'other' }, 'session_changed'],
    [{ ...auth, user: { ...auth.user, email: 'new@dn7.cn' } }, 'address_changed'],
  ] as const) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(Response.json(box)).mockResolvedValueOnce(Response.json(user)),
    )
    await expect(api().overview()).rejects.toMatchObject({ code })
  }
})
it('sends an exact revision and CSRF token and does not accept a different mutation', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...row, revision: 3, starred: false }))
    .mockResolvedValueOnce(Response.json(auth))
  vi.stubGlobal('fetch', fetch)
  await expect(api().update(row, { action: 'read', value: true })).rejects.toMatchObject({
    code: 'invalid_response',
  })
  const [, options] = fetch.mock.calls[0]!
  expect(options.headers.get('If-Match')).toBe('"2"')
  expect(options.headers.get('X-CSRF-Token')).toBe(auth.csrf_token)
  expect(options.method).toBe('PUT')
})
it('accepts removal decisions only at the expected step and binds lookups to the same operation', async () => {
  const target = {
    message_id: id,
    operation_id: 'fb86d4cc-67c0-409f-b6f3-0dff2be02bad',
    revision: 2,
  }
  const prepared = { ...target, expires_at: 1900000090, state: 'prepared' }
  const committed = { ...prepared, state: 'committed' }
  const fetch = vi.fn()
  for (const result of [committed, prepared, { ...committed, operation_id: id }, committed])
    fetch.mockResolvedValueOnce(Response.json(result)).mockResolvedValueOnce(Response.json(auth))
  vi.stubGlobal('fetch', fetch)
  await expect(
    api().prepare(target, { current_password: 'test', code: '123456' }),
  ).rejects.toMatchObject({ code: 'invalid_response' })
  await expect(api().commit(target)).rejects.toMatchObject({ code: 'invalid_response' })
  await expect(api().reconcile(target)).rejects.toMatchObject({ code: 'invalid_response' })
  await expect(api().reconcile(target)).resolves.toEqual(committed)
  for (const i of [4, 6]) {
    const [path, options] = fetch.mock.calls[i]!
    expect(path).toBe('/api/v1/mail/removals/' + target.operation_id)
    expect(options.method).toBe('GET')
    expect(options.body).toBeUndefined()
  }
})
it('refuses noncanonical IDs before constructing a path', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(api().open('../settings')).rejects.toMatchObject({ code: 'invalid_response' })
  expect(fetch).not.toHaveBeenCalled()
})

it.each([
  ['2018-11-04', '2018-11-04T03:00:00Z', 23],
  ['2018-11-05', '2018-11-05T02:00:00Z', 24],
  ['2019-02-16', '2019-02-16T02:00:00Z', 25],
] as const)('uses the actual midnight boundaries on %s in São Paulo', (date, iso, hours) => {
  vi.stubEnv('TZ', 'America/Sao_Paulo')
  const since = Date.parse(iso) / 1000
  const until = since + hours * 3600
  expect(days(date, date)).toEqual({ since, until })
  expect(days('', date)?.until).toBe(until)
})
