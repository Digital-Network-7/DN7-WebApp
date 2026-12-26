import { z } from 'zod'
import { ApiProblem, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { fetchApi } from '../api/transport'
import { decode, decodeList, ensure, LIST_BYTES, ProtocolFault, readJSON, uuid } from '../api/wire'
import {
  type Binding,
  type Inventory,
  type Preview,
  type Request,
  checkReply,
  devices,
  ownerReply,
  ownerRequest,
  standbyList,
  referenceOf,
} from './wire'

const base = 'agent/'
const routes = {
  'pairing.preview': 'pairing/preview',
  'pairing.confirm': 'pairing/confirm',
  'agent.revoke': 'revoke',
} as const
const statuses = { invalid: 400, denied: 403, conflict: 409, busy: 429 } as const
const ordinary = z.strictObject({ error: z.strictObject({ code: z.string() }) })

export class AgentProblem extends ApiProblem {
  constructor(
    code: keyof typeof statuses,
    readonly delay?: number,
  ) {
    super('agent_' + code, statuses[code])
  }
}
function reject(response: Response, content: string) {
  if (response.status === 401) throw new ApiProblem('unauthorized', 401)
  let code = 'unavailable'
  try {
    code = decode(content, ordinary).error.code
  } catch {
    /* Non-JSON or unexpected bodies are never displayed. */
  }
  throw new ApiProblem(code, response.status)
}

async function request(route: string, body?: string, csrf?: string, stop?: AbortSignal) {
  const headers = new Headers({ Accept: 'application/json' })
  if (body !== undefined) {
    ensure(csrf)
    headers.set('Content-Type', 'application/json')
    headers.set('X-CSRF-Token', csrf)
  }
  const timeout = AbortSignal.timeout(12_000)
  try {
    const response = await fetchApi(base + route, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      signal: stop ? AbortSignal.any([timeout, stop]) : timeout,
    })
    if (response.status === 401) throw new ApiProblem('unauthorized', 401)
    const content = await readJSON(response, !body && response.ok ? LIST_BYTES : undefined)
    return { response, content }
  } catch (error) {
    if (error instanceof ApiProblem || error instanceof ProtocolFault) throw error
    throw new ApiProblem(timeout.aborted ? 'timeout' : 'network')
  }
}

export type Position = { after: string } | { from: string }
type Selector = Position | 'online'

function suffix(selector?: Selector) {
  if (!selector) return ''
  if (selector === 'online') return '?online=1'
  const id = 'after' in selector ? selector.after : selector.from
  ensure(uuid.safeParse(id).success)
  return ('after' in selector ? '?after=' : '?from=') + id
}

function checkPage<T extends { items: Binding[]; next_cursor?: string }>(
  data: T,
  selector?: Selector,
) {
  if (selector === 'online') ensure(!data.next_cursor)
  if (selector) {
    let previous = ''
    for (const { device_id: id } of data.items) {
      ensure(id > previous)
      if (selector !== 'online')
        ensure('after' in selector ? id > selector.after : id >= selector.from)
      previous = id
    }
  }
  return data
}

export async function readAgents(signal: AbortSignal, selector?: Selector): Promise<Inventory> {
  const { response, content } = await request(
    'devices' + suffix(selector),
    undefined,
    undefined,
    signal,
  )
  if (!response.ok) reject(response, content)
  ensure(response.status === 200)
  const data = checkPage(decodeList(content, devices), selector)
  if (selector === 'online') ensure(data.items.every((item) => item.online))
  return data
}

// Standby is optional. Never let its absence or failure hide a revocable binding.
export async function readStandby(signal: AbortSignal, selector?: Selector) {
  try {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(4000)])
    const { response, content } = await request(
      'routes' + suffix(selector),
      undefined,
      undefined,
      stop,
    )
    if (response.status !== 200) return undefined
    return checkPage(decodeList(content, standbyList), selector)
  } catch (error) {
    if (error instanceof ApiProblem && error.isExpired) throw error
    return undefined
  }
}

// A continuation can become empty between polls. Recheck the login before
// falling back once, then publish the directory, standby and position together.
export async function readDirectory(
  session: Session,
  signal: AbortSignal,
  requested: Position | null,
) {
  let position = requested
  let data = await readAgents(signal, position ?? undefined)
  signal.throwIfAborted()
  if (position && !data.items.length) {
    await verifySession(session, signal)
    signal.throwIfAborted()
    position = null
    data = await readAgents(signal)
    signal.throwIfAborted()
  }
  const report =
    data.enabled && data.items.some((item) => item.online)
      ? await readStandby(signal, position ?? undefined)
      : undefined
  signal.throwIfAborted()
  if (requested || data.enabled || data.items.length) await verifySession(session, signal)
  return { data, report, position }
}

export class Owner {
  constructor(private readonly csrf: string) {}
  private async post(message: Request) {
    const body = JSON.stringify(message)
    decode(body, ownerRequest)
    const { response, content } = await request(routes[message.type], body, this.csrf)
    if (!response.ok) {
      try {
        const reply = checkReply(message, decode(content, ownerReply))
        ensure(reply.type === 'owner.error' && statuses[reply.payload.code] === response.status)
        throw new AgentProblem(reply.payload.code, reply.payload.retry_after_ms)
      } catch (e) {
        if (e instanceof AgentProblem) throw e
        reject(response, content)
      }
    }
    ensure(response.status === 200)
    const result = checkReply(message, decode(content, ownerReply))
    ensure(result.type !== 'owner.error')
    return result
  }
  async preview(code: string, replace?: Binding) {
    const result = await this.post({
      v: 1,
      type: 'pairing.preview',
      request_id: crypto.randomUUID(),
      payload: { code, replace: replace && referenceOf(replace) },
    })
    ensure(result.type === 'pairing.previewed')
    return result.payload
  }
  async confirm(preview: Preview) {
    ensure(Date.parse(preview.expires_at) > Date.now())
    const result = await this.post({
      v: 1,
      type: 'pairing.confirm',
      request_id: crypto.randomUUID(),
      payload: {
        pairing_id: preview.pairing_id,
        preview_id: preview.preview_id,
        confirm: true,
      },
    })
    ensure(result.type === 'pairing.confirmed')
    const binding = result.payload.binding
    if (preview.replace)
      ensure(
        binding.device_id === preview.replace.device_id &&
          binding.agent_id !== preview.replace.agent_id,
      )
    return binding
  }
  async revoke(agent: Binding) {
    const result = await this.post({
      v: 1,
      type: 'agent.revoke',
      request_id: crypto.randomUUID(),
      payload: referenceOf(agent),
    })
    ensure(result.type === 'agent.revoke_confirmed')
    return result.payload
  }
}
