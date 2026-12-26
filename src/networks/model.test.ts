import { afterEach, it, vi, expect } from 'vitest'
import { readNetworks } from './api'
import { nextReview } from './useNetworks'
import {
  type Network,
  type Inventory,
  inventory,
  preview,
  labelValid,
  allowed,
  matches,
  ordered,
} from './model'
import { decodeSnapshot } from '../api/wire'

const a = '37bc4913-9448-4601-b555-f8ff3104a0ad'
const b = '37bc4913-9448-4601-b555-f8ff3104a0ab'
const c = '37bc4913-9448-4601-b555-f8ff3104a0ac'
const first: Network = {
  id: a,
  region: 'mainland',
  name: '北京',
  state: 'eligible',
  revision: 1,
  created_at: 10,
  keep_rank: null,
  on_expiry: null,
}
const second: Network = { ...first, id: b, name: '成都', state: 'frozen_limit', revision: 2 }
const abroad: Network = {
  ...first,
  id: c,
  region: 'overseas',
  name: 'West',
  state: 'frozen_region',
  revision: 2,
}
const view: Inventory = {
  plan: 'free',
  limit: 1,
  remaining: 0,
  revision: 4,
  ends_at: null,
  observed_at: 100,
  notice_days: null,
  forwarding: false,
  items: [abroad, first, second],
}
const auth = {
  user: { id: c, email: 'viewer@dn7.cn', plan: 'free' as const },
  csrf_token: 'current-token',
}
const signal = () => new AbortController().signal

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it('retains by region first, then explicit order, then creation order', () => {
  expect(inventory.safeParse(view).success).toBe(true)
  const order = [c, b]
  expect(ordered(view.items, order).map((n) => n.id)).toEqual([c, b, a])
  expect([...preview(view.items, order, 'free')]).toEqual([
    [c, 'frozen_region'],
    [b, 'eligible'],
    [a, 'frozen_limit'],
  ])
  expect([...preview(view.items, order, 'pro').values()]).toEqual([
    'eligible',
    'eligible',
    'frozen_limit',
  ])
  expect([...preview(view.items, order, 'ultra').values()]).toEqual([
    'eligible',
    'eligible',
    'eligible',
  ])
  expect(view.items.map((n) => n.id)).toEqual([c, a, b])
})
it.each([
  { limit: 2 },
  { remaining: 1 },
  { revision: 1 },
  { forwarding: true },
  { plan: 'pro' },
  { ends_at: 0 },
  { notice_days: 7 },
  { additional: 1 },
  { items: [first, first] },
  { items: [first, { ...second, keep_rank: 1 }] },
  { items: [first, { ...second, keep_rank: 2 }] },
  {
    items: [
      { ...first, keep_rank: 1 },
      { ...second, keep_rank: 1 },
    ],
  },
  { items: [first, { ...abroad, state: 'frozen_limit' }] },
  { items: [first, { ...second, state: 'eligible' }] },
  { items: [{ ...first, region: 'unknown' }] },
  { items: [{ ...first, on_expiry: 'eligible' }] },
  { items: [{ ...first, created_at: 101 }] },
  { items: [{ ...first, id: 'not-an-id' }] },
  { items: [{ ...first, name: '\u2068override' }] },
])('rejects invalid network snapshots %j', (patch) => {
  expect(inventory.safeParse({ ...view, ...patch }).success).toBe(false)
})
it('rejects duplicate and noncanonical wire fields', () => {
  for (const bad of ['"limit":1,"limit":1', '"limit":1.0', '"limit":1e0']) {
    expect(() =>
      decodeSnapshot(JSON.stringify(view).replace('"limit":1', bad), inventory),
    ).toThrow()
  }
})
it('validates periods, freeze forecasts and next review instants based on server time', () => {
  const day = 86400
  const paid: Inventory = {
    ...view,
    plan: 'pro',
    limit: 2,
    ends_at: 100 + day * 10,
    items: [
      { ...first, on_expiry: 'eligible' },
      { ...second, state: 'eligible', on_expiry: 'frozen_limit' },
    ],
  }
  expect(inventory.safeParse(paid).success).toBe(true)
  expect(inventory.safeParse({ ...paid, notice_days: 7 }).success).toBe(false)
  expect(
    inventory.safeParse({ ...paid, items: [{ ...first, on_expiry: 'frozen_limit' }], remaining: 1 })
      .success,
  ).toBe(false)
  for (const [start, due] of [
    [0, 3],
    [3, 7],
    [7, 9],
    [9, 10],
  ] as const) {
    expect(nextReview({ ...paid, observed_at: 100 + start * day })).toBe(100 + due * day)
  }
  expect(nextReview(view)).toBeUndefined()
})
it('rejects unsafe names without treating one supplementary scalar as two', () => {
  expect(labelValid('🌏'.repeat(48))).toBe(true)
  for (const name of [' ', '🌏'.repeat(49), 'bad\n', 'n\u202e', '\ud800'])
    expect(labelValid(name)).toBe(false)
})
it('validates the actual edit and not just a new snapshot', () => {
  expect(allowed(view, { kind: 'order', ids: [b, b] })).toBe(false)
  expect(allowed(view, { kind: 'remove', id: '../' })).toBe(false)
  expect(
    allowed(
      { ...view, items: [abroad], remaining: 1 },
      { kind: 'create', region: 'overseas', name: 'ok' },
    ),
  ).toBe(false)
  expect(allowed(view, { kind: 'create', region: 'mainland', name: 'extra' })).toBe(false)
  const change = { kind: 'order' as const, ids: [b] }
  const after: Inventory = {
    ...view,
    revision: 5,
    items: [
      abroad,
      { ...first, revision: 2, state: 'frozen_limit' },
      { ...second, revision: 3, state: 'eligible', keep_rank: 1 },
    ],
  }
  expect(matches(view, change, after)).toBe(true)
  expect(matches(view, change, { ...after, revision: 6 })).toBe(false)
  expect(
    matches(view, change, {
      ...after,
      items: [{ ...abroad, name: 'other' }, ...after.items.slice(1)],
    }),
  ).toBe(false)
})
it('checks the session before rendering even when the inventory is valid', async () => {
  for (const [returned, code] of [
    [{ ...auth, csrf_token: 'other' }, 'session_changed'],
    [{ ...auth, user: { ...auth.user, plan: 'ultra' } }, 'inventory_changed'],
  ] as const) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(view))
        .mockResolvedValueOnce(Response.json(returned)),
    )
    await expect(readNetworks(auth, signal())).rejects.toMatchObject({ code })
  }
})
it('cannot address an arbitrary URL or expose private configuration on the hosted API', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(
    readNetworks(auth, signal(), { before: view, change: { kind: 'remove', id: '../' } }),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  vi.stubEnv('VITE_DN7_API_ORIGIN', 'https://api.dn7.cn')
  await expect(readNetworks(auth, signal())).rejects.toMatchObject({ code: 'not_found' })
  expect(fetch).not.toHaveBeenCalled()
})
