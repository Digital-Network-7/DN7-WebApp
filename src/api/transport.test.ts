import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { download, grant, ids, target } from '../../tests/file-helpers'
import { account, apiPath, pair, sample } from '../../tests/hostkeys'
import { readAgents } from '../agent/client'
import { decide, readKey } from '../hostkeys/api'
import { Gateway } from '../terminal/gateway'
import { policy } from '../terminal/wire'
import { dataRequest, intent, TransferApi } from '../transfer/api'
import { allowedOrigins } from '../transfer/wire'
import { authenticate, me, registrationEnabled } from './client'
import { fetchApi } from './transport'
import { ProtocolFault } from './wire'

const app = 'https://app.dn7.cn'
const api = 'https://api.dn7.cn'
const http = vi.fn<typeof fetch>()
const signal = new AbortController().signal
const csrf = account.csrf_token
beforeEach(() => {
  vi.stubEnv('VITE_DN7_API_ORIGIN', api)
  vi.stubGlobal('location', new URL(app))
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('pins all credentialed clients to the API and keeps the file ticket separate', async () => {
  const trusted = sample('trusted', 8)
  const session = () => Response.json(account)
  const file = { ...ids, operation: 'download' as const, path: 'new' }
  const op = intent(target, file)
  const ticket = grant('download')
  http
    .mockResolvedValueOnce(session())
    .mockResolvedValueOnce(session())
    .mockResolvedValueOnce(Response.json(trusted, { headers: { ETag: '"8"' } }))
    .mockResolvedValueOnce(session())
    .mockResolvedValueOnce(Response.json({ enabled: true, items: [] }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json(ticket, { status: 201 }))
    .mockResolvedValueOnce(download())
  await authenticate('login', account.user.email, 'password-in-body')
  await decide(account, pair, sample(), 'confirm', signal)
  await readAgents(signal)
  await new Gateway(csrf, vi.fn()).capabilities(signal)
  const issued = await new TransferApi(csrf, vi.fn()).issue(op)
  await dataRequest(target, file, issued, signal)

  const calls = http.mock.calls
  const base = api + '/api/v1/'
  expect(calls.map(([url]) => url)).toEqual([
    base + 'auth/login',
    base + 'auth/me',
    api + apiPath,
    base + 'auth/me',
    base + 'agent/devices',
    base + 'sessions/capabilities',
    base + 'transfers',
    ticket.relay_url,
  ])
  for (const [, init] of calls.slice(0, -1)) {
    expect(init).toMatchObject({
      credentials: 'include',
      mode: 'cors',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'strict-origin',
    })
    expect(new Headers(init?.headers).has('Authorization')).toBe(false)
  }
  const headers = (i: number) => new Headers(calls[i]![1]?.headers)
  expect(headers(2).get('If-Match')).toBe('"7"')
  expect(headers(2).get('X-CSRF-Token')).toBe(csrf)
  expect(headers(6).get('Idempotency-Key')).toBe(op.key)
  expect(headers(6).get('X-CSRF-Token')).toBe(csrf)
  expect(calls[7]![1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(headers(7).get('Authorization')).toBe('Bearer ' + ticket.ticket)
  expect(headers(7).has('X-CSRF-Token')).toBe(false)
})

it('closes public registration in the direct build and preserves local registration', async () => {
  expect(registrationEnabled()).toBe(false)
  await expect(authenticate('register', account.user.email, 'secret')).rejects.toMatchObject({
    code: 'registration_closed',
  })
  expect(http).not.toHaveBeenCalled()
  vi.stubEnv('VITE_DN7_API_ORIGIN', undefined)
  vi.stubGlobal('location', new URL('http://localhost:5173'))
  http.mockResolvedValueOnce(Response.json(account))
  expect(registrationEnabled()).toBe(true)
  await authenticate('register', account.user.email, 'test-only-value')
  expect(http.mock.calls[0]?.[0]).toBe('/api/v1/auth/register')
})

it('rejects a missing CORS-exposed ETag and redirected responses', async () => {
  const redirected = Response.json(account)
  Object.defineProperty(redirected, 'redirected', { value: true })
  http.mockResolvedValueOnce(Response.json(sample())).mockResolvedValueOnce(redirected)
  await expect(readKey(account, pair, signal)).rejects.toMatchObject({ code: 'invalid_response' })
  await expect(me()).rejects.toMatchObject({ code: 'invalid_response' })
})

it.each([
  [app, undefined],
  [app, 'https://api.dn7.cn/'],
  [app, 'https://api.dn7.cn.attacker.invalid'],
  [app, 'https://relay.dn7.cn'],
  ['http://app.dn7.cn', api],
  ['https://app.dn7.cn:8443', api],
  ['https://app.dn7.cn.attacker.invalid', api],
  ['http://localhost:5173', api],
])('rejects credentials from %s to %s before fetch', async (page, configured) => {
  vi.stubEnv('VITE_DN7_API_ORIGIN', configured)
  vi.stubGlobal('location', new URL(page!))
  await expect(authenticate('login', account.user.email, 'secret')).rejects.toThrow()
  expect(http).not.toHaveBeenCalled()
})

it.each(['https://evil.invalid', '//evil.invalid', '../x', '%2e%2e/x', 'x\\y', 'x#y'])(
  'rejects non-route %s before fetch',
  async (path) => {
    await expect(fetchApi(path, {})).rejects.toThrow(ProtocolFault)
    expect(http).not.toHaveBeenCalled()
  },
)

it.each(['api.dn7.cn', 'api.dn7.cn:8443', 'app.dn7.cn'])(
  'excludes session hosts from both relay allowlists even on another port (%s)',
  (host) => {
    expect(() => policy('wss://' + host + '/ws/v1/terminal', 'app.dn7.cn')).toThrow(ProtocolFault)
    expect(() => allowedOrigins('https://' + host, 'app.dn7.cn')).toThrow(ProtocolFault)
  },
)

it('allows the exact directory selectors on GET only', async () => {
  for (const [path, method] of [
    ['agent/devices?from=bad', 'GET'],
    ['agent/devices?after=devices', 'GET'],
    ['agent/devices?online=1', 'POST'],
    ['agent/routes?online=0', 'GET'],
    ['devices?online=1', 'GET'],
    ['agent/routes?online=1&after=test', 'GET'],
    ['agent/devices?from=00000000-0000-4000-8000-000000000123', 'PUT'],
  ])
    await expect(fetchApi(path!, { method })).rejects.toThrow(ProtocolFault)
  expect(http).not.toHaveBeenCalled()
})
