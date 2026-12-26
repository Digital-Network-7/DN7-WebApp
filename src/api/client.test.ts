import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiProblem,
  authenticate,
  catalog,
  devices,
  identities,
  logout,
  me,
  unconfirmedWrite,
} from './client'
import type { Session, NewDevice } from './models'

const one = '11111111-1111-4111-8111-111111111111'
const two = '22222222-2222-4222-8222-222222222222'
const session: Session = {
  user: { id: one, email: 'user@example.invalid', plan: 'free' },
  csrf_token: 'token',
}
const target: NewDevice = {
  name: 'dev',
  host: 'host.example.invalid',
  port: 22,
  group: '',
  tags: [],
  identity_id: null,
}
const original = { ...target, id: one, version: 1 }
const changed = { ...target, id: one, version: 2 }
const identity = { id: two, version: 2, name: 'ops', kind: 'password' as const, username: 'bob' }
const http = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
})

describe('same-origin requests', () => {
  it('keeps exact SSH usernames through creation and updates and rejects invalid ones before dispatch', async () => {
    const data = { name: identity.name, kind: identity.kind }
    for (const username of [' ops', 'a\u2069b', '\ud800', '漢'.repeat(65)]) {
      for (const previous of [undefined, identity])
        await expect(
          identities.save(session, { ...data, username }, previous),
        ).rejects.toMatchObject({
          code: 'invalid_input',
        })
    }
    expect(http).not.toHaveBeenCalled()
    const names = ['\ufeff漢\ufeff', '𠮷'.repeat(64)]
    for (const [index, username] of names.entries()) {
      const reply = { ...identity, username, version: identity.version + index }
      http.mockResolvedValueOnce(Response.json(reply, { status: index ? 200 : 201 }))
      const result = await identities.save(
        session,
        { ...data, username },
        index ? identity : undefined,
      )
      expect(result.username).toBe(username)
      expect(JSON.parse(String(http.mock.calls[index]?.[1]?.body)).username).toBe(username)
    }
  })
  it('keeps account data out of auth URLs, redirects, referrers and caches', async () => {
    http.mockResolvedValueOnce(Response.json(session))
    await authenticate('login', 'u@example.invalid', 'only-in-body')
    const [url, options] = http.mock.calls[0]!
    expect(url).toEqual('/api/v1/auth/login')
    expect(options).toMatchObject({
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'strict-origin',
      method: 'POST',
    })
    expect(new Headers(options?.headers).has('X-CSRF-Token')).toBe(false)
    expect(JSON.parse(String(options?.body))).toEqual({
      email: 'u@example.invalid',
      password: 'only-in-body',
    })
  })
  it('requires CSRF on authenticated writes, revision only when replacing or removing', async () => {
    http
      .mockResolvedValueOnce(Response.json(original, { status: 201 }))
      .mockResolvedValueOnce(Response.json(changed))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await devices.save(session, target)
    await devices.save(session, target, original)
    await identities.remove(session, identity)
    await logout(session)
    const revisions = http.mock.calls.map(([, options]) => {
      const h = new Headers(options?.headers)
      expect(h.get('X-CSRF-Token')).toBe(session.csrf_token)
      expect(h.has('Content-Type')).toBe(options?.body !== undefined)
      return h.get('If-Match')
    })
    expect(revisions).toEqual([null, '"1"', '"2"', null])
    expect(http.mock.calls[2]?.[0]).toEqual('/api/v1/identities/' + two)
  })
  it.each([original, { ...changed, id: two }])(
    'rejects mismatched update responses',
    async (item) => {
      http.mockResolvedValueOnce(Response.json(item))
      await expect(devices.save(session, target, original)).rejects.toMatchObject({
        code: 'invalid_response',
      })
    },
  )
  it.each([
    null,
    'invalid',
    { ...session, user: { ...session.user, id: '../wrong' } },
    { ...session, csrf_token: '' },
  ])('rejects malformed session metadata', async (body) => {
    http.mockResolvedValueOnce(Response.json(body))
    await expect(me()).rejects.toMatchObject({ code: 'invalid_response' })
  })
  it('requires a creation acknowledgement and separates unknown results from explicit rejections', async () => {
    http.mockResolvedValueOnce(Response.json(original, { status: 200 }))
    await expect(devices.save(session, target)).rejects.toMatchObject({ code: 'invalid_response' })
    expect(http).toHaveBeenCalledOnce()
    for (const error of [
      new ApiProblem('network'),
      new ApiProblem('timeout'),
      new ApiProblem('unavailable', 503),
      new ApiProblem('timeout', 408),
      new ApiProblem('invalid_response'),
    ])
      expect(unconfirmedWrite(error)).toBe(true)
    for (const error of [
      new ApiProblem('invalid_input', 400),
      new ApiProblem('invalid_identity', 409),
      new ApiProblem('rate_limited', 429),
    ])
      expect(unconfirmedWrite(error)).toBe(false)
  })
  it('sanitizes server errors and never retries a write automatically', async () => {
    http.mockResolvedValueOnce(new Response('do-not-reflect', { status: 500 }))
    await expect(devices.save(session, target)).rejects.toMatchObject({
      message: 'DN7 request failed',
      code: 'unavailable',
      status: 500,
    })
    expect(http).toHaveBeenCalledTimes(1)
  })
  it('propagates stale version without losing the local version or retrying', async () => {
    http.mockResolvedValueOnce(
      Response.json({ error: { code: 'version_conflict' } }, { status: 412 }),
    )
    await expect(devices.remove(session, original)).rejects.toMatchObject({
      code: 'version_conflict',
      status: 412,
      isExpired: false,
    })
    expect(original.version).toBe(1)
    expect(http).toHaveBeenCalledTimes(1)
  })
})

