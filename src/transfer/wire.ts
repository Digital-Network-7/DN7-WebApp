import { sessionHost } from '../api/origins'
import { dnsName } from '../api/hostname'
import { z } from 'zod'
import {
  decimal,
  decodeList,
  encoder,
  ensure,
  MESSAGE_BYTES,
  scalar,
  timestamp,
  uuid,
} from '../api/wire'
import type { Catalog } from '../api/models'

export const chunkBytes = 64 * 1024
const operation = z.enum(['list', 'download', 'upload'])
export type Operation = z.infer<typeof operation>
const phase = z.enum([
  'pending',
  'streaming',
  'committing',
  'uncertain',
  'failed',
  'succeeded',
  'cancelled',
])
const ids = { device_id: uuid, identity_id: uuid }

export function component(value: string) {
  return (
    value.length > 0 &&
    value.length <= 255 &&
    scalar(value) &&
    encoder.encode(value).length <= 255 &&
    !value.startsWith('.dn7-upload-') &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/\p{Cc}\u202a-\u202e\u2066-\u2069\ufeff]/u.test(value)
  )
}
export function validPath(value: string) {
  if (value === '') return true
  if (value.length > 1024 || encoder.encode(value).length > 1024) return false
  const parts = value.split('/')
  return parts.length <= 32 && parts.every(component)
}
export function appendPath(directory: string, name: string) {
  if (!component(name) || !validPath(directory)) return null
  const result = directory ? directory + '/' + name : name
  return validPath(result) ? result : null
}
const path = z.string().refine(validPath)
const item = path.refine((v) => v.length > 0)
export const create = z.discriminatedUnion('operation', [
  z.strictObject({ ...ids, operation: z.literal('list'), path }),
  z.strictObject({ ...ids, operation: z.literal('download'), path: item }),
  z.strictObject({ ...ids, operation: z.literal('upload'), path: item, upload_bytes: decimal }),
])
export type Create = z.infer<typeof create>

// A URL parser may accept invalid ASCII-encoded IDNs. Match the Core V1
// reference reader explicitly, independent of browser or Node ICU versions.
export function validFileHost(name: string) {
  if (z.ipv4().safeParse(name).success) return true
  if (name.startsWith('['))
    return (
      name.endsWith(']') &&
      z.ipv6().safeParse(name.slice(1, -1)).success &&
      !/^\[::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}\]$/.test(name)
    )
  return dnsName(name)
}
export function validOrigin(raw: string) {
  try {
    const target = new URL(raw)
    return (
      target.protocol === 'https:' &&
      target.origin === raw &&
      target.port !== '0' &&
      validFileHost(target.hostname)
    )
  } catch {
    return false
  }
}
export function allowedOrigins(config: string, appHostname: string) {
  const origins = config.split(',').map((input) => input.trim())
  ensure(
    origins.length > 0 &&
      origins.every((raw) => validOrigin(raw) && !sessionHost(new URL(raw).hostname, appHostname)),
  )
  const approved = new Set(origins)
  return (raw: string) => approved.has(raw)
}
export const issued = z
  .strictObject({
    transfer_id: uuid,
    operation,
    relay_url: z.string(),
    ticket: z.string().regex(/^dn7f1_[\w-]{42}[AEIMQUYcgkosw048]$/),
    expires_at: timestamp,
  })
  .refine((ticket) => {
    try {
      const origin = new URL(ticket.relay_url).origin
      return (
        validOrigin(origin) &&
        ticket.relay_url === origin + '/transfer/v1/' + ticket.operation + '/' + ticket.transfer_id
      )
    } catch {
      return false
    }
  })
export type Issued = z.infer<typeof issued>

export const listing = z
  .strictObject({
    transfer_id: uuid,
    entries: z
      .array(
        z.discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('file'),
            name: z.string().refine(component),
            bytes: decimal,
          }),
          z.strictObject({
            kind: z.enum(['directory', 'link', 'other']),
            name: z.string().refine(component),
          }),
        ]),
      )
      .max(1024),
  })
  .refine((data) => new Set(data.entries.map((entry) => entry.name)).size === data.entries.length)
export function decodeListing(raw: string) {
  const data = decodeList(raw, listing)
  // The validated shape contains a root object and flat entry objects.
  // Measure the original entry tokens, including escapes and inner space.
  // JSON.stringify would lose both. Braces inside strings are ordinary names.
  let depth = 0
  let start = 0
  for (const token of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token[0] === '{') {
      if (++depth === 2) start = token.index
    } else if (token[0] === '}' && --depth === 1) {
      ensure(encoder.encode(raw.slice(start, token.index + 1)).length <= MESSAGE_BYTES)
    }
  }
  return data
}

export type Entry = z.infer<typeof listing>['entries'][number]

