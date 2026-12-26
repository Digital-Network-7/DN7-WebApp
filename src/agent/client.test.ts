import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fixtures from '../../tests/agent-v1.json'
import { decode, decodeList, ProtocolFault, LIST_BYTES } from '../api/wire'
import {
  ownerRequest,
  ownerReply,
  devices,
  metrics,
  referenceOf,
  standbyList,
  standbyStatus,
  type Preview,
} from './wire'
import { Owner, readAgents, readDirectory, readStandby } from './client'

describe('Core Agent V1 owner and telemetry conformance', () => {
  for (const { name, kind, raw, section } of fixtures.cases) {
    it(kind + ' ' + name, () => {
      const validate = () =>
        section === 'owner-request'
          ? decode(raw, ownerRequest)
          : section === 'owner-reply'
            ? decode(raw, ownerReply)
            : decode(JSON.stringify(JSON.parse(raw).payload.metrics), metrics)
      if (kind === 'valid') expect(validate).not.toThrow()
      else expect(validate).toThrow(ProtocolFault)
    })
  }
})
const sample = (name: string) =>
  JSON.parse(fixtures.cases.find((c) => c.name === name)!.raw).payload
const expected = sample('owner-reply.replacement.json') as Preview
const preview = { ...expected, expires_at: '2099-01-01T12:00:00.000Z' }
const prior = preview.replace!
const current = { ...prior, agent_id: crypto.randomUUID() }
const available = {
  ...current,
  online: true,
  device_name: 'Studio',
  metrics: sample('control-request.metrics.json').metrics,
}
const http = vi.fn<typeof fetch>()
const owner = new Owner('csrf-test')
function reply(type: string, payload: unknown, status = 200) {
  http.mockImplementationOnce(async (_, init) => {
    const { request_id } = JSON.parse(String(init?.body))
    return Response.json({ v: 1, type, request_id, payload }, { status })
  })
}
beforeEach(() => vi.stubGlobal('fetch', http))
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
})

describe('Agent owner operations', () => {
  it('separates lookup, confirmation and revocation with a unique correlation per step', async () => {
    reply('pairing.previewed', preview)
    reply('pairing.confirmed', { pairing_id: preview.pairing_id, binding: current })
    reply('agent.revoke_confirmed', current)
    const grant = await owner.preview('03456789', prior)
    const result = await owner.confirm(grant)
    await expect(owner.revoke(available)).resolves.toEqual(current)
    expect(result).toEqual(current)
    const messages = http.mock.calls.map(([url, init], i) => {
      expect(url).toBe('/api/v1/agent/' + ['pairing/preview', 'pairing/confirm', 'revoke'][i])
      expect(init).toMatchObject({
        method: 'POST',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'strict-origin',
      })
      expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('csrf-test')
      return JSON.parse(String(init?.body))
    })
    expect(new Set(messages.map((item) => item.request_id)).size).toBe(3)
    expect(messages.map((item) => item.payload)).toEqual([
      { code: '03456789', replace: prior },
      { pairing_id: grant.pairing_id, preview_id: grant.preview_id, confirm: true },
      current,
    ])
  })
  it('does not send invalid codes or expired challenges', async () => {
    await expect(owner.preview('12345')).rejects.toThrow(ProtocolFault)
    await expect(
      owner.confirm({ ...preview, expires_at: '2000-01-01T12:00:00.000Z' }),
    ).rejects.toThrow(ProtocolFault)
    expect(http).not.toHaveBeenCalled()
  })
  it('rejects unexpected, missing, stale and substituted references', async () => {
    reply('pairing.previewed', preview)
    await expect(owner.preview('01234567')).rejects.toThrow(ProtocolFault)
    reply('pairing.previewed', { ...preview, replace: undefined })
    await expect(owner.preview('01234567', prior)).rejects.toThrow(ProtocolFault)
    reply('pairing.previewed', { ...preview, replace: current })
    await expect(owner.preview('01234567', prior)).rejects.toThrow(ProtocolFault)
    reply('pairing.confirmed', { pairing_id: crypto.randomUUID(), binding: current })
    await expect(owner.confirm(preview)).rejects.toThrow(ProtocolFault)
    reply('pairing.confirmed', { pairing_id: preview.pairing_id, binding: prior })
    await expect(owner.confirm(preview)).rejects.toThrow(ProtocolFault)
    reply('pairing.confirmed', {
      pairing_id: preview.pairing_id,
      binding: { ...current, device_id: crypto.randomUUID() },
    })
    await expect(owner.confirm(preview)).rejects.toThrow(ProtocolFault)
    reply('agent.revoke_confirmed', current)
    await expect(owner.revoke(prior)).rejects.toThrow(ProtocolFault)
  })
  it('does not accept a different request, reply type, or server-side error as success', async () => {
    http.mockResolvedValueOnce(
      Response.json({
        v: 1,
        type: 'pairing.previewed',
        request_id: crypto.randomUUID(),
        payload: preview,
      }),
    )
    await expect(owner.preview('00000000', prior)).rejects.toThrow(ProtocolFault)
    reply('agent.revoke_confirmed', current)
    await expect(owner.preview('00000000')).rejects.toThrow(ProtocolFault)
    reply('owner.error', { code: 'denied' })
    await expect(owner.preview('00000000')).rejects.toThrow(ProtocolFault)
  })
  it('preserves busy backoff and never retries uncertain confirmation', async () => {
    reply('owner.error', { code: 'busy', retry_after_ms: 3456 }, 429)
    await expect(owner.preview('00000000')).rejects.toMatchObject({
      code: 'agent_busy',
      delay: 3456,
    })
    http.mockRejectedValueOnce(new Error('transport error'))
    await expect(owner.confirm(preview)).rejects.toMatchObject({ code: 'network' })
    expect(http).toHaveBeenCalledTimes(2)
  })
  it('preserves the distinction between an expired login and an owner rejection', async () => {
    reply('owner.error', { code: 'denied' }, 403)
    await expect(owner.revoke(current)).rejects.toMatchObject({
      isExpired: false,
      code: 'agent_denied',
    })
    http.mockResolvedValueOnce(Response.json({ error: { code: 'csrf_invalid' } }, { status: 403 }))
    await expect(owner.revoke(current)).rejects.toMatchObject({ isExpired: true })
  })
})

