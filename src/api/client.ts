import { fetchApi } from './transport'
import { stamp } from './clock'
import { z } from 'zod'
import { historySchema, type WindowSize } from '../account/history'
import { membershipSchema } from '../account/membership'
import { decodeSnapshot, ProtocolFault, readJSON } from './wire'
import {
  deviceSchema,
  identitySchema,
  pageSchema,
  sessionSchema,
  validSshUsername,
  type Catalog,
  type Device,
  type Identity,
  type NewDevice,
  type NewIdentity,
  type Session,
} from './models'

export class ApiProblem extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
  ) {
    super('DN7 request failed')
  }
  get isExpired() {
    return this.status === 401 || this.code === 'csrf_invalid'
  }
}
// The request may have committed before the client lost the response.
export function unconfirmedWrite(error: unknown) {
  return (
    !(error instanceof ApiProblem) ||
    error.status === 0 ||
    error.status === 408 ||
    error.status >= 500 ||
    error.code === 'invalid_response'
  )
}
type Mutation = {
  method: 'POST' | 'PUT' | 'DELETE'
  data?: unknown
  csrf?: string
  version?: number
}
const problemSchema = z.object({ error: z.object({ code: z.string() }) })
const strictProblem = z.strictObject({ error: z.strictObject({ code: z.string() }) })

