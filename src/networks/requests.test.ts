import { afterEach, expect, it, vi } from 'vitest'
import type { Network } from './model'
import { available, changeRequest, pageSchema, review, type Review } from './requests'
import { decodeSnapshot } from '../api/wire'
import { stamp } from '../api/clock'

const id = (n: number) => '33f449e4-23dd-47a8-8b88-' + String(n).padStart(12, '0')
const session = {
  user: { id: id(10), email: 'user@example.invalid', plan: 'free' as const },
  csrf_token: 'bound',
}
const network: Network = {
  id: id(1),
  region: 'mainland',
  name: 'Lab',
  created_at: 1,
  revision: 2,
  keep_rank: null,
  state: 'eligible',
  on_expiry: null,
}
const inventory = {
  revision: 4,
  plan: 'free',
  limit: 1,
  remaining: 0,
  ends_at: null,
  observed_at: 10,
  notice_days: null,
  items: [network],
  forwarding: false,
}
const entry = (n: number) => ({
  device_id: id(100 + n),
  agent_id: id(n),
  device_name: 'Lab',
  requested_at: 4,
  delivery: 'pending' as const,
})
const page = {
  network_id: network.id,
  revision: 4,
  forwarding: false as const,
  items: [entry(2)],
  next: null,
}
const current: Review = { network, page, after: '', at: stamp(), validFor: 300_000 }
const signal = () => new AbortController().signal
const target = entry(3)
const add = { item: target, requested: true }
const changed = {
  network_id: network.id,
  revision: 5,
  forwarding: false,
  device_id: target.device_id,
  agent_id: target.agent_id,
  requested: true,
}
const responses = (...values: unknown[]) => {
  const client = vi.fn()
  for (const value of values) client.mockResolvedValueOnce(Response.json(value))
  vi.stubGlobal('fetch', client)
  return client
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('accepts only canonical bounded cursor pages with one installation for each device', () => {
  const full = { ...page, items: Array.from({ length: 64 }, (_, i) => entry(i + 1)), next: id(64) }
  expect(pageSchema.parse(full)).toEqual(full)
  for (const invalid of [
    { ...full, next: id(6) },
    { ...full, items: [...full.items, entry(65)] },
    { ...page, next: id(2) },
    { ...page, items: [entry(3), entry(2)] },
    { ...page, items: [entry(2), entry(2)] },
    { ...page, items: [entry(1), { ...entry(2), device_id: id(101) }] },
    { ...page, items: [{ ...entry(1), delivery: 'connected' }] },
    { ...page, forwarding: true },
    { ...page, items: [{ ...entry(1), device_name: 'A\u202eB' }] },
    { ...page, relay: 'private' },
  ])
    expect(pageSchema.safeParse(invalid).success).toBe(false)
  expect(() =>
    decodeSnapshot(
      JSON.stringify(page).replace('"delivery":', '"delivery":"acknowledged","delivery":'),
      pageSchema,
    ),
  ).toThrow()
})

it('binds the response to the requested network, inventory version, cursor and browser login', async () => {
  const client = responses(inventory, session, page, session)
  await expect(review(session, network.id, signal(), id(1), 4)).resolves.toEqual({
    ...current,
    at: expect.any(Object),
    after: id(1),
  })
  expect(client.mock.calls[2]![0]).toBe(
    '/api/v1/networks/' + network.id + '/requests?after=' + id(1),
  )
  for (const wrong of [
    { ...page, network_id: id(4) },
    { ...page, revision: 5 },
    { ...page, items: [entry(1)] },
  ]) {
    responses(inventory, session, wrong, session)
    await expect(review(session, network.id, signal(), id(1), 4)).rejects.toThrow()
  }
  responses(inventory, session, page, { ...session, csrf_token: 'other' })
  await expect(review(session, network.id, signal())).rejects.toMatchObject({ status: 401 })
  const invalid = responses()
  await expect(review(session, '../devices', signal())).rejects.toThrow()
  await expect(review(session, network.id, signal(), '?after=bad')).rejects.toThrow()
  expect(invalid).not.toHaveBeenCalled()
})

it('bounds a device review by the observed plan end and blocks stale choices and writes', async () => {
  vi.useFakeTimers()
  const pro = { ...session, user: { ...session.user, plan: 'pro' as const } }
  const paid = {
    ...inventory,
    plan: 'pro',
    limit: 2,
    remaining: 1,
    ends_at: 12,
    items: [{ ...network, on_expiry: 'eligible' }],
  }
  const client = responses(paid, pro, page, pro)
  const view = await review(pro, network.id, signal())
  expect(view.validFor).toBe(2000)
  vi.advanceTimersByTime(2000)
  await expect(available(pro, view, signal())).rejects.toMatchObject({ status: 412 })
  await expect(changeRequest(pro, view, add, signal())).rejects.toMatchObject({ status: 412 })
  expect(client).toHaveBeenCalledTimes(4)
  responses({ ...paid, ends_at: 2_000_000_000 }, pro, page, pro)
  const renewed = await review(pro, network.id, signal())
  expect(renewed.validFor).toBe(300_000)
  vi.setSystemTime(renewed.at.wall - 1)
  await expect(changeRequest(pro, renewed, add, signal())).rejects.toMatchObject({ status: 412 })
})
it('requires a matching ready installation, not just the same logical device', async () => {
  const device = (n: number) => ({
    device_id: id(100 + n),
    agent_id: id(n),
    device_name: 'Lab',
    online: true,
  })
  const route = (n: number) => ({ device_id: id(100 + n), agent_id: id(n), ready: true })
  responses(
    { enabled: true, items: [device(2), device(3), device(4)] },
    { items: [route(2), route(3), { ...route(4), agent_id: id(8) }] },
    session,
  )
  await expect(available(session, current, signal())).resolves.toEqual([
    { device_id: id(103), agent_id: id(3), device_name: 'Lab' },
  ])
})

const ref = (n: number) => ({ device_id: id(100 + n), agent_id: id(n) })
const live = {
  enabled: true,
  items: [3, 4, 5, 6].map((n) => ({ ...ref(n), device_name: 'Lab', online: n !== 6 })),
}
const standby = { items: [3, 4, 5].map((n) => ({ ...ref(n), ready: n !== 5 })) }
const candidates = {
  network_id: network.id,
  revision: 4,
  forwarding: false,
  items: [ref(3), ref(5), ref(6)],
}
const firstPage = {
  ...current,
  page: { ...page, items: Array.from({ length: 64 }, (_, i) => entry(i + 10)), next: id(73) },
}
const lastPage = { ...current, after: id(1) }
it('intersects bounded candidates with ready online installations on the first and last request pages', async () => {
  for (const view of [firstPage, lastPage]) {
    const client = responses(live, standby, candidates, session)
    expect(await available(session, view, signal())).toEqual([{ ...ref(3), device_name: 'Lab' }])
    expect(client.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/agent/devices',
      '/api/v1/agent/routes',
      '/api/v1/networks/' + network.id + '/requests/candidates',
      '/api/v1/auth/me',
    ])
    expect(client.mock.calls.every(([, opts]) => opts.method === 'GET')).toBe(true)
  }
  responses(live, standby, { ...candidates, items: [{ ...ref(3), agent_id: id(8) }] }, session)
  expect(await available(session, lastPage, signal())).toEqual([])
  const fullSinglePage = { ...current, page: { ...firstPage.page, next: null } }
  for (const view of [current, fullSinglePage]) {
    const client = responses(live, standby, session)
    expect(await available(session, view, signal())).toHaveLength(2)
    expect(client).toHaveBeenCalledTimes(3)
  }
})
it('rejects malformed, stale or unavailable candidates and checks the browser login again', async () => {
  const maximum = Array.from({ length: 128 }, (_, i) => ref(i + 1))
  for (const change of [
    { network_id: id(99) },
    { revision: 5 },
    { forwarding: true },
    { extra: true },
    { items: [ref(4), ref(3)] },
    { items: [ref(3), ref(3)] },
    { items: [ref(3), { ...ref(4), device_id: id(103) }] },
    { items: [ref(3), { ...ref(4), agent_id: id(3) }] },
    { items: [{ ...ref(3), grant: 'token' }] },
    { items: [...maximum, ref(129)] },
  ]) {
    responses(live, standby, { ...candidates, ...change }, session)
    await expect(available(session, lastPage, signal())).rejects.toThrow()
  }
  responses(live, standby, { ...candidates, items: maximum }, session)
  expect(await available(session, lastPage, signal())).toHaveLength(2)
  responses(live, standby, candidates, { ...session, csrf_token: 'rotated' })
  await expect(available(session, lastPage, signal())).rejects.toMatchObject({ status: 401 })
  responses(live, standby).mockResolvedValueOnce(
    Response.json({ error: { code: 'not_found' } }, { status: 404 }),
  )
  await expect(available(session, lastPage, signal())).rejects.toMatchObject({ status: 404 })
})
it('sends only the confirmed binding and version, never accepts another installation or a grant', async () => {
  const client = responses(changed, session)
  await expect(changeRequest(session, current, add, signal())).resolves.toBe(5)
  const [url, opts] = client.mock.calls[0]!
  expect(url).toBe('/api/v1/networks/' + network.id + '/requests')
  expect(opts.method).toBe('PUT')
  expect(opts.headers.get('If-Match')).toBe('"4"')
  expect(opts.headers.get('X-CSRF-Token')).toBe(session.csrf_token)
  expect(JSON.parse(opts.body)).toEqual({
    device_id: id(103),
    agent_id: id(3),
    requested: true,
    confirm: true,
  })
  for (const wrong of [
    { agent_id: id(4) },
    { device_id: id(104) },
    { requested: false },
    { revision: 7 },
    { network_id: id(4) },
    { forwarding: true },
  ]) {
    responses({ ...changed, ...wrong }, session)
    await expect(changeRequest(session, current, add, signal())).rejects.toThrow()
  }
})

