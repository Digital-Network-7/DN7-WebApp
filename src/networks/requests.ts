import { z } from 'zod'
import { readAgents, readStandby } from '../agent/client'
import { displayName, referenceOf, sameDevice, standbyStatus, type Binding } from '../agent/wire'
import { ApiProblem, registrationEnabled, request, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { LIST_BYTES, uuid } from '../api/wire'
import { readNetworks } from './api'
import type { Network } from './model'

const ref = { device_id: uuid, agent_id: uuid }
const base = {
  network_id: uuid,
  revision: z.number().int().positive().safe(),
  forwarding: z.literal(false),
}
const entry = z.strictObject({
  ...ref,
  device_name: displayName,
  requested_at: z.number().int().positive().max(253402300799),
  delivery: z.enum(['unassigned', 'pending', 'acknowledged']),
})
const mutation = z.strictObject({ ...base, ...ref, requested: z.boolean() })
export const pageSchema = z
  .strictObject({
    ...base,
    items: z.array(entry).max(64),
    next: uuid.nullable(),
  })
  .refine(({ items, next }) => {
    if (next !== null && (items.length !== 64 || items.at(-1)?.agent_id !== next)) return false
    return (
      new Set(items.map((d) => d.device_id)).size === items.length &&
      items.every((d, i) => i === 0 || d.agent_id > items[i - 1]!.agent_id)
    )
  })
export type Device = Binding & { device_name: string }
export type Intent = { item: Device; requested: boolean }
export type Review = { network: Network; page: z.infer<typeof pageSchema> }
function path(id: string, after = '') {
  if (!registrationEnabled()) throw new ApiProblem('not_found', 404)
  if (!uuid.safeParse(id).success || (after !== '' && !uuid.safeParse(after).success))
    throw new ApiProblem('invalid_input', 400)
  return 'networks/' + id + '/requests' + (after ? '?after=' + after : '')
}

export async function review(
  session: Session,
  id: string,
  signal: AbortSignal,
  after = '',
  expected?: number,
): Promise<Review> {
  const endpoint = path(id, after)
  const inventory = await readNetworks(session, signal)
  const network = inventory.items.find((row) => row.id === id)
  if (!network || (expected !== undefined && expected !== inventory.revision))
    throw new ApiProblem('inventory_changed', 412)
  const page = await request(endpoint, pageSchema, undefined, signal, {
    status: 200,
    errors: true,
    limit: LIST_BYTES,
  })
  await verifySession(session, signal)
  signal.throwIfAborted()
  if (page.network_id !== id || page.items.some((row) => row.agent_id <= after))
    throw new ApiProblem('invalid_response')
  if (page.revision !== inventory.revision) throw new ApiProblem('inventory_changed', 412)
  return { network, page }
}

// Standby and live metrics do not imply authorization. An unavailable list
// prevents new requests only. Withdrawal needs no online device or route.
export async function available(session: Session, current: Review, signal: AbortSignal) {
  if (!registrationEnabled() || current.network.state !== 'eligible')
    throw new ApiProblem('operation_conflict', 409)
  const first = await readAgents(signal)
  // The live view is bounded by the listener. Never walk the offline
  // directory to find a candidate on a later page.
  const filter = first.next_cursor ? 'online' : undefined
  const devices = filter ? await readAgents(signal, filter) : first
  const standby =
    devices.enabled && devices.items.some((d) => d.online)
      ? await readStandby(signal, filter)
      : undefined
  await verifySession(session, signal)
  signal.throwIfAborted()
  return devices.items
    .filter((d) => standbyStatus(d, standby) && !current.page.items.some((p) => sameDevice(d, p)))
    .map((d) => ({ ...referenceOf(d), device_name: d.device_name }))
}

export async function changeRequest(
  session: Session,
  current: Review,
  intent: Intent,
  signal: AbortSignal,
) {
  const { network, page } = current
  const endpoint = path(network.id)
  const { item, requested } = intent
  const present = page.items.some((row) => sameDevice(row, item))
  if (
    network.id !== page.network_id ||
    !pageSchema.safeParse(page).success ||
    typeof requested !== 'boolean' ||
    present === requested ||
    (requested && network.state !== 'eligible') ||
    !uuid.safeParse(item.device_id).success ||
    !uuid.safeParse(item.agent_id).success
  )
    throw new ApiProblem('invalid_input', 400)
  signal.throwIfAborted()
  const result = await request(
    endpoint,
    mutation,
    {
      method: 'PUT',
      csrf: session.csrf_token,
      version: page.revision,
      data: { ...referenceOf(item), requested, confirm: true },
    },
    signal,
    { status: 200, errors: true },
  )
  await verifySession(session, signal)
  signal.throwIfAborted()
  // A repeated intent can be on another page and have the same revision.
  if (
    !sameDevice(result, item) ||
    result.network_id !== network.id ||
    result.requested !== requested ||
    (result.revision !== page.revision + 1 && !(requested && result.revision === page.revision))
  )
    throw new ApiProblem('invalid_response')
  return result.revision
}
