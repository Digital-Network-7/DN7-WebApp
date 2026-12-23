import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { account, apiPath, host, missing, oldHost, pair, sample } from '../../tests/hostkeys'
import { decide, readKey } from './api'

const http = vi.fn<typeof fetch>()
const signal = () => new AbortController().signal
const get = () => readKey(account, pair, signal())
const submit = () => decide(account, pair, sample('changed'), 'confirm', signal())
const session = () => Response.json(account)
const reply = (item: ReturnType<typeof sample>) =>
  Response.json(item, { headers: { ETag: '"' + item.version + '"' } })
const raw = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'application/json', ETag: '"7"' } })
const calls = () => http.mock.calls.filter(([, o]) => o?.method === 'PUT')
beforeEach(() => {
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
})
it('checks the session for a policy and for an explicit absence', async () => {
  http.mockResolvedValueOnce(reply(sample())).mockResolvedValueOnce(session())
  expect(await get()).toEqual(sample())
  expect(http.mock.calls[0]![0]).toBe(apiPath)
  expect(http.mock.calls[0]![1]).toMatchObject({
    method: 'GET',
    credentials: 'same-origin',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
  })
  http
    .mockResolvedValueOnce(Response.json(missing, { status: 404 }))
    .mockResolvedValueOnce(session())
  expect(await get()).toBeNull()
  for (const [path, options] of http.mock.calls) {
    expect([apiPath, '/api/v1/auth/me']).toContain(path)
    expect(new Headers(options?.headers).has('X-CSRF-Token')).toBe(false)
  }
  expect(http).toHaveBeenCalledTimes(4)
})
it('never treats empty, malformed, oversized or ambiguous replies as a policy exemption', async () => {
  const value = JSON.stringify(sample())
  const error = JSON.stringify(missing)
  for (const reply of [
    new Response(null, { status: 404 }),
    new Response(error, { status: 404 }),
    raw('{"error":{"code":"invalid","code":"not_found"}}', 404),
    raw(error.padEnd(4097), 404),
    raw(error, 403),
    raw('{"error":{"code":"not_found","details":null}}', 404),
    Response.json(sample()),
    Response.json(sample(), { headers: { ETag: 'W/"7"' } }),
    Response.json(sample(), { headers: { ETag: '"8"' } }),
    raw(value, 201),
    raw(value.padEnd(4097)),
    raw(value.replace('"version":7', '"version":7.0')),
    raw(value.replace('"host":', '"ho\\u0073t":"other.invalid","host":')),
  ]) {
    http.mockResolvedValueOnce(reply)
    await expect(get()).rejects.toThrow()
  }
  http.mockResolvedValueOnce(raw(value.padEnd(4096))).mockResolvedValueOnce(session())
  expect(await get()).toEqual(sample())
})
it('does not accept an obsolete identity, a changed owner or a renewed session', async () => {
  http
    .mockResolvedValueOnce(reply({ ...sample(), target: { ...host, identity_version: 2 } }))
    .mockResolvedValueOnce(session())
  await expect(get()).rejects.toMatchObject({ code: 'version_conflict' })
  for (const other of [
    { ...account, user: { ...account.user, id: host.device_id } },
    { ...account, csrf_token: 'new-token' },
  ]) {
    http.mockResolvedValueOnce(reply(sample())).mockResolvedValueOnce(Response.json(other))
    await expect(get()).rejects.toMatchObject({ status: 401 })
    http.mockResolvedValueOnce(Response.json(other))
    await expect(submit()).rejects.toMatchObject({ status: 401 })
  }
  expect(calls()).toHaveLength(0)
})
it.each(['pending', 'changed', 'trusted', 'revoked'] as const)(
  'submits the exact reviewed %s target once with conditional revision and CSRF',
  async (state) => {
    const action = state === 'trusted' ? 'revoke' : 'confirm'
    const response = sample(action === 'revoke' ? 'revoked' : 'trusted', 8)
    http
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(reply(response))
      .mockResolvedValueOnce(session())
    expect(await decide(account, pair, sample(state), action, signal())).toEqual(response)
    expect(calls()).toHaveLength(1)
    const [url, options] = calls()[0]!
    expect(url).toBe(apiPath)
    expect(options).toMatchObject({
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      mode: 'same-origin',
    })
    const headers = new Headers(options!.headers)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(headers.get('X-CSRF-Token')).toBe(account.csrf_token)
    expect(headers.get('If-Match')).toBe('"7"')
    expect(JSON.parse(String(options!.body))).toEqual({ action, target: host })
  },
)
it('rejects illegal actions and stale selections before sending a request', async () => {
  await expect(decide(account, pair, sample('trusted'), 'confirm', signal())).rejects.toThrow()
  await expect(decide(account, pair, sample('revoked'), 'revoke', signal())).rejects.toThrow()
  await expect(
    decide(account, pair, { ...sample(), target: { ...host, port: 2222 } }, 'confirm', signal()),
  ).rejects.toThrow()
  await expect(
    decide(account, pair, sample('pending', Number.MAX_SAFE_INTEGER), 'confirm', signal()),
  ).rejects.toThrow()
  expect(http).not.toHaveBeenCalled()
})
it('discards a substituted or invalid acknowledgement and never replays the write', async () => {
  const valid = sample('trusted', 8)
  for (const response of [
    { ...valid, target: oldHost },
    sample('trusted', 7),
    sample('trusted', 9),
    sample('pending', 8),
    sample('revoked', 8),
  ]) {
    http
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(reply(response))
      .mockResolvedValueOnce(session())
    await expect(submit()).rejects.toMatchObject({ code: 'invalid_response' })
    expect(calls()).toHaveLength(1)
    http.mockClear()
  }
  http
    .mockResolvedValueOnce(session())
    .mockResolvedValueOnce(reply(valid))
    .mockResolvedValueOnce(Response.json({ ...account, csrf_token: 'changed-after-put' }))
  await expect(submit()).rejects.toMatchObject({ status: 401 })
  expect(calls()).toHaveLength(1)
})
it('does not send a decision if its scope disappears during preflight', async () => {
  const stop = new AbortController()
  http.mockImplementationOnce(async () => {
    stop.abort()
    return session()
  })
  await expect(decide(account, pair, sample(), 'confirm', stop.signal)).rejects.toThrow()
  expect(calls()).toHaveLength(0)
})