it('permits withdrawal while frozen, refuses stale decisions and never retries a lost write', async () => {
  const frozen: Review = { ...current, network: { ...network, state: 'frozen_limit' } }
  const client = responses()
  await expect(changeRequest(session, frozen, add, signal())).rejects.toThrow()
  await expect(
    changeRequest(session, current, { item: entry(2), requested: true }, signal()),
  ).rejects.toThrow()
  await expect(
    changeRequest(session, current, { item: target, requested: false }, signal()),
  ).rejects.toThrow()
  expect(client).not.toHaveBeenCalled()
  responses({ ...changed, requested: false, device_id: id(102), agent_id: id(2) }, session)
  await expect(
    changeRequest(session, frozen, { item: entry(2), requested: false }, signal()),
  ).resolves.toBe(5)
  const lost = responses().mockRejectedValueOnce(new TypeError())
  await expect(changeRequest(session, current, add, signal())).rejects.toMatchObject({
    code: 'network',
  })
  expect(lost).toHaveBeenCalledTimes(1)
})

it('checks live controls across directory pages without loading the offline tail', async () => {
  const offline = Array.from({ length: 128 }, (_, i) => ({
    device_id: id(i + 1),
    agent_id: id(i + 500),
    device_name: 'Offline',
    online: false,
  }))
  const online = { device_id: id(155), agent_id: id(800), device_name: 'Active' }
  const client = responses(
    { enabled: true, items: offline, next_cursor: id(128) },
    { enabled: true, items: [{ ...online, online: true }] },
    { items: [{ device_id: online.device_id, agent_id: online.agent_id, ready: true }] },
    session,
  )
  await expect(available(session, current, signal())).resolves.toEqual([online])
  expect(client.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/agent/devices',
    '/api/v1/agent/devices?online=1',
    '/api/v1/agent/routes?online=1',
    '/api/v1/auth/me',
  ])
})
