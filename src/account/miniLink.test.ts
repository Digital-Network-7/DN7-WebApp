import { afterEach, expect, it, vi } from 'vitest'
import { loadLink, startLink, completeLink, cancelLink, left, normalizeCode } from './miniLink'
const session = {
  user: { id: '3f701315-ffb5-4d03-bdb3-0cc839b8a7ea', email: 'oak@dn7.cn', plan: 'free' as const },
  csrf_token: 'csrf-token',
}
const reply = {
  account: session.user.email,
  linked: false,
  method: 'email' as const,
  link_code: 'CDEF2345',
  challenge_id: 'df82f0f0-475b-4d07-8d84-1b9dee823ca4',
  observed_at: 3000,
  expires_at: 3120,
}
const status = { account: reply.account, linked: false, method: reply.method }
const current_password = 'two words from a temporary fixture'
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

function mock(...replies: Response[]) {
  const fetch = vi.fn<(path: string, options: RequestInit) => Promise<Response>>(async () => {
    const next = replies.shift()
    if (!next) throw Error('No further requests permitted')
    return next
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const started = (patch: object = {}) => Response.json({ ...reply, ...patch }, { status: 201 })
const ready = () => Response.json(session)
const noContent = () => new Response(null, { status: 204 })
it('bounds attempts by both clocks and never sends late or repeated writes', async () => {
  vi.useFakeTimers()
  const fetch = mock(ready(), started(), ready(), noContent())
  const attempt = await startLink(session, current_password)
  expect(left(attempt)).toBe(119)
  vi.advanceTimersByTime(119000)
  expect(left(attempt)).toBe(0)
  await expect(completeLink(session, attempt, 'XYZA5432', '000312')).rejects.toMatchObject({
    code: 'link_expired',
  })
  expect(fetch).toHaveBeenCalledTimes(2)
  vi.setSystemTime(attempt.started.wall - 50)
  expect(left(attempt)).toBe(0)
})
it('receives no access credentials, validates the same address and never downgrades the response shape', async () => {
  for (const patch of [
    { proof: 'no' },
    { method: 'password' },
    { account: 'a@external.invalid' },
    { account: 'pine@dn7.cn' },
    { linked: true },
    { expires_at: 3000 },
    { expires_at: 3121 },
    { link_code: 'CDEF1111' },
    { challenge_id: 'x' },
  ]) {
    const fetch = mock(ready(), started(patch))
    await expect(startLink(session, current_password)).rejects.toMatchObject({
      code: 'invalid_response',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  }
  mock(Response.json({ ...status, account: 'pine@dn7.cn' }), ready())
  await expect(loadLink(session)).rejects.toMatchObject({ code: 'invalid_response' })
  const dirty = '{"linked":true,"linked":false,"account":"oak@dn7.cn","method":"email"}'
  mock(new Response(dirty, { headers: { 'content-type': 'application/json' } }), ready())
  await expect(loadLink(session)).rejects.toMatchObject({ code: 'invalid_response' })
})
it('cannot send secrets after a login changes or to the hosted API', async () => {
  const fetch = mock(Response.json({ ...session, csrf_token: 'other' }))
  await expect(startLink(session, current_password)).rejects.toMatchObject({ status: 401 })
  vi.stubEnv('VITE_DN7_API_ORIGIN', 'https://api.dn7.cn')
  await expect(loadLink(session)).rejects.toMatchObject({ code: 'registration_closed' })
  await expect(startLink(session, current_password)).rejects.toMatchObject({
    code: 'registration_closed',
  })
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('separates both user codes and posts only the minimal confirmed payload once', async () => {
  expect(normalizeCode('aCdE2345')).toBe('ACDE2345')
  for (const code of ['ABCD1234', 'KBCD2345', 'ABCDE AB', 'ABCDE23', '12345678', 'ñabcdefG'])
    expect(normalizeCode(code)).toBeNull()
  const fetch = mock(
    ready(),
    started({ method: 'authenticator' }),
    ready(),
    noContent(),
    noContent(),
  )
  const attempt = await startLink(session, current_password)
  expect(attempt.method).toBe('authenticator')
  await expect(completeLink(session, attempt, 'ABCDE0A1', '123456')).rejects.toMatchObject({
    code: 'invalid_input',
  })
  await completeLink(session, attempt, 'ABCD2345', '000345')
  await cancelLink(session, attempt.challenge_id)
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/auth/me',
    '/api/v1/account/mini/start',
    '/api/v1/auth/me',
    '/api/v1/account/mini/confirm',
    '/api/v1/account/mini/cancel',
  ])
  for (const i of [1, 3, 4]) {
    const options = fetch.mock.calls[i]![1]
    expect(new Headers(options.headers).get('X-CSRF-Token')).toBe(session.csrf_token)
    expect(options.method).toBe('POST')
    expect(options.cache).toBe('no-store')
  }
  expect(JSON.parse(String(fetch.mock.calls[3]![1].body))).toEqual({
    challenge_id: reply.challenge_id,
    approval_code: 'ABCD2345',
    factor_code: '000345',
    confirm: true,
  })
  expect(JSON.parse(String(fetch.mock.calls[4]![1].body))).toEqual({
    challenge_id: reply.challenge_id,
  })
})
