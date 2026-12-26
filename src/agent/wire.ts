import { z } from 'zod'
import { decimal, ensure, timestamp, uuid } from '../api/wire'

const duration = z.int().positive().max(0xffffffff)
const count = decimal
const positive = count.refine((n) => n !== '0')
export const displayName = z
  .string()
  .min(1)
  .refine(
    (s) =>
      [...s].length <= 80 &&
      !/[\p{Cc}\u202a-\u202e\u2066-\u2069]|^\p{White_Space}|\p{White_Space}$/u.test(s),
  )
const reference = { device_id: uuid, agent_id: uuid }
const binding = z.strictObject(reference)
const preview = z
  .strictObject({
    pairing_id: uuid,
    preview_id: uuid,
    device_name: displayName,
    expires_at: timestamp,
    replace: binding.optional(),
  })
  .refine((p) => p.pairing_id !== p.preview_id)
const problem = z
  .strictObject({
    code: z.enum(['invalid', 'denied', 'conflict', 'busy']),
    retry_after_ms: duration.optional(),
  })
  .refine((p) => p.code === 'busy' || p.retry_after_ms === undefined)

const header = { v: z.literal(1), request_id: uuid }
export const ownerRequest = z.discriminatedUnion('type', [
  z.strictObject({
    ...header,
    type: z.literal('pairing.preview'),
    payload: z.strictObject({ code: z.string().regex(/^[0-9]{8}$/), replace: binding.optional() }),
  }),
  z.strictObject({
    ...header,
    type: z.literal('pairing.confirm'),
    payload: z.strictObject({ pairing_id: uuid, preview_id: uuid, confirm: z.literal(true) }),
  }),
  z.strictObject({ ...header, type: z.literal('agent.revoke'), payload: binding }),
])
export const ownerReply = z.discriminatedUnion('type', [
  z.strictObject({ ...header, type: z.literal('pairing.previewed'), payload: preview }),
  z.strictObject({
    ...header,
    type: z.literal('pairing.confirmed'),
    payload: z.strictObject({ pairing_id: uuid, binding }),
  }),
  z.strictObject({ ...header, type: z.literal('agent.revoke_confirmed'), payload: binding }),
  z.strictObject({ ...header, type: z.literal('owner.error'), payload: problem }),
])

export type Preview = z.infer<typeof preview>
export type Binding = z.infer<typeof binding>
export type Request = z.infer<typeof ownerRequest>
export type Reply = z.infer<typeof ownerReply>

export function referenceOf({ device_id, agent_id }: Binding): Binding {
  return { device_id, agent_id }
}
export function sameDevice(a?: Binding, b?: Binding) {
  return a?.device_id === b?.device_id && a?.agent_id === b?.agent_id
}

export function checkReply(request: Request, result: Reply) {
  ensure(result.request_id === request.request_id)
  if (result.type === 'owner.error') return result
  switch (request.type) {
    case 'pairing.preview':
      ensure(
        result.type === 'pairing.previewed' &&
          sameDevice(request.payload.replace, result.payload.replace),
      )
      break
    case 'pairing.confirm':
      ensure(
        result.type === 'pairing.confirmed' &&
          result.payload.pairing_id === request.payload.pairing_id,
      )
      break
    case 'agent.revoke':
      ensure(
        result.type === 'agent.revoke_confirmed' && sameDevice(request.payload, result.payload),
      )
      break
  }
  return result
}

const memory = z
  .strictObject({ total_bytes: positive, available_bytes: count })
  .refine((value) => BigInt(value.available_bytes) <= BigInt(value.total_bytes))
const disk = z
  .strictObject({ total_bytes: positive, used_bytes: count, available_bytes: count })
  .refine(
    (value) =>
      BigInt(value.used_bytes) + BigInt(value.available_bytes) <= BigInt(value.total_bytes),
  )
const network = z.strictObject({
  received_bytes: count,
  sent_bytes: count,
  receive_bps: count.optional(),
  send_bps: count.optional(),
})
export const metrics = z.strictObject({
  elapsed_ms: duration,
  cpu_busy_bp: z.int().min(0).max(10000).optional(),
  memory,
  root_filesystem: disk,
  network,
})
const device = z
  .strictObject({
    ...reference,
    device_name: displayName,
    online: z.boolean(),
    metrics: metrics.optional(),
  })
  .refine((item) => item.online || !item.metrics)
function completePage({ items, next_cursor }: { items: Binding[]; next_cursor?: string }) {
  return (
    next_cursor === undefined ||
    (items.length === 128 &&
      items.at(-1)?.device_id === next_cursor &&
      items.every((item, i) => i === 0 || item.device_id > items[i - 1]!.device_id))
  )
}
export const devices = z
  .strictObject({
    enabled: z.boolean(),
    items: z.array(device).max(128),
    next_cursor: uuid.optional(),
  })
  .refine(completePage)
  .refine(({ enabled, items }) => {
    return (
      (enabled || items.every((item) => !item.online)) &&
      new Set(items.map((item) => item.device_id)).size === items.length &&
      new Set(items.map((item) => item.agent_id)).size === items.length
    )
  })
export const standbyList = z
  .strictObject({
    items: z.array(z.strictObject({ ...reference, ready: z.boolean() })).max(128),
    next_cursor: uuid.optional(),
  })
  .refine(completePage)
  .refine(
    ({ items }) =>
      new Set(items.map((row) => row.device_id)).size === items.length &&
      new Set(items.map((row) => row.agent_id)).size === items.length,
  )
export type StandbyList = z.infer<typeof standbyList>
export function standbyStatus(item: AgentDevice, report?: StandbyList) {
  if (!item.online) return undefined
  return report?.items.find((row) => sameDevice(row, item))?.ready
}
export type AgentDevice = z.infer<typeof device>
export type Inventory = z.infer<typeof devices>
export type Metrics = z.infer<typeof metrics>