export async function request<T>(
  path: string,
  result: z.ZodType<T>,
  mutation?: Mutation,
  signal?: AbortSignal,
  strict?: {
    status: 200 | 201 | 202 | 204
    limit?: number
    errors?: boolean
    etag?: (value: T) => string
  },
): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' })
  if (mutation?.csrf) headers.set('X-CSRF-Token', mutation.csrf)
  if (mutation?.data !== undefined) headers.set('Content-Type', 'application/json')
  if (mutation?.version !== undefined) headers.set('If-Match', '"' + mutation.version + '"')
  const timeout = AbortSignal.timeout(15_000)
  try {
    const response = await fetchApi(path, {
      method: mutation?.method ?? 'GET',
      headers,
      body: mutation?.data === undefined ? undefined : JSON.stringify(mutation.data),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const json =
      response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ===
      'application/json'
    if (!response.ok) {
      // Some optional policies distinguish an explicit not_found from an
      // unreadable response. A proxy's HTML 404 must never act as an opt-out.
      if (strict?.errors) {
        let code = 'invalid_response'
        try {
          code = decodeSnapshot(await readJSON(response, strict.limit), strictProblem, strict.limit)
            .error.code
        } catch {
          // Retain the HTTP status so even a malformed 401 ends this session.
        }
        throw new ApiProblem(code, response.status)
      }
      const problem = json ? problemSchema.safeParse(await response.json().catch(() => null)) : null
      throw new ApiProblem(
        problem?.success ? problem.data.error.code : 'unavailable',
        response.status,
      )
    }
    if (response.status !== 204 && !json) throw new ApiProblem('invalid_response')
    if (strict) {
      if (response.status !== strict.status) throw new ApiProblem('invalid_response')
      if (response.status !== 204) {
        const data = decodeSnapshot(await readJSON(response, strict.limit), result, strict.limit)
        if (strict.etag && response.headers.get('ETag') !== strict.etag(data))
          throw new ApiProblem('invalid_response')
        return data
      }
    }
    const parsed = result.safeParse(
      response.status === 204 ? undefined : await response.json().catch(() => null),
    )
    if (!parsed.success) throw new ApiProblem('invalid_response')
    return parsed.data
  } catch (e) {
    if (e instanceof ApiProblem) throw e
    if (e instanceof ProtocolFault) throw new ApiProblem('invalid_response')
    throw new ApiProblem(timeout.aborted ? 'timeout' : 'network')
  }
}

async function list<T extends { id: string }>(
  path: 'devices' | 'identities',
  schema: z.ZodType<T>,
  signal?: AbortSignal,
) {
  const all = new Map<string, T>()
  const result = pageSchema(schema)
  let after: string | null = null
  do {
    const url: string = after ? path + '?after=' + encodeURIComponent(after) : path
    const page: { items: T[]; next_cursor: string | null } = await request(
      url,
      result,
      undefined,
      signal,
    )
    for (const item of page.items) {
      if (all.has(item.id)) throw new ApiProblem('invalid_response')
      all.set(item.id, item)
    }
    const cursor = page.next_cursor
    if (
      cursor &&
      (cursor === after || cursor !== page.items.at(-1)?.id || (after && cursor < after))
    ) {
      throw new ApiProblem('invalid_response')
    }
    after = cursor
  } while (after)
  return Array.from(all.values())
}

export const me = (signal?: AbortSignal) => request('auth/me', sessionSchema, undefined, signal)

export const registrationEnabled = () => !import.meta.env.VITE_DN7_API_ORIGIN

export async function authenticate(action: 'login' | 'register', email: string, password: string) {
  if (action === 'register' && !registrationEnabled())
    throw new ApiProblem('registration_closed', 403)
  return request('auth/' + action, sessionSchema, { method: 'POST', data: { email, password } })
}

export const logout = (session: Session) =>
  request('auth/logout', z.undefined(), { method: 'POST', csrf: session.csrf_token })

export async function catalog(session: Session, signal?: AbortSignal): Promise<Catalog> {
  const [devices, identities] = await Promise.all([
    list('devices', deviceSchema, signal),
    list('identities', identitySchema, signal),
  ])
  await verifySession(session, signal)
  return { devices, identities }
}

export type RefreshAddress = (signal?: AbortSignal) => Promise<void>

// A browser tab can switch accounts while an earlier request is in flight.
export async function verifySession(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  const verified = await me(signal)
  if (verified.user.id !== session.user.id || verified.csrf_token !== session.csrf_token) {
    throw new ApiProblem('session_changed', 401)
  }
  // Only selected reads opt in. A changed login must never update a name,
  // and a plain session response has no revision to publish on its own.
  if (refreshAddress && verified.user.email !== session.user.email) {
    signal?.throwIfAborted()
    await refreshAddress(signal)
  }
  return verified
}
async function readMembership(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  const data = await request('account/membership', membershipSchema, undefined, signal, {
    status: 200,
  })
  const verified = await verifySession(session, signal, refreshAddress)
  if (data.plan !== verified.user.plan) throw new ApiProblem('invalid_response')
  return data
}

export async function membership(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  const started = stamp()
  const data = await readMembership(session, signal, refreshAddress)
  const end = (data.period?.ends_at ?? Infinity) * 1000
  // Only a boundary crossed during this read warrants an immediate second
  // snapshot. A client clock ahead of Server must not start a refresh loop.
  const crossed = started.wall < end && Date.now() >= end
  const measured = data.usage && performance.now() - started.mono >= end - data.usage.as_of * 1000
  if (!crossed && !measured) return data
  signal?.throwIfAborted()
  const current = await readMembership(session, signal, refreshAddress)
  if (current.revision < data.revision) throw new ApiProblem('invalid_response')
  return current
}

export async function usageHistory(session: Session, limit: WindowSize, signal: AbortSignal) {
  const data = await request(
    'account/usage?limit=' + limit,
    historySchema(limit),
    undefined,
    signal,
    { status: 200 },
  )
  await verifySession(session, signal)
  return data
}

function resource<T extends { id: string; version: number }, Input>(
  path: string,
  schema: z.ZodType<T>,
  valid?: (data: Input) => boolean,
) {
  return {
    async save(session: Session, data: Input, existing?: T) {
      if (valid && !valid(data)) throw new ApiProblem('invalid_input', 400)
      const response = await request(
        existing ? path + '/' + existing.id : path,
        schema,
        {
          method: existing ? 'PUT' : 'POST',
          data,
          csrf: session.csrf_token,
          version: existing?.version,
        },
        undefined,
        existing ? undefined : { status: 201 },
      )
      if (existing && (existing.id !== response.id || response.version <= existing.version))
        throw new ApiProblem('invalid_response')
      return response
    },
    remove: (session: Session, existing: T) =>
      request(path + '/' + existing.id, z.undefined(), {
        method: 'DELETE',
        csrf: session.csrf_token,
        version: existing.version,
      }),
  }
}
export const devices = resource<Device, NewDevice>('devices', deviceSchema)
export const identities = resource<Identity, NewIdentity>('identities', identitySchema, (data) =>
  validSshUsername(data.username),
)
