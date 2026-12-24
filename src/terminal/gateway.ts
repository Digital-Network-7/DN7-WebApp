import { z } from 'zod'
import { decodeList, readJSON, LIST_BYTES } from '../api/wire'
import { ApiProblem } from '../api/client'
import { fetchApi } from '../api/transport'
import {
  type Create,
  type Issued,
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
    options: { body?: string; key?: string; generation?: string; stop?: AbortSignal } = {},
  ) {
    const { body, key, generation, stop } = options
    const headers = new Headers({ Accept: 'application/json' })
    if (method !== 'GET') headers.set('X-CSRF-Token', this.csrf)
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (key) headers.set('Idempotency-Key', key)
    if (generation) headers.set('X-Ticket-Generation', generation)
    const timeout = AbortSignal.timeout(12_000)
    const signal = stop ? AbortSignal.any([timeout, stop]) : timeout
    try {
      const response = await fetchApi('sessions' + path, {
        method,
        body,
        headers,
        signal,
      })
      if (!response.ok) {
        let code = 'unavailable'
        try {
          const value: unknown = JSON.parse(await readJSON(response))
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
  async capabilities(stop?: AbortSignal) {
    const response = await this.request('/capabilities', 'GET', 200, { stop })
    return decodeList(await readJSON(response, LIST_BYTES), grants).items
  }
  async authorize(request: Create, stop?: AbortSignal): Promise<Issued> {
    stop?.throwIfAborted()
    const validated = createSchema.safeParse(request)
    if (!validated.success) throw new ProtocolFault()
    const key = crypto.randomUUID()
    const body = JSON.stringify(validated.data)
    try {
      const response = await this.request('', 'POST', 201, { body, key })
      return decode(await readJSON(response), issuedSchema)
    } catch (error) {
      if (error instanceof ProtocolFault || (error instanceof ApiProblem && error.status !== 0))
        throw error
      stop?.throwIfAborted()
      // An uncertain write is not a reason to create another session. Reuse
      // this operation's exact request for one status check and at most one
      // atomic ticket rotation, only when the original is still unspent.
      try {
        const check = await this.request('/status', 'POST', 200, { body, key })
        const status = decode(await readJSON(check), statusSchema)
        if (stop?.aborted) {
          await this.revoke(status.session_id)
          throw new ApiProblem('uncertain')
        }
        if (status.state !== 'issued' || status.generation !== '1')
          throw new ApiProblem('uncertain')
        const response = await this.request('/replace', 'POST', 200, {
          body,
          key,
          generation: status.generation,
        })
        const next = decode(await readJSON(response), issuedSchema)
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
