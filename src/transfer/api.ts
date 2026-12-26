import { z } from 'zod'
import { ApiProblem } from '../api/client'
import { fetchApi } from '../api/transport'
import { decode, decodeList, ensure, LIST_BYTES, ProtocolFault, readJSON, uuid } from '../api/wire'
import {
  allowed,
  capabilities,
  create,
  destination,
  issued,
  decodeListing,
  status,
  type Create,
  type Issued,
  type Target,
} from './wire'

const control = 'transfers'
const failure = z.strictObject({ error: z.strictObject({ code: z.string() }) })
const reconciliation = z.discriminatedUnion('created', [
  z.strictObject({ created: z.literal(false) }),
  z.strictObject({ created: z.literal(true), status }),
])

export interface Intent {
  key: string
  body: string
  request: Create
}
export function intent(target: Target, request: Create): Intent {
  const body = JSON.stringify(request)
  const parsed = decode(body, create)
  allowed(target, parsed)
  return { body, key: crypto.randomUUID(), request: parsed }
}
export class TransferApi {
  constructor(
    private readonly csrf: string,
    private readonly expire: () => void,
  ) {}
  private async request(
    path: string,
    method: 'GET' | 'POST' | 'DELETE',
    op?: Intent,
    stop?: AbortSignal,
  ) {
    const headers = new Headers({ Accept: 'application/json' })
    if (method !== 'GET') headers.set('X-CSRF-Token', this.csrf)
    if (op) {
      headers.set('Idempotency-Key', op.key)
      headers.set('Content-Type', 'application/json')
    }
    const timeout = AbortSignal.timeout(12_000)
    try {
      const response = await fetchApi(control + path, {
        method,
        headers,
        body: op?.body,
        signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
        keepalive: method === 'DELETE',
      })
      if (!response.ok) {
        let code = 'unavailable'
        try {
          code = decode(await readJSON(response), failure).error.code
        } catch {
          /* Sanitize all unexpected responses. */
        }
        const error = new ApiProblem(code, response.status)
        if (error.isExpired) this.expire()
        throw error
      }
      ensure(response.status === (path === '' ? 201 : 200))
      return await readJSON(response, path === '/capabilities' ? LIST_BYTES : undefined)
    } catch (e) {
      if (e instanceof ApiProblem || e instanceof ProtocolFault) throw e
      throw new ApiProblem(timeout.aborted ? 'timeout' : 'network')
    }
  }
  async capabilities(signal?: AbortSignal) {
    return decodeList(await this.request('/capabilities', 'GET', undefined, signal), capabilities)
      .items
  }
  async issue(op: Intent) {
    return decode(await this.request('', 'POST', op), issued)
  }
  async recover(op: Intent) {
    return decode(await this.request('/status', 'POST', op), status)
  }
  // Unlike /status, a negative result prevents a late create under this key.
  async reconcile(op: Intent) {
    return decode(await this.request('/reconcile', 'POST', op), reconciliation)
  }
  async status(id: string, signal?: AbortSignal) {
    ensure(uuid.safeParse(id).success)
    return decode(await this.request('/' + id, 'GET', undefined, signal), status)
  }
  async cancel(id: string) {
    ensure(uuid.safeParse(id).success)
    return decode(await this.request('/' + id, 'DELETE'), status)
  }
}

// No browser session headers cross the data-plane boundary. Use a File
// directly so the browser computes Content-Length, including for 0 bytes.
export async function dataRequest(
  target: Target,
  request: Create,
  grant: Issued,
  signal: AbortSignal,
  file?: File,
) {
  signal.throwIfAborted()
  destination(target, request, grant)
  const upload = request.operation === 'upload'
  if (upload)
    ensure(file && Number.isSafeInteger(file.size) && String(file.size) === request.upload_bytes)
  else ensure(!file)
  const type = 'application/octet-stream'
  const headers = new Headers({
    Authorization: 'Bearer ' + grant.ticket,
    Accept: request.operation === 'download' ? type : 'application/json',
  })
  if (upload) headers.set('Content-Type', type)
  const response = await fetch(grant.relay_url, {
    method: upload ? 'PUT' : 'GET',
    headers,
    signal,
    body: file,
    credentials: 'omit',
    mode: 'cors',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'strict-origin',
  })
  try {
    ensure(!response.redirected && response.status === 200)
    if (request.operation === 'download') {
      ensure(response.headers.get('X-DN7-Transfer-Id') === grant.transfer_id)
      ensure(response.headers.get('Content-Type')?.toLowerCase() === type)
      ensure(!response.headers.has('Content-Encoding') && !response.headers.has('Content-Range'))
      return { kind: 'download' as const, response }
    }
    if (upload) {
      const record = decode(await readJSON(response), status)
      ensure(record.transfer_id === grant.transfer_id && record.operation === 'upload')
      return { kind: 'upload' as const, record }
    }
    const result = decodeListing(await readJSON(response, LIST_BYTES))
    ensure(result.transfer_id === grant.transfer_id)
    return { kind: 'list' as const, entries: result.entries }
  } catch {
    void response.body?.cancel().catch(() => {})
    throw new ProtocolFault()
  }
}
