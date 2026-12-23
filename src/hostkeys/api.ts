import { ApiProblem, request, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { encoder, uuid } from '../api/wire'
import {
  bound,
  decision,
  limit,
  record,
  sameTarget,
  type Action,
  type Binding,
  type HostKey,
} from './model'

const strict = {
  status: 200,
  limit,
  errors: true,
  etag: (value: HostKey) => '"' + value.version + '"',
} as const

function endpoint({ device, identity }: Binding) {
  if (
    !uuid.safeParse(device.id).success ||
    !uuid.safeParse(identity.id).success ||
    device.identity_id !== identity.id
  )
    throw new ApiProblem('invalid_input')
  return 'host-keys/' + device.id
}

// Null is an explicit absence of a user decision. Only the independently
// authorized terminal and file capabilities can enable actual connections.
export async function readKey(session: Session, binding: Binding, signal: AbortSignal) {
  let value: HostKey | null = null
  try {
    value = await request(endpoint(binding), record, undefined, signal, strict)
  } catch (error) {
    if (!(error instanceof ApiProblem && error.status === 404 && error.code === 'not_found'))
      throw error
  }
  signal.throwIfAborted()
  await verifySession(session, signal)
  if (value && !bound(binding, value.target)) throw new ApiProblem('version_conflict')
  return value
}

// Keep the exact approved tuple throughout both awaits. Never reconstruct it
// from an updated catalog or issue a second write after an ambiguous result.
export async function decide(
  session: Session,
  binding: Binding,
  reviewed: HostKey,
  action: Action,
  signal: AbortSignal,
) {
  const parsed = record.safeParse(reviewed)
  if (!parsed.success) throw new ApiProblem('invalid_input')
  const current = parsed.data
  if (
    !bound(binding, current.target) ||
    action !== (current.state === 'trusted' ? 'revoke' : 'confirm') ||
    current.version === Number.MAX_SAFE_INTEGER
  )
    throw new ApiProblem('invalid_input')
  const path = endpoint(binding)
  const data = decision.parse({ action, target: current.target })
  if (encoder.encode(JSON.stringify(data)).length > limit) throw new ApiProblem('invalid_input')
  signal.throwIfAborted()
  await verifySession(session, signal)
  signal.throwIfAborted()
  const response = await request(
    path,
    record,
    {
      method: 'PUT',
      csrf: session.csrf_token,
      version: current.version,
      data,
    },
    signal,
    strict,
  )
  signal.throwIfAborted()
  await verifySession(session, signal)
  if (
    response.version !== current.version + 1 ||
    response.state !== (action === 'confirm' ? 'trusted' : 'revoked') ||
    !sameTarget(current.target, response.target) ||
    !bound(binding, response.target)
  )
    throw new ApiProblem('invalid_response')
  return response
}
