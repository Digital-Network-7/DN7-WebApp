import { afterEach, expect, it, vi } from 'vitest'
import { example, measured, profile } from '../../tests/account-fixtures'
import { membership } from '../api/client'
import { decode, decodeList, decodeSnapshot, ProtocolFault } from '../api/wire'
import { consumed, membershipSchema, price, utc } from './membership'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const read = (value: unknown) => decodeSnapshot(JSON.stringify(value), membershipSchema)
it.each(['free', 'pro', 'ultra'] as const)(
  'receives %s without inventing missing metrics',
  (plan) => {
    const data = example(plan)
    expect(read(data)).toEqual(data)
    expect(read({ ...data, period: null })).toMatchObject({ period: null, usage: null })
    expect(
      read({
        ...data,
        plans: data.plans.map((tier) => ({ ...tier, monthly_high_speed_bytes: '0' })),
      }).plans[0]?.monthly_high_speed_bytes,
    ).toBe('0')
  },
)
it('allows nulls only for explicitly typed fields, leaving other contracts strict', () => {
  const text = JSON.stringify(measured())
  expect(decodeSnapshot(text, membershipSchema)).toEqual(measured())
  expect(() => decode(text, membershipSchema)).toThrow(ProtocolFault)
  expect(() => decodeList(text, membershipSchema)).toThrow(ProtocolFault)
  expect(() =>
    decodeSnapshot(text.replace('"revision":1', '"revision":2,"revision":1'), membershipSchema),
  ).toThrow()
  expect(() =>
    decodeSnapshot(text.replace('"revision":1', '"revision":1.0'), membershipSchema),
  ).toThrow()
  expect(() => read({ ...example(), plan: null })).toThrow()
})
it('rejects conflicting plans, invalid expiry and malformed calendar windows', () => {
  const v = measured()
  const [first, second, third] = v.plans
  for (const data of [
    { revision: 0 },
    { ends_at: null },
    { plan: 'unknown' },
    { plan: 'free' },
    { ends_at: v.starts_at },
    { plans: [first, second] },
    { plans: [first, first, third] },
    { plans: [first, second, { ...third, priority: 1 }] },
    { plans: [first, { ...second, monthly_fen: 1 }, third] },
    { plans: [first, second, { ...third, yearly_fen: -1 }] },
    { plans: [first, second, { ...third, overage_kbps: 0 }] },
    { plans: [first, second, { ...third, monthly_high_speed_bytes: '01' }] },
    { period: null },
    { period: { starts_at: v.starts_at + 1, ends_at: v.ends_at } },
    { period: { starts_at: v.starts_at, ends_at: v.ends_at! + 1 } },
    { usage: { ...v.usage, as_of: v.ends_at } },
    { usage: { ...v.usage, as_of: v.starts_at - 1 } },
    { usage: { ...v.usage, reserved_bytes: '-1' } },
    { usage: { ...v.usage, uploaded_bytes: '18446744073709551616' } },
  ]) {
    expect(() => read({ ...v, ...data })).toThrow(ProtocolFault)
  }
})
it('shows exact CNY prices, UTC times and high-speed use without reservations', () => {
  expect([0, 99, 990, 9900].map(price)).toEqual(['¥0', '¥0.99', '¥9.90', '¥99'])
  expect(utc(Date.UTC(2026, 1, 28, 23, 59, 59) / 1000)).toBe('2026-02-28 23:59:59 UTC')
  expect(consumed('1', null)).toBeUndefined()
  expect(consumed('0', '0')).toBeUndefined()
  expect(consumed('0', '1')).toBe(0)
  expect(consumed('9223372036854775808', '18446744073709551615')).toBe(50)
  expect(consumed('999', '123')).toBe(100)
})
it('reads only the same-origin public membership snapshot and rechecks its session owner', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(example()))
    .mockResolvedValueOnce(Response.json(profile))
  vi.stubGlobal('fetch', fetch)
  expect(await membership(profile)).toEqual(example())
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/account/membership',
    '/api/v1/auth/me',
  ])
  const init = fetch.mock.calls[0]?.[1]
  expect(init).toMatchObject({
    method: 'GET',
    credentials: 'same-origin',
    redirect: 'error',
    mode: 'same-origin',
    cache: 'no-store',
  })
  expect(new Headers(init?.headers).has('Authorization')).toBe(false)
})
it('rechecks once if the login verification crosses the UTC period boundary', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const before = example()
  const end = before.period!.ends_at
  const after = { ...before, period: { starts_at: end, ends_at: Date.UTC(2027, 0, 1) / 1000 } }
  for (const next of [after, before]) {
    vi.setSystemTime(end * 1000 - 1)
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(before))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(end * 1000)
        return Response.json(profile)
      })
      .mockResolvedValueOnce(Response.json(next))
      .mockResolvedValueOnce(Response.json(profile))
    vi.stubGlobal('fetch', fetch)
    expect(await membership(profile)).toEqual(next)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/account/membership',
      '/api/v1/auth/me',
      '/api/v1/account/membership',
      '/api/v1/auth/me',
    ])
  }
  vi.setSystemTime(end * 1000 + 86_400_000)
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(before))
    .mockResolvedValueOnce(Response.json(profile))
  vi.stubGlobal('fetch', fetch)
  expect(await membership(profile)).toEqual(before)
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('uses the server reading when a skewed wall clock misses the month change', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2031, 0, 1))
  const before = measured()
  const end = before.period!.ends_at
  before.usage!.as_of = end - 1
  const after = {
    ...before,
    usage: null,
    period: { starts_at: end, ends_at: Date.UTC(2027, 0, 1) / 1000 },
  }
  const account = { ...profile, user: { ...profile.user, plan: before.plan } }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(before))
    .mockImplementationOnce(async () => {
      vi.advanceTimersByTime(1000)
      return Response.json(account)
    })
    .mockResolvedValueOnce(Response.json(after))
    .mockResolvedValueOnce(Response.json(account))
  vi.stubGlobal('fetch', fetch)
  expect(await membership(account)).toEqual(after)
  expect(fetch).toHaveBeenCalledTimes(4)
})
it('discards a profile after another tab changes sessions or a grant changes during the read', async () => {
  for (const [other, code] of [
    [{ ...profile, csrf_token: 'changed' }, 'session_changed'],
    [{ ...profile, user: { ...profile.user, plan: 'ultra' } }, 'invalid_response'],
  ] as const) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(example()))
        .mockResolvedValueOnce(Response.json(other)),
    )
    await expect(membership(profile)).rejects.toMatchObject({ code })
  }
})

it('checks confirmed directional and high-speed totals without treating reservations as traffic', () => {
  const v = measured()
  const max = '18446744073709551615'
  const counts = {
    ...v.usage!,
    uploaded_bytes: max,
    downloaded_bytes: '0',
    high_speed_bytes: max,
    reserved_bytes: '0',
  }
  expect(read({ ...v, usage: counts }).usage).toEqual(counts)
  expect(
    read({
      ...v,
      usage: { ...counts, high_speed_bytes: '1', reserved_bytes: '18446744073709551614' },
    }).usage?.high_speed_bytes,
  ).toBe('1')
  for (const invalid of [
    { ...counts, uploaded_bytes: '1' },
    { ...counts, downloaded_bytes: '1' },
    { ...counts, reserved_bytes: '1' },
    { ...counts, uploaded_bytes: 'not a number' },
  ]) {
    expect(membershipSchema.safeParse({ ...v, usage: invalid }).success).toBe(false)
  }
})
it('accepts a smaller current plan without discarding previously confirmed usage', () => {
  const v = measured()
  v.plans[2]!.monthly_high_speed_bytes = '1'
  expect(read(v).usage?.high_speed_bytes).toBe('4194304')
})