export const status = z
  .strictObject({
    transfer_id: uuid,
    operation,
    phase,
    confirmed_bytes: decimal,
    sequence: decimal,
    cleanup_pending: z.boolean(),
  })
  .refine((record) => {
    const seq = BigInt(record.sequence)
    const { phase, operation, cleanup_pending, confirmed_bytes } = record
    if (
      operation !== 'upload' &&
      (cleanup_pending || phase === 'committing' || phase === 'uncertain')
    )
      return false
    if (operation === 'list' && confirmed_bytes !== '0') return false
    if (phase === 'pending' && seq !== 0n) return false
    if (seq === 0n && (!['pending', 'failed', 'cancelled'].includes(phase) || cleanup_pending))
      return false
    if (seq <= 1n && confirmed_bytes !== '0') return false
    if (seq === 1n && phase === 'streaming' && cleanup_pending) return false
    if (seq < 2n && ['committing', 'uncertain', 'succeeded'].includes(phase)) return false
    if (seq < 3n && phase === 'succeeded' && operation === 'upload') return false
    return true
  })
export type Status = z.infer<typeof status>
const descriptor = z.strictObject({
  ...ids,
  device_version: z.int().positive(),
  identity_version: z.int().positive(),
  relay_origin: z.string().refine(validOrigin),
  operations: z
    .array(operation)
    .min(1)
    .max(3)
    .refine((ops) => new Set(ops).size === ops.length),
  max_bytes: decimal,
})
export const capabilities = z
  .strictObject({ items: z.array(descriptor) })
  .refine(({ items }) => new Set(items.map((row) => row.device_id)).size === items.length)
type Descriptor = z.infer<typeof descriptor>
export type Target = Descriptor & { name: string; permits: (origin: string) => boolean }

export function current(target: Descriptor, catalog: Catalog) {
  const device = catalog.devices.find((d) => d.id === target.device_id)
  const identity = catalog.identities.find((i) => i.id === target.identity_id)
  return (
    identity?.version === target.identity_version &&
    device?.identity_id === target.identity_id &&
    device?.version === target.device_version
  )
}
export function targets(items: Descriptor[], catalog: Catalog, permits: Target['permits']) {
  const links = new Map<string, Target>()
  for (const item of items) {
    if (!permits(item.relay_origin) || !current(item, catalog)) continue
    const { name } = catalog.devices.find((d) => d.id === item.device_id)!
    links.set(item.device_id, { ...item, name, permits })
  }
  return links
}

export function allowed(target: Target, request: Create) {
  ensure(target.device_id === request.device_id && target.identity_id === request.identity_id)
  ensure(target.operations.includes(request.operation) && target.permits(target.relay_origin))
  if (request.operation === 'upload')
    ensure(BigInt(request.upload_bytes) <= BigInt(target.max_bytes))
}
export function destination(target: Target, request: Create, grant: Issued) {
  allowed(target, request)
  ensure(grant.operation === request.operation && Date.parse(grant.expires_at) > Date.now())
  ensure(
    grant.relay_url ===
      target.relay_origin + '/transfer/v1/' + request.operation + '/' + grant.transfer_id,
  )
}

export function checkStatus(
  record: Status,
  request: Create,
  id: string | undefined,
  limit: bigint,
  previous?: Status,
) {
  ensure((!id || record.transfer_id === id) && record.operation === request.operation)
  const bytes = BigInt(record.confirmed_bytes)
  ensure(bytes <= limit)
  if (
    request.operation === 'upload' &&
    ['committing', 'succeeded', 'uncertain'].includes(record.phase)
  ) {
    ensure(bytes === BigInt(request.upload_bytes))
  }
  if (previous) {
    const before = previous.phase
    // Server can interrupt the previous report without incrementing its
    // sequence. A repeated sequence can never add bytes or commit a file.
    if (previous.sequence === record.sequence) {
      ensure(record.confirmed_bytes === previous.confirmed_bytes)
      ensure(
        record.phase === before ||
          ((before === 'pending' || before === 'streaming') &&
            (record.phase === 'cancelled' || record.phase === 'failed')) ||
          (before === 'committing' && record.phase === 'uncertain'),
      )
    }
    if (before === 'committing' || before === 'uncertain')
      ensure(
        ['committing', 'uncertain', 'succeeded', 'failed'].includes(record.phase) &&
          !(before === 'uncertain' && record.phase === 'committing'),
      )
    if (before === 'succeeded' || before === 'cancelled' || before === 'failed')
      ensure(record.phase === before && record.sequence === previous.sequence)
    ensure(
      record.transfer_id === previous.transfer_id &&
        BigInt(record.sequence) >= BigInt(previous.sequence) &&
        bytes >= BigInt(previous.confirmed_bytes),
    )
  }
  return record
}