describe('catalog consistency', () => {
  it('validates SSH usernames on every page without changing valid Unicode scalars', async () => {
    const valid = ['漢'.repeat(22), '𠮷'.repeat(64), 'e\u0301'.repeat(32), '\ufeffa\ufeff']
    const invalid = ['', 'x ', '\u00a0x', 'x\u0085', 'x\u202e', '\u2066', '\udc00', 'a'.repeat(65)]
    for (const username of [...valid, ...invalid]) {
      http.mockImplementation(async (url) => {
        if (url === '/api/v1/auth/me') return Response.json(session)
        if (url === '/api/v1/devices') return Response.json({ items: [], next_cursor: null })
        if (url === '/api/v1/identities')
          return Response.json({ items: [{ ...identity, id: one }], next_cursor: one })
        if (url === '/api/v1/identities?after=' + one)
          return Response.json({ items: [{ ...identity, username }], next_cursor: null })
        throw new Error('unexpected URL')
      })
      if (valid.includes(username))
        expect((await catalog(session)).identities[1]?.username).toBe(username)
      else await expect(catalog(session)).rejects.toMatchObject({ code: 'invalid_response' })
    }
  })
  function snapshots(second: unknown, confirmation: Session = session) {
    http.mockImplementation(async (url) => {
      if (url === '/api/v1/devices') return Response.json({ items: [original], next_cursor: one })
      if (url === '/api/v1/devices?after=' + one) return Response.json(second)
      if (url === '/api/v1/identities')
        return Response.json({ items: [identity], next_cursor: null })
      if (url === '/api/v1/auth/me') return Response.json(confirmation)
      throw new Error('unexpected URL')
    })
  }
  it('retrieves every page and checks the active session again', async () => {
    snapshots({ items: [{ ...changed, id: two }], next_cursor: null })
    const result = await catalog(session)
    expect(result.devices.map((device) => device.id)).toEqual([one, two])
    expect(result.identities).toEqual([identity])
    expect(http).toHaveBeenCalledTimes(4)
  })
  it.each([
    { items: [changed], next_cursor: null },
    { items: [], next_cursor: one },
    { items: [{ ...changed, id: two }], next_cursor: one },
    { items: [], next_cursor: 'untrusted' },
  ])('stops on repeated results or non-advancing cursors', async (page) => {
    snapshots(page)
    await expect(catalog(session)).rejects.toMatchObject({ code: 'invalid_response' })
    expect(http).toHaveBeenCalledTimes(3)
  })
  it('discards all data after session rotation between pages', async () => {
    snapshots({ items: [], next_cursor: null }, { ...session, csrf_token: 'different' })
    await expect(catalog(session)).rejects.toMatchObject({
      code: 'session_changed',
      isExpired: true,
    })
  })
})
