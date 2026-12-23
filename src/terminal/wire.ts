import { z } from 'zod'
import tr46 from 'tr46'

export const MESSAGE_BYTES = 16 * 1024
export const FRAME_BYTES = 32 * 1024
export const INPUT_BYTES = 64 * 1024
export const OUTPUT_BYTES = 256 * 1024
export const U64_MAX = (1n << 64n) - 1n
const encoder = new TextEncoder()

export class ProtocolFault extends Error {
  constructor() {
    super('Invalid DN7 V1 message')
  }
}
function ensure(condition: unknown): asserts condition {
  if (!condition) throw new ProtocolFault()
}

const scalar = (value: string) => !/[\uD800-\uDFFF]/u.test(value)
// Keep original member and number spellings until the strict schema has run.
// The V1 objects never contain arrays, null or negative/fractional numbers.
export function decode<T>(wire: string, schema: z.ZodType<T>): T {
  ensure(wire.length <= MESSAGE_BYTES && encoder.encode(wire).length <= MESSAGE_BYTES)
  try {
    let members = 0
    const result: unknown = JSON.parse(wire, (key: string, v: unknown) => {
      ensure(scalar(key) && v !== null && !Array.isArray(v))
      if (typeof v === 'string') ensure(scalar(v))
      if (typeof v === 'object') members += Object.keys(v).length
      return v
    })
    const skeleton = wire.replace(/"(?:[^"\\]|\\.)*"/g, '""')
    ensure(!/[.+-]|\de/i.test(skeleton))
    ensure((skeleton.match(/""\s*:/g)?.length ?? 0) === members)
    const parsed = schema.safeParse(result)
    ensure(parsed.success)
    return parsed.data
  } catch {
    throw new ProtocolFault()
  }
}

export const uuid = z
  .string()
  .regex(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
const decimal = z
  .string()
  .regex(/^(0|[1-9]\d{0,19})$/)
  .refine((value) => value.length <= 20 && /^\d+$/.test(value) && BigInt(value) <= U64_MAX)
const timestamp = z
  .string()
  .refine(
    (value) =>
      value.length === 24 &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
  )
const ticket = z
  .string()
  .min(1)
  .refine((value) => scalar(value) && encoder.encode(JSON.stringify(value)).length <= 4096)
const reason = z.enum(['user', 'revoked', 'exit', 'timeout', 'disconnected', 'error'])
export const dimensions = z.strictObject({
  cols: z.int().min(1).max(1000),
  rows: z.int().min(1).max(500),
})
const version = z.literal(1)

function validHost(name: string) {
  if (name.length > 253) return false
  if (z.ipv4().safeParse(name).success) return true
  const labels = name.split('.')
  if (/^(?:[0-9]+|0x[0-9a-f]*)$/i.test(labels.at(-1)!)) return false
  return (
    labels.every((l) => /^[a-z0-9-]{1,63}$/i.test(l) && !l.startsWith('-') && !l.endsWith('-')) &&
    tr46.toASCII(name, { checkBidi: true, checkJoiners: true }) === name.toLowerCase()
  )
}
export function validRelayUrl(raw: string) {
  const parts =
    /^wss:\/\/(?:\[([0-9a-fA-F:.]+)\]|([a-zA-Z0-9.-]+))(?::([0-9]+))?\/ws\/v1\/terminal$/.exec(raw)
  if (!parts) return false
  const [, ipv6, name, port] = parts
  if (port !== undefined && !(Number(port) > 0 && Number(port) <= 65535)) return false
  if (!(ipv6 ? z.ipv6().safeParse(ipv6).success : name && validHost(name))) return false
  try {
    return new URL(raw).protocol === 'wss:'
  } catch {
    return false
  }
}
export const relayUrl = z.string().refine(validRelayUrl)

export const createSchema = z.strictObject({
  device_id: uuid,
  identity_id: uuid,
  purpose: z.literal('terminal'),
  terminal: dimensions,
})
export const issuedSchema = z.strictObject({
  session_id: uuid,
  ticket,
  relay_url: relayUrl,
  expires_at: timestamp,
})
export const statusSchema = z.strictObject({
  session_id: uuid,
  state: z.enum(['issued', 'attaching', 'connecting', 'ready', 'closing', 'closed', 'failed']),
  generation: decimal,
})
const knownCodes = z.enum([
  'protocol.unsupported_version',
  'protocol.unknown_type',
  'protocol.invalid_state',
  'auth.invalid_grant',
  'relay.unavailable',
  'agent.route_pending',
  'agent.route_changed',
  'agent.offline',
  'ssh.host_key_unknown',
  'ssh.host_key_changed',
  'ssh.authentication_failed',
  'terminal.slow_consumer',
])
const relayError = z
  .strictObject({ code: z.string(), fatal: z.boolean(), retryable: z.boolean() })
  .transform((p) => {
    const code = knownCodes.safeParse(p.code)
    return {
      code: code.success ? code.data : ('unknown' as const),
      fatal: p.fatal,
      retryable: code.success && p.retryable,
    }
  })
export const relaySchema = z.discriminatedUnion('type', [
  z.strictObject({
    v: version,
    type: z.literal('session.ready'),
    request_id: uuid,
    payload: z.strictObject({
      session_id: uuid,
      ...dimensions.shape,
      output_window_bytes: z.literal(OUTPUT_BYTES),
    }),
  }),
  z.strictObject({
    v: version,
    type: z.literal('session.closed'),
    payload: z.strictObject({ reason, exit_code: z.int().min(0).max(0xffffffff).optional() }),
  }),
  z.strictObject({
    v: version,
    type: z.literal('error'),
    request_id: uuid.optional(),
    payload: relayError,
  }),
])
export const clientSchema = z.discriminatedUnion('type', [
  z.strictObject({
    v: version,
    type: z.literal('session.attach'),
    request_id: uuid,
    payload: z.strictObject({ session_id: uuid, ticket }),
  }),
  z.strictObject({ v: version, type: z.literal('terminal.resize'), payload: dimensions }),
  z.strictObject({
    v: version,
    type: z.literal('terminal.ack'),
    payload: z.strictObject({ consumed_bytes: decimal }),
  }),
  z.strictObject({
    v: version,
    type: z.literal('session.close'),
    payload: z.strictObject({ reason }),
  }),
])
export type Dimensions = z.infer<typeof dimensions>
export type Create = z.infer<typeof createSchema>
export type Issued = z.infer<typeof issuedSchema>
export type RelayMessage = z.infer<typeof relaySchema>
export type ClientMessage = z.infer<typeof clientSchema>
export type RelayCode = z.infer<typeof relayError>['code']
export type Reason = z.infer<typeof reason>

export function encodeClient(message: ClientMessage) {
  const parsed = clientSchema.safeParse(message)
  ensure(parsed.success)
  const body = JSON.stringify(parsed.data)
  ensure(encoder.encode(body).length <= MESSAGE_BYTES)
  return body
}

export function policy(raw: string, webHostname: string) {
  const approved = new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  for (const endpoint of approved) {
    if (!validRelayUrl(endpoint) || new URL(endpoint).hostname === webHostname.toLowerCase()) {
      throw new ProtocolFault()
    }
  }
  return (endpoint: string) => approved.has(endpoint) && validRelayUrl(endpoint)
}