describe('Agent status snapshots', () => {
  const valid = { enabled: true, items: [available] }
  it('retains exact u64 counters and rejects malformed or duplicate rows', () => {
    expect(decodeList(JSON.stringify(valid), devices)).toEqual(valid)
    const list =
      (items: unknown[], enabled = true) =>
      () =>
        decodeList(JSON.stringify({ enabled, items }), devices)
    expect(list([available, available])).toThrow(ProtocolFault)
    expect(list([{ ...available, online: false }])).toThrow(ProtocolFault)
    expect(list([available], false)).toThrow(ProtocolFault)
    expect(list([{ ...current, device_name: 'Studio', online: false }], false)).not.toThrow()
    expect(list([{ ...available, credential: 'x' }])).toThrow(ProtocolFault)
    expect(list([{ ...available, device_name: '\u202econtrol' }])).toThrow(ProtocolFault)
    expect(() => decodeList('{"enabled":true,"enabled":false,"items":[]}', devices)).toThrow(
      ProtocolFault,
    )
    expect(referenceOf(available)).toEqual(current)
  })
  it('rejects invalid list type and oversized responses', async () => {
    http.mockResolvedValueOnce(Response.json(valid))
    const signal = new AbortController().signal
    await expect(readAgents(signal)).resolves.toEqual(valid)
    http.mockResolvedValueOnce(new Response(JSON.stringify(valid)))
    await expect(readAgents(signal)).rejects.toThrow(ProtocolFault)
    http.mockResolvedValueOnce(Response.json('x'.repeat(LIST_BYTES)))
    await expect(readAgents(signal)).rejects.toThrow(ProtocolFault)
  })
})
describe('Agent standby reports', () => {
  const first = { ...current, ready: true }
  it('accepts only the matching online installation', () => {
    const present = { items: [first] }
    expect(standbyStatus(available, present)).toBe(true)
    expect(standbyStatus({ ...available, online: false }, present)).toBeUndefined()
    expect(standbyStatus(available)).toBeUndefined()
    expect(standbyStatus(available, { items: [{ ...prior, ready: true }] })).toBeUndefined()
    expect(standbyStatus(available, { items: [{ ...first, ready: false }] })).toBe(false)
  })
  it('rejects duplicate references, extra fields, ambiguous statuses and duplicate keys', () => {
    const read = (items: unknown[]) => () => decodeList(JSON.stringify({ items }), standbyList)
    expect(read([first])()).toEqual({ items: [first] })
    expect(read([first, { ...prior, ready: true }])).toThrow(ProtocolFault)
    expect(read([first, { ...first, device_id: crypto.randomUUID() }])).toThrow(ProtocolFault)
    expect(read([{ ...first, relay: 'test' }])).toThrow(ProtocolFault)
    expect(read([{ ...first, ready: 1 }])).toThrow(ProtocolFault)
    expect(() => decodeList('{"items":[],"items":[]}', standbyList)).toThrow(ProtocolFault)
  })
  it('treats missing or malformed routes as unavailable while still rejecting expired sessions', async () => {
    const signal = new AbortController().signal
    http.mockResolvedValueOnce(Response.json({ items: [first] }))
    await expect(readStandby(signal)).resolves.toEqual({ items: [first] })
    http.mockResolvedValueOnce(Response.json({ items: [first, first] }))
    await expect(readStandby(signal)).resolves.toBeUndefined()
    http.mockResolvedValueOnce(Response.json({ error: { code: 'not_found' } }, { status: 404 }))
    await expect(readStandby(signal)).resolves.toBeUndefined()
    http.mockResolvedValueOnce(new Response(null, { status: 401 }))
    await expect(readStandby(signal)).rejects.toMatchObject({ status: 401 })
  })
})

it.each(['receive_bps', 'send_bps'])('keeps a valid Agent snapshot without %s', (missing) => {
  const source = structuredClone(sample('control-request.metrics.json').metrics)
  delete source.network[missing]
  expect(decode(JSON.stringify(source), metrics).network).toEqual(source.network)
  source.network[missing] = null
  expect(() => decode(JSON.stringify(source), metrics)).toThrow(ProtocolFault)
})

