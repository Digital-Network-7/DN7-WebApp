import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import contract from '../../tests/contract-v1.json'
import { Gateway } from './gateway'
import { createSchema, decode, issuedSchema, MESSAGE_BYTES, ProtocolFault } from './wire'

const request = decode(contract.cases.find((c) => c.name === 'create.json')!.raw, createSchema)
const issued = decode(contract.cases.find((c) => c.name === 'issued.json')!.raw, issuedSchema)
const http = vi.fn<typeof fetch>()
const expire = vi.fn()
const authority = new Gateway('csrf-test', expire)
beforeEach(() => vi.stubGlobal('fetch', http))
afterEach(() => {
  http.mockReset()
  expire.mockReset()
  vi.unstubAllGlobals()
})
const status = (state = 'issued', generation = '1') =>
  Response.json({ session_id: issued.session_id, generation, state })

describe('terminal grant boundary', () => {
  it('uses same-origin credentials and a unique V4 key per requested session', async () => {
    http.mockImplementation(async () => Response.json(issued, { status: 201 }))
    await authority.authorize(request)
    await authority.authorize(request)
    const keys = http.mock.calls.map(([path, opts]) => {
      expect(path).toBe('/api/v1/sessions')
      expect(opts).toMatchObject({
        method: 'POST',
        credentials: 'same-origin',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'strict-origin',
      })
      const headers = new Headers(opts?.headers)
      expect(headers.get('X-CSRF-Token')).toBe('csrf-test')
      expect(headers.get('Idempotency-Key')).toMatch(
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
      )
      return headers.get('Idempotency-Key')
    })
    expect(keys[0]).not.toBe(keys[1])
  })
  it('uses the same intent to check status and replace a lost first response at most once', async () => {
    http
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(status())
      .mockResolvedValueOnce(Response.json(issued))
    await expect(authority.authorize(request)).resolves.toEqual(issued)
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/sessions',
      '/api/v1/sessions/status',
      '/api/v1/sessions/replace',
    ])
    expect(new Set(http.mock.calls.map(([, opts]) => opts?.body)).size).toBe(1)
    expect(
      new Set(http.mock.calls.map(([, opts]) => new Headers(opts?.headers).get('Idempotency-Key')))
        .size,
    ).toBe(1)
    expect(new Headers(http.mock.calls[2]?.[1]?.headers).get('X-Ticket-Generation')).toBe('1')
  })
  it.each(['attaching', 'connecting', 'ready', 'closing', 'closed', 'failed'])(
    'never retries a session already in %s',
    async (state) => {
      http.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(status(state))
      await expect(authority.authorize(request)).rejects.toMatchObject({ code: 'uncertain' })
      expect(http).toHaveBeenCalledTimes(2)
    },
  )
  it('never rotates twice or substitutes another session after a lost reply', async () => {
    http.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(status('issued', '2'))
    await expect(authority.authorize(request)).rejects.toMatchObject({ code: 'uncertain' })
    expect(http).toHaveBeenCalledTimes(2)
    http
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(status())
      .mockResolvedValueOnce(Response.json({ ...issued, session_id: crypto.randomUUID() }))
    await expect(authority.authorize(request)).rejects.toMatchObject({ code: 'uncertain' })
    expect(http).toHaveBeenCalledTimes(5)
  })
  it.each([new Uint8Array([0xff]), new Uint8Array(MESSAGE_BYTES + 1)])(
    'rejects invalid byte streams without a second issuance',
    async (body) => {
      http.mockResolvedValueOnce(
        new Response(body, { status: 201, headers: { 'Content-Type': 'application/json' } }),
      )
      await expect(authority.authorize(request)).rejects.toBeInstanceOf(ProtocolFault)
      expect(http).toHaveBeenCalledTimes(1)
    },
  )
  it('does not replace a ticket after the user cancels while status is in flight', async () => {
    const stop = new AbortController()
    http
      .mockRejectedValueOnce(new Error())
      .mockImplementationOnce(async () => {
        stop.abort()
        return status()
      })
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await expect(authority.authorize(request, stop.signal)).rejects.toMatchObject({
      code: 'uncertain',
    })
    expect(http.mock.calls.map(([url, options]) => [url, options?.method])).toEqual([
      ['/api/v1/sessions', 'POST'],
      ['/api/v1/sessions/status', 'POST'],
      ['/api/v1/sessions/' + issued.session_id, 'DELETE'],
    ])
  })
  it('never adds a bearer or a ticket to a cancellation URL', async () => {
    http.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await authority.revoke(issued.session_id)
    expect(http.mock.calls[0]?.[0]).toEqual('/api/v1/sessions/' + issued.session_id)
    expect(http.mock.calls[0]?.[1]?.method).toBe('DELETE')
    const h = new Headers(http.mock.calls[0]?.[1]?.headers)
    expect(h.get('X-CSRF-Token')).toBe('csrf-test')
    expect(h.has('Authorization')).toBe(false)
    await expect(authority.revoke('../')).rejects.toBeInstanceOf(ProtocolFault)
    expect(http).toHaveBeenCalledTimes(1)
  })
  it('expires the session on invalid CSRF without another grant request', async () => {
    http.mockResolvedValueOnce(Response.json({ error: { code: 'csrf_invalid' } }, { status: 403 }))
    await expect(authority.authorize(request)).rejects.toMatchObject({ code: 'csrf_invalid' })
    expect(expire).toHaveBeenCalledTimes(1)
    expect(http).toHaveBeenCalledTimes(1)
  })
})
