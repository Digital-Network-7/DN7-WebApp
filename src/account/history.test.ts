import { afterEach, expect, it, vi } from 'vitest'
import { profile } from '../../tests/account-fixtures'
import { monthSample, report } from '../../tests/history-fixtures'
import { usageHistory } from '../api/client'
import { decodeSnapshot, ProtocolFault } from '../api/wire'
import { historySchema, peakTraffic, traffic, type HistoricalUsage } from './history'

afterEach(() => vi.unstubAllGlobals())
const parse = (data: unknown) => decodeSnapshot(JSON.stringify(data), historySchema(6))
it('accepts exactly the requested descending, contiguous UTC months across a year boundary', () => {
  const six = report()
  expect(parse(six)).toEqual(six)
  expect(historySchema(12).safeParse(report(12)).success).toBe(true)
  expect(parse({ ...six, as_of: null, periods: [] })).toMatchObject({ periods: [] })
  expect(traffic(monthSample())).toBe(300n)
  expect(peakTraffic(six)).toBe(400n)
})
it('keeps disabled history distinct from unknown months and a real zero', () => {
  const disabled = report()
  disabled.metering_enabled = false
  disabled.periods[0]!.usage = {
    uploaded_bytes: '0',
    downloaded_bytes: '0',
    high_speed_bytes: '0',
    reserved_bytes: '0',
    frozen_bytes: '0',
  }
  expect(parse(disabled).periods[0]?.usage?.uploaded_bytes).toBe('0')
  expect(parse(disabled).periods[1]?.usage).toBeNull()
  expect(peakTraffic(parse(disabled))).toBe(400n)
})
it('rejects stale, skipped, reordered, partial or unanchored windows', () => {
  const exact = report()
  const invalid: HistoricalUsage[] = [
    { ...exact, periods: [] },
    { ...exact, as_of: null },
    { ...exact, periods: report(12).periods },
    { ...exact, periods: exact.periods.slice(0, 5) },
    { ...exact, periods: exact.periods.toReversed() },
    { ...exact, as_of: exact.periods[0]!.ends_at },
    { ...exact, as_of: exact.periods[0]!.starts_at - 1 },
  ]
  const skipped = report()
  skipped.periods[1] = skipped.periods[2]!
  const shifted = report()
  shifted.periods[1]!.starts_at++
  for (const v of [...invalid, skipped, shifted]) expect(() => parse(v)).toThrow(ProtocolFault)
})
it.each([
  { frozen_bytes: '31' },
  { frozen_bytes: '03' },
  { frozen_bytes: '1e1' },
  { reserved_bytes: '6' },
  { high_speed_bytes: '301' },
  { downloaded_bytes: '18446744073709551615' },
  { reserved_bytes: '18446744073709551615' },
  { uploaded_bytes: 12 },
  { downloaded_bytes: null },
])('rejects malformed monthly counters %o', (bad) => {
  const data = report()
  Object.assign(data.periods[0]!.usage!, bad)
  expect(() => parse(data)).toThrow(ProtocolFault)
})
it('keeps exact counters beyond the safe integer range', () => {
  const data = report()
  data.periods[0]!.usage!.downloaded_bytes = '18446744073709551495'
  expect(peakTraffic(parse(data))).toBe(18446744073709551615n)
})
it('checks the authenticated session again before releasing historical usage', async () => {
  const replies = vi
    .fn()
    .mockResolvedValueOnce(Response.json(report()))
    .mockResolvedValueOnce(Response.json({ ...profile, csrf_token: 'other-session' }))
  vi.stubGlobal('fetch', replies)
  await expect(usageHistory(profile, 6, new AbortController().signal)).rejects.toMatchObject({
    status: 401,
  })
  expect(replies.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/account/usage?limit=6',
    '/api/v1/auth/me',
  ])
  expect(replies.mock.calls[0]?.[1]).toMatchObject({
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
  })
})