describe('bounded Agent directory', () => {
  const id = (value: number) => '00000000-0000-4000-8000-' + String(value).padStart(12, '0')
  const signal = new AbortController().signal
  const items = Array.from({ length: 128 }, (_, i) => ({
    ...current,
    device_id: id(i + 1),
    agent_id: id(i + 200),
    device_name: 'Edge',
    online: false,
  }))
  const page = { enabled: true, items, next_cursor: id(128) }
  const session = {
    user: { id: id(501), email: 'viewer@example.invalid', plan: 'free' as const },
    csrf_token: 'sample-login',
  }
  const empty = { enabled: true, items: [] }
  it('checks the current login on both sides of an empty continuation and requests matching standby', async () => {
    const data = { enabled: true, items: [available] }
    const report = { items: [{ ...referenceOf(available), ready: true }] }
    for (const body of [empty, session, data, report, session])
      http.mockResolvedValueOnce(Response.json(body))
    await expect(readDirectory(session, signal, { after: id(128) })).resolves.toEqual({
      data,
      report,
      position: null,
    })
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/agent/devices?after=' + id(128),
      '/api/v1/auth/me',
      '/api/v1/agent/devices',
      '/api/v1/agent/routes',
      '/api/v1/auth/me',
    ])
  })
  it('does not retry a genuinely empty first page, including after a from selector', async () => {
    for (const body of [empty, session, empty, session, empty, session])
      http.mockResolvedValueOnce(Response.json(body))
    for (const position of [{ from: id(129) }, null])
      await expect(readDirectory(session, signal, position)).resolves.toMatchObject({
        data: empty,
        position: null,
      })
    expect(http).toHaveBeenCalledTimes(6)
  })
  it('discards a continuation on abort, invalid data or a login switch before or after fallback', async () => {
    const change = { ...session, csrf_token: 'other-login' }
    const position = { after: id(128) }
    for (const body of [empty, change, empty, session, page, change])
      http.mockResolvedValueOnce(Response.json(body))
    for (const count of [2, 6]) {
      await expect(readDirectory(session, signal, position)).rejects.toMatchObject({
        code: 'session_changed',
      })
      expect(http).toHaveBeenCalledTimes(count)
    }
    http.mockResolvedValueOnce(Response.json({ ...empty, next_cursor: id(128) }))
    await expect(readDirectory(session, signal, position)).rejects.toThrow(ProtocolFault)
    const controller = new AbortController()
    http.mockResolvedValueOnce(Response.json(empty))
    http.mockImplementationOnce(async () => {
      controller.abort()
      return Response.json(session)
    })
    await expect(readDirectory(session, controller.signal, position)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(http).toHaveBeenCalledTimes(9)
  })
  it('validates optional continuations and never follows a forged cursor', async () => {
    http.mockResolvedValueOnce(Response.json(page))
    await expect(readAgents(signal)).resolves.toEqual(page)
    for (const change of [
      { next_cursor: id(127) },
      { next_cursor: null },
      { items: items.slice(1) },
      { items: [...items.slice(1), items[0]] },
      { items: [...items, available] },
    ]) {
      http.mockResolvedValueOnce(Response.json({ ...page, ...change }))
      await expect(readAgents(signal)).rejects.toThrow(ProtocolFault)
    }
    const data = { enabled: true, items: [items[0]] }
    http.mockResolvedValueOnce(Response.json(data))
    await expect(readAgents(signal, { after: id(1) })).rejects.toThrow(ProtocolFault)
    http.mockResolvedValueOnce(Response.json(data))
    await expect(readAgents(signal, { from: id(1) })).resolves.toEqual(data)
    expect(String(http.mock.calls.at(-1)?.[0])).toContain('agent/devices?from=' + id(1))
    http.mockClear()
    await expect(readAgents(signal, { after: '../devices' })).rejects.toThrow(ProtocolFault)
    expect(http).not.toHaveBeenCalled()
  })
  it('bounds the independent standby view and disallows offline rows on an online query', async () => {
    const routes = {
      items: items.map((row) => ({ ...referenceOf(row), ready: false })),
      next_cursor: id(128),
    }
    http.mockResolvedValueOnce(Response.json(routes))
    await expect(readStandby(signal)).resolves.toEqual(routes)
    http.mockResolvedValueOnce(Response.json(routes))
    await expect(readStandby(signal, { after: id(128) })).resolves.toBeUndefined()
    expect(String(http.mock.calls.at(-1)?.[0])).toContain('agent/routes?after=' + id(128))
    http.mockResolvedValueOnce(Response.json({ enabled: true, items: [items[0]] }))
    await expect(readAgents(signal, 'online')).rejects.toThrow(ProtocolFault)
    expect(String(http.mock.calls.at(-1)?.[0])).toContain('agent/devices?online=1')
    http.mockResolvedValueOnce(Response.json(routes))
    await expect(readStandby(signal, 'online')).resolves.toBeUndefined()
  })
})
