import { afterEach, expect, it, vi } from 'vitest'
import { loadAuxiliary, startAuxiliary, submitAuxiliary, cancelAuxiliary } from './auxiliary'
import { secondsLeft } from './verified'
const session = {
  user: { id: '3f701315-ffb5-4d03-bdb3-0cc839b8a7ea', email: 'oak@dn7.cn', plan: 'free' as const },
  csrf_token: 'temporary-csrf',
}
const accepted = {
  request_id: 'df82f0f0-475b-4d07-8d84-1b9dee823ca4',
  created_at: 90,
  stage: 'notifying',
  review_at: null,
  expires_at: 86490,
}
const profile = { account: session.user.email, observed_at: 100, eligible: true, pending: accepted }
const waiting = { ...accepted, stage: 'waiting', review_at: 259300, expires_at: 345700 }
const review = { ...waiting, stage: 'review' }
const input = {
  new_email: 'new@example.invalid',
  current_password: 'example lab password',
  authenticator_code: '002340',
}
const challenge_id = 'ea744c58-2ef3-4184-993b-d063d42e92ca'
const recovery = 'A'.repeat(26)
const current = () => Response.json(session)
const empty = () => new Response(null, { status: 204 })
const challenge = (ttl = 300) =>
  Response.json({ challenge_id, observed_at: 300000, expires_at: 300000 + ttl }, { status: 201 })
function mock(...replies: Response[]) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
    const next = replies.shift()
    if (!next) throw Error('unplanned request')
    return next
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it('only accepts internally consistent account states, even with the last recovery code spent', async () => {
  for (const value of [
    profile,
    { ...profile, pending: waiting, eligible: false },
    { ...profile, pending: review, observed_at: 259300, eligible: false },
    { ...profile, pending: null },
  ]) {
    mock(Response.json(value), current())
    expect(await loadAuxiliary(session)).toEqual(value)
  }
  for (const value of [
    { ...profile, account: 'someone@dn7.cn' },
    { ...profile, destination: input.new_email },
    { ...profile, observed_at: 89 },
    { ...profile, observed_at: 86490 },
    { ...profile, pending: review },
    { ...profile, pending: waiting, observed_at: 259300 },
    { ...profile, pending: { ...waiting, expires_at: 345701 } },
    { ...profile, pending: { ...accepted, review_at: 259300 } },
    { ...profile, pending: { ...waiting, review_at: 259289, expires_at: 345689 } },
    { ...profile, pending: { ...accepted, expires_at: 86489 } },
  ]) {
    mock(Response.json(value), current())
    await expect(loadAuxiliary(session)).rejects.toMatchObject({ code: 'invalid_response' })
  }
})
it('keeps old and new address proof out of subsequent requests and checks the logged-in identity', async () => {
  const fetch = mock(
    current(),
    challenge(),
    current(),
    Response.json(profile, { status: 202 }),
    current(),
    empty(),
    current(),
    challenge(),
    current(),
    empty(),
  )
  const first = await startAuxiliary(session, input, null)
  expect(await submitAuxiliary(session, first, '000543', recovery)).toEqual(profile)
  await cancelAuxiliary(session, accepted.request_id)
  const final = await startAuxiliary(session, input, review.request_id)
  expect(await submitAuxiliary(session, final, '000111')).toBeUndefined()
  const writes = fetch.mock.calls.filter(([, init]) => init.method === 'POST')
  expect(writes.map(([url]) => String(url).split('/').at(-1))).toEqual([
    'start',
    'request',
    'cancel',
    'review',
    'confirm',
  ])
  for (const [, init] of writes)
    expect(new Headers(init.headers).get('x-csrf-token')).toBe(session.csrf_token)
  expect(writes.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
    { ...input, confirm: true },
    { challenge_id, recovery_code: recovery, email_code: '000543', confirm: true },
    { request_id: accepted.request_id, confirm: true },
    { ...input, request_id: accepted.request_id, confirm: true },
    { request_id: accepted.request_id, challenge_id, email_code: '000111', confirm: true },
  ])
})
it('does not send a stale challenge, a downgraded factor or a request to the public API', async () => {
  vi.useFakeTimers()
  const fetch = mock(current(), challenge(), Response.json({ ...session, csrf_token: 'another' }))
  const first = await startAuxiliary(session, input, null)
  for (const wrong of ['', '9'.repeat(26), 'A'.repeat(25)]) {
    await expect(submitAuxiliary(session, first, '012359', wrong)).rejects.toMatchObject({
      code: 'invalid_input',
    })
  }
  await expect(submitAuxiliary(session, first, '012359', recovery)).rejects.toMatchObject({
    status: 401,
  })
  vi.advanceTimersByTime(299000)
  expect(secondsLeft(first)).toBe(0)
  await expect(submitAuxiliary(session, first, '012359', recovery)).rejects.toMatchObject({
    code: 'proof_expired',
  })
  vi.setSystemTime(first.started.wall - 500)
  expect(secondsLeft(first)).toBe(0)
  await expect(
    startAuxiliary(session, { ...input, new_email: 'x@y.dn7.cn' }, null),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  vi.stubEnv('VITE_DN7_API_ORIGIN', 'https://api.dn7.cn')
  await expect(startAuxiliary(session, input, null)).rejects.toMatchObject({
    code: 'registration_closed',
  })
  expect(fetch).toHaveBeenCalledTimes(3)
})
it('rejects an overlong proof, a false acknowledgement and an empty challenge', async () => {
  for (const ttl of [301, 0]) {
    mock(current(), challenge(ttl))
    await expect(startAuxiliary(session, input, null)).rejects.toMatchObject({
      code: 'invalid_response',
    })
  }
  const fetch = mock(
    current(),
    challenge(),
    current(),
    Response.json({ ...profile, pending: null }, { status: 202 }),
  )
  const first = await startAuxiliary(session, input, null)
  await expect(submitAuxiliary(session, first, '123456', recovery)).rejects.toMatchObject({
    code: 'invalid_response',
  })
  expect(fetch).toHaveBeenCalledTimes(4)
})
