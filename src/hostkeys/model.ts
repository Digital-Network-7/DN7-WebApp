import { z } from 'zod'
import { dnsName } from '../api/hostname'
import type { Device, Identity } from '../api/models'
import { uuid } from '../api/wire'

export const limit = 4096

// Inventory stores a bare Rust IpAddr. IPv4-mapped addresses have a dotted
// suffix, unlike the hex pairs produced by a WHATWG URL.
export function canonicalHost(name: string) {
  if (!name.includes(':')) return z.ipv4().safeParse(name).success || dnsName(name, 'inventory')
  if (name.length > 45 || !/^[0-9a-f:.]+$/.test(name)) return false
  if (name.startsWith('::ffff:') && name.includes('.'))
    return z.ipv4().safeParse(name.slice(7)).success
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(name)) return false
  try {
    return new URL('https://[' + name + ']').hostname === '[' + name + ']'
  } catch {
    return false
  }
}

const version = z.int().positive()
export const target = z.strictObject({
  device_id: uuid,
  device_version: version,
  identity_id: uuid,
  identity_version: version,
  host: z.string().refine(canonicalHost),
  port: z.int().min(1).max(65535),
  algorithm: z.literal('ssh-ed25519'),
  // Exactly 32 bytes in standard Base64, with the two unused low bits zero.
  fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$/),
})
export type Target = z.infer<typeof target>
const fields = target.keyof().options

export function sameTarget(left: Target, right: Target) {
  return fields.every((key) => left[key] === right[key])
}

export const record = z
  .strictObject({
    version,
    state: z.enum(['pending', 'changed', 'trusted', 'revoked']),
    source: z.literal('operator'),
    target,
    previous: target.nullable(),
  })
  .refine(({ state, target, previous }) =>
    state === 'changed'
      ? previous !== null &&
        previous.device_id === target.device_id &&
        !sameTarget(previous, target)
      : previous === null,
  )
export type HostKey = z.infer<typeof record>
// A delayed read must not roll back a decision or substitute a new binding
// at a previously displayed revision.
export function follows(known: HostKey, fresh: HostKey) {
  if (fresh.target.device_id !== known.target.device_id) return false
  if (fresh.version !== known.version) return fresh.version > known.version
  return (
    fresh.state === known.state &&
    sameTarget(fresh.target, known.target) &&
    (known.previous === null
      ? fresh.previous === null
      : fresh.previous !== null && sameTarget(known.previous, fresh.previous))
  )
}

export type Binding = { device: Device; identity: Identity }
export const decision = z.strictObject({ action: z.enum(['confirm', 'revoke']), target })
export type Action = z.infer<typeof decision>['action']

export function bound(binding: Binding, value: Target) {
  const { device, identity } = binding
  return (
    device.identity_id === identity.id &&
    device.id === value.device_id &&
    device.version === value.device_version &&
    identity.id === value.identity_id &&
    identity.version === value.identity_version &&
    device.host === value.host &&
    device.port === value.port
  )
}

// An old terminal may not reconnect to a different approval, even when the
// host and identity asset versions happen to be unchanged. Only two explicit
// absences represent the unchanged operator-only flow.
export function sameReview(
  original: HostKey | null | undefined,
  fresh: HostKey | null | undefined,
) {
  if (original === null && fresh === null) return true
  return (
    original?.state === 'trusted' &&
    fresh?.state === 'trusted' &&
    original.version === fresh.version &&
    sameTarget(original.target, fresh.target)
  )
}
