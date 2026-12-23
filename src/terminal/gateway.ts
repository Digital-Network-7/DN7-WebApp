import { z } from 'zod'
import { ApiProblem } from '../api/client'
import {
  type Create,
  type Issued,
  MESSAGE_BYTES,
  ProtocolFault,
  createSchema,
  decode,
  issuedSchema,
  statusSchema,
  relayUrl,
  uuid,
} from './wire'

export interface Authority {
  authorize: (request: Create, stop?: AbortSignal) => Promise<Issued>
  revoke: (sessionId: string) => Promise<void>
}

const capability = z.strictObject({
  device_id: uuid,
  identity_id: uuid,
  device_version: z.int().positive(),
  identity_version: z.int().positive(),
  relay_url: relayUrl,
})
const grants = z.strictObject({ items: z.array(capability) })
export type Capability = z.infer<typeof capability>

async function text(response: Response) {
  if (
    !response.body ||
    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  )
    throw new ProtocolFault()
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let bytes = 0
  const payload = new Uint8Array(MESSAGE_BYTES)
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.length
      if (bytes > MESSAGE_BYTES) {
        void reader.cancel().catch(() => {})
        throw new ProtocolFault()
      }
      payload.set(part.value, bytes - part.value.length)
    }
    try {
      return decoder.decode(payload.subarray(0, bytes))
    } catch {
      throw new ProtocolFault()
    }
  } finally {
    reader.releaseLock()
  }
}

export class Gateway implements Authority {
  private readonly csrf: string
  private readonly expire: () => void

  constructor(csrf: string, expire: () => void) {
    this.csrf = csrf
    this.expire = expire
  }
  private async request(
    path: string,
    method: 'POST' | 'DELETE' | 'GET',
    expected: number,
    body?: string,
    key?: string,
    generation?: string,
  ) {
    const headers = new Headers({ Accept: 'application/json' })
    if (method !== 'GET') headers.set('X-CSRF-Token', this.csrf)
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (key) headers.set('Idempotency-Key', key)
    if (generation) headers.set('X-Ticket-Generation', generation)
    const signal = AbortSignal.timeout(12_000)
    try {
      const response = await fetch('/api/v1/sessions' + path, {
        method,
        body,
        headers,
        signal,
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      })
      if (!response.ok) {
        let code = 'unavailable'
        try {
          const value: unknown = JSON.parse(await text(response))
          const result = z.object({ error: z.object({ code: z.string() }) }).safeParse(value)
          if (result.success) code = result.data.error.code
        } catch {
          /* The status remains authoritative. */
        }
        const error = new ApiProblem(code, response.status)
        if (error.isExpired) this.expire()
        throw error
      }
      if (response.status !== expected) throw new ProtocolFault()
      return response
    } catch (error) {
      if (error instanceof ApiProblem || error instanceof ProtocolFault) throw error
      throw new ApiProblem(signal.aborted ? 'timeout' : 'network')
    }
  }
  async capabilities() {
    const response = await this.request('/capabilities', 'GET', 200)
    const parsed = grants.safeParse(await response.json().catch(() => null))
    if (!parsed.success) throw new ProtocolFault()
    return parsed.data.items
  }
  async authorize(request: Create, stop?: AbortSignal): Promise<Issued> {
    stop?.throwIfAborted()
    const validated = createSchema.safeParse(request)
    if (!validated.success) throw new ProtocolFault()
    const key = crypto.randomUUID()
    const body = JSON.stringify(validated.data)
    try {
      const response = await this.request('', 'POST', 201, body, key)
      return decode(await text(response), issuedSchema)
    } catch (error) {
      if (error instanceof ProtocolFault || (error instanceof ApiProblem && error.status !== 0))
        throw error
      stop?.throwIfAborted()
      // An uncertain write is not a reason to create another session. Reuse
      // this operation's exact request for one status check and at most one
      // atomic ticket rotation, only when the original is still unspent.
      try {
        const check = await this.request('/status', 'POST', 200, body, key)
        const status = decode(await text(check), statusSchema)
        if (stop?.aborted) {
          await this.revoke(status.session_id)
          throw new ApiProblem('uncertain')
        }
        if (status.state !== 'issued' || status.generation !== '1')
          throw new ApiProblem('uncertain')
        const response = await this.request('/replace', 'POST', 200, body, key, status.generation)
        const next = decode(await text(response), issuedSchema)
        if (next.session_id !== status.session_id) throw new ProtocolFault()
        return next
      } catch {
        throw new ApiProblem('uncertain')
      }
    }
  }
  async revoke(sessionId: string) {
    if (!uuid.safeParse(sessionId).success) throw new ProtocolFault()
    await this.request('/' + sessionId, 'DELETE', 204)
  }
}
