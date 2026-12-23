import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { profile } from '../../tests/account-fixtures'
import { login, logins } from '../../tests/login-fixtures'
import {
  appendLogins,
  changeLogin,
  invalid,
  labels,
  loginPage,
  loginTime,
  readLogins,
  type Command,
} from './logins'

const first = logins(25, 1, true)
const previous = login(1)
const next = login(2)
const http = vi.fn<typeof fetch>()
const signal = () => new AbortController().signal
beforeEach(() => vi.stubGlobal('fetch', http))
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
})

it('requires canonical redacted logins, a separate current login and an exact 24-hour lifetime', () => {
  expect(loginPage.parse(logins(0))).toEqual(logins(0))
  expect(loginPage.parse(first)).toEqual(first)
  for (const mutation of [
    { id: previous.id.toUpperCase() },
    { id: '../other' },
    { platform: 'unix' },
    { browser: 'arbitrary' },
    { issued_at: 0 },
    { issued_at: 1.2 },
    { expires_at: Number.MAX_SAFE_INTEGER + 1 },
    { expires_at: previous.expires_at + 1 },
    { user_agent: 'no' },
  ]) {
    expect(
      loginPage.safeParse({
        ...first,
        current: { ...previous, ...mutation },
        others: [],
        next_cursor: null,
      }).success,
    ).toBe(false)
  }
  expect(loginTime(1)).toBe('1970-01-01 00:00:01 UTC')
  expect(loginTime(Number.MAX_SAFE_INTEGER)).toContain('9007199254740991')
})
it('checks page size, cursor, uniqueness and order including ties', () => {
  const tied = login(2, previous.issued_at)
  expect(loginPage.safeParse({ ...logins(), others: [previous, tied] }).success).toBe(true)
  for (const item of [
    logins(26),
    logins(24, 1, true),
    { ...first, next_cursor: previous.id },
    { ...first, current: undefined },
    { ...first, next_cursor: undefined },
    { ...first, current: previous },
    { ...first, extra: null },
    ...[
      [previous, previous],
      [next, previous],
      [tied, previous],
    ].map((others) => ({ ...logins(), others })),
  ]) {
    expect(loginPage.safeParse(item).success).toBe(false)
  }
})
it('rejects a cursor crossing an account, login version, duplicate or ordering boundary', () => {
  expect(appendLogins(first, logins(5, 26))).toEqual(logins(30))
  const page = logins(1, 26)
  for (const changed of [
    { ...page, current: login(99) },
    { ...page, current: { ...first.current, browser: 'other' as const } },
    { ...page, others: [{ ...login(26), id: previous.id }] },
    { ...page, others: [login(70, previous.issued_at)] },
  ]) {
    expect(() => appendLogins(first, changed)).toThrow()
  }
  expect(() => appendLogins(logins(), page)).toThrow()
})
it('extends short identifiers only when required to distinguish client labels', () => {
  const other = { ...previous, id: previous.id.replace('897f', '898f') }
  const values = labels({ ...logins(), others: [previous, other, next] })
  expect(values.get(next.id)).toHaveLength(8)
  expect(values.get(previous.id)).not.toBe(values.get(other.id))
  expect(values.get(previous.id)).toHaveLength(12)
})
it('checks the same browser session on every page and never leaks CSRF in a read', async () => {
  http
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json(logins(2, 26)))
    .mockResolvedValueOnce(Response.json({ ...profile, csrf_token: 'rotated' }))
  const page = await readLogins(profile, signal())
  await expect(readLogins(profile, signal(), page)).rejects.toMatchObject({ status: 401 })
  expect(http.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/account/logins',
    '/api/v1/auth/me',
    '/api/v1/account/logins?after=' + first.next_cursor,
    '/api/v1/auth/me',
  ])
  for (const [, init] of http.mock.calls) {
    expect(init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      mode: 'same-origin',
      cache: 'no-store',
      credentials: 'same-origin',
    })
    expect(new Headers(init?.headers).has('X-CSRF-Token')).toBe(false)
  }
})
it('rejects duplicate fields, exponential timestamps and malformed pages without issuing another request', async () => {
  const text = JSON.stringify(first)
  for (const body of [
    text.replace('"current":', '"current":null,"current":'),
    text.replace('1800000000', '18e8'),
    text.padEnd(18000),
  ]) {
    http.mockResolvedValueOnce(
      new Response(body, { headers: { 'Content-Type': 'application/json' } }),
    )
    await expect(readLogins(profile, signal())).rejects.toMatchObject({ code: 'invalid_response' })
  }
  expect(http).toHaveBeenCalledTimes(3)
})
const current = '  序列 + abc  '
const fresh = '密'.repeat(42) + 'ab'
const command = (next: string, repeat = next): Command => ({
  action: 'password',
  current,
  next,
  repeat,
})
it('validates exact UTF-8 byte counts and literal equality without normalization', () => {
  for (const value of ['abc', '汉'.repeat(43), 'abc'.repeat(44)])
    expect(invalid(command(value))).toBe('new_length')
  for (const value of ['a'.repeat(12), '汉'.repeat(4), fresh, ' '.repeat(12), current + ' '])
    expect(invalid(command(value))).toBeUndefined()
  expect(invalid(command(current))).toBe('same_password')
  expect(invalid(command(fresh, 'other'))).toBe('password_mismatch')
  expect(invalid({ action: 'others', current: 'short' })).toBe('current_length')
})
it('prevents current, unknown or malformed login deletion before network access', async () => {
  for (const id of [first.current.id, login(80).id, '../password']) {
    await expect(
      changeLogin(profile, first, { action: 'one', id }, signal()),
    ).rejects.toMatchObject({ code: 'invalid_input' })
  }
  expect(http).not.toHaveBeenCalled()
})
it('sends only the required mutation fields and never sets If-Match', async () => {
  const cases: Array<[Command, string, string, unknown]> = [
    [{ action: 'one', id: previous.id }, 'DELETE', 'logins/' + previous.id, undefined],
    [{ action: 'others', current }, 'POST', 'logins/revoke-others', { current_password: current }],
    [command(fresh), 'PUT', 'password', { current_password: current, new_password: fresh }],
  ]
  for (const [action, method, path, payload] of cases) {
    http
      .mockResolvedValueOnce(Response.json(profile))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await changeLogin(profile, first, action, signal())
    const [url, init] = http.mock.calls.at(-1)!
    expect(url).toBe('/api/v1/account/' + path)
    expect(init?.method).toBe(method)
    expect(init?.body === JSON.stringify(payload)).toBe(true)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-CSRF-Token')).toBe(profile.csrf_token)
    expect(headers.has('If-Match')).toBe(false)
    expect(headers.has('Content-Type')).toBe(payload !== undefined)
  }
})
it('does not attempt a write after session change, failed preflight or unmount', async () => {
  http
    .mockResolvedValueOnce(Response.json({ ...profile, csrf_token: 'rotated' }))
    .mockRejectedValueOnce(new Error())
  await expect(changeLogin(profile, first, command(fresh), signal())).rejects.toMatchObject({
    status: 401,
  })
  await expect(changeLogin(profile, first, command(fresh), signal())).rejects.toMatchObject({
    code: 'preflight_failed',
  })
  const controller = new AbortController()
  http.mockImplementationOnce(async () => {
    controller.abort()
    return Response.json(profile)
  })
  await expect(changeLogin(profile, first, command(fresh), controller.signal)).rejects.toThrow()
  expect(http.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
})
it('does not retry an ambiguous write or interpret 200 as a confirmed password change', async () => {
  http
    .mockResolvedValueOnce(Response.json(profile))
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({}))
  await expect(changeLogin(profile, first, command(fresh), signal())).rejects.toMatchObject({
    code: 'network',
  })
  await expect(changeLogin(profile, first, command(fresh), signal())).rejects.toMatchObject({
    code: 'invalid_response',
  })
  expect(http).toHaveBeenCalledTimes(4)
})
