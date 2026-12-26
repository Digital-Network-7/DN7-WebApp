import { afterEach, expect, it, vi } from 'vitest'
import { download, grant, id, ids, origin, report, target } from '../../tests/file-helpers'
import { ProtocolFault } from '../api/wire'
import { dataRequest, intent, TransferApi } from './api'

afterEach(() => vi.unstubAllGlobals())
const request = { ...ids, operation: 'upload' as const, path: 'literal%2F中文', upload_bytes: '3' }
const signal = new AbortController().signal

it('correlates status with the exact POST body, CSRF and original idempotency key', async () => {
  const op = intent(target, request)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(grant('upload'), { status: 201 }))
    .mockResolvedValueOnce(Response.json(report('upload')))
    .mockResolvedValueOnce(Response.json({ created: true, status: report('upload') }))
    .mockImplementation(async () => Response.json(report('upload')))
  vi.stubGlobal('fetch', fetch)
  const api = new TransferApi('session csrf', vi.fn())
  await api.issue(op)
  await api.recover(op)
  expect(await api.reconcile(op)).toEqual({ created: true, status: report('upload') })
  await api.status(id)
  await api.cancel(id)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    ['', '/status', '/reconcile', '/' + id, '/' + id].map((s) => '/api/v1/transfers' + s),
  )
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual([
    'POST',
    'POST',
    'POST',
    'GET',
    'DELETE',
  ])
  for (const [, init] of fetch.mock.calls) {
    const headers = new Headers(init?.headers)
    expect(init).toMatchObject({
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      mode: 'same-origin',
    })
    expect(headers.has('Authorization')).toBe(false)
    expect(headers.get('X-CSRF-Token')).toBe(init?.method === 'GET' ? null : 'session csrf')
    expect(headers.get('Idempotency-Key')).toBe(init?.method === 'POST' ? op.key : null)
    expect(init?.body).toBe(init?.method === 'POST' ? op.body : undefined)
  }
  expect(op.key).not.toBe(intent(target, request).key)
  expect(JSON.parse(op.body)).toEqual(request)
})
it('accepts only the exact 200 reconciliation envelope and rejects misleading negatives', async () => {
  const api = new TransferApi('csrf', vi.fn())
  const op = intent(target, request)
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ created: false }))
  vi.stubGlobal('fetch', fetch)
  expect(await api.reconcile(op)).toEqual({ created: false })
  for (const response of [
    Response.json({ created: false }, { status: 201 }),
    Response.json({ created: false }, { status: 404 }),
    Response.json({ created: false, status: report('upload') }),
    Response.json({ created: true }),
    Response.json({ created: true, status: { ...report('upload'), ticket: 'invalid' } }),
    Response.json({ created: 'false' }),
    new Response('{"created":true,"created":false}', {
      headers: { 'Content-Type': 'application/json' },
    }),
  ]) {
    fetch.mockResolvedValueOnce(response)
    await expect(api.reconcile(op)).rejects.toThrow()
  }
})
it('expires the session on an invalidated CSRF token and rejects unsafe paths locally', async () => {
  const expire = vi.fn()
  const api = new TransferApi('csrf', expire)
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ error: { code: 'csrf_invalid' } }, { status: 403 }))
  vi.stubGlobal('fetch', fetch)
  await expect(api.cancel('../remove')).rejects.toThrow(ProtocolFault)
  expect(fetch).not.toHaveBeenCalled()
  await expect(api.cancel(id)).rejects.toMatchObject({ code: 'csrf_invalid' })
  expect(expire).toHaveBeenCalledOnce()
})
it.each(['abc', ''])(
  'sends an exact File without browser credentials, including zero bytes',
  async (content) => {
    const file = new File([content], 'new')
    const ticket = grant('upload')
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(report('upload', 'succeeded', file.size)))
    vi.stubGlobal('fetch', fetch)
    const result = await dataRequest(
      target,
      { ...request, upload_bytes: String(file.size) },
      ticket,
      signal,
      file,
    )
    expect(result.kind).toBe('upload')
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(origin + '/transfer/v1/upload/' + id)
    expect(init).toMatchObject({
      method: 'PUT',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      mode: 'cors',
      referrerPolicy: 'strict-origin',
    })
    expect(init?.body).toBe(file)
    expect(Object.fromEntries(new Headers(init?.headers).entries())).toEqual({
      accept: 'application/json',
      authorization: 'Bearer ' + ticket.ticket,
      'content-type': 'application/octet-stream',
    })
  },
)
it.each(['Content-Encoding', 'Content-Range', 'Content-Type', 'X-DN7-Transfer-Id', 'redirect'])(
  'rejects a changed %s and cancels the unconsumed stream',
  async (header) => {
    const response = download()
    if (header === 'redirect') Object.defineProperty(response, 'redirected', { value: true })
    else response.headers.set(header, 'invalid')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(
      dataRequest(
        target,
        { ...ids, operation: 'download', path: 'new' },
        grant('download'),
        signal,
      ),
    ).rejects.toThrow(ProtocolFault)
    expect(response.bodyUsed).toBe(true)
  },
)
it('prevents a substituted File, disallowed host or aborted ticket from reaching the network', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const file = new File(['abc'], 'new')
  await expect(
    dataRequest(target, request, grant('upload'), signal, new File([], 'new')),
  ).rejects.toThrow()
  await expect(
    dataRequest({ ...target, permits: () => false }, request, grant('upload'), signal, file),
  ).rejects.toThrow()
  await expect(
    dataRequest(target, request, grant('upload'), AbortSignal.abort(), file),
  ).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})
it('returns only a complete list with the expected transfer identifier', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ transfer_id: id, entries: [] }))
    .mockResolvedValueOnce(Response.json({ transfer_id: ids.identity_id, entries: [] }))
  vi.stubGlobal('fetch', fetch)
  const list = () =>
    dataRequest(target, { ...ids, operation: 'list', path: '' }, grant('list'), signal)
  expect(await list()).toEqual({ kind: 'list', entries: [] })
  await expect(list()).rejects.toThrow(ProtocolFault)
})
