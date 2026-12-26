import { z } from 'zod'
import { encoder, scalar, uuid } from '../api/wire'
import { dn7Account } from '../account/names'

const utc = z.int().positive().max(253402300799)
const size = z.int().nonnegative().max(10_000_000)
const version = z.int().positive()
const tag = (length: number) =>
  z
    .string()
    .length(length)
    .regex(/^[A-Z2-7]+$/)
const authorized = (at: number, until: number) => at < until && until - at <= 600

export const protection = z
  .strictObject({
    authenticator: z.boolean(),
    recovery_confirmed: z.boolean(),
    remaining_codes: z.int().min(0).max(10),
    unlocked_until: utc.nullable(),
    observed_at: utc,
  })
  .refine((v) => {
    if (!v.recovery_confirmed) return !v.remaining_codes && v.unlocked_until === null
    return (
      v.authenticator && (v.unlocked_until === null || authorized(v.observed_at, v.unlocked_until))
    )
  })
export const setup = z.strictObject({ challenge_id: uuid, secret: tag(32), expires_at: utc })
export const recovery = z
  .strictObject({
    batch_id: uuid,
    codes: z.array(tag(26)).length(10),
    confirmation: tag(16),
    expires_at: utc,
  })
  .refine((v) => new Set(v.codes).size === 10)
export const overview = z
  .strictObject({
    state: z.enum(['provisioning', 'active']),
    address: z.string().refine(dn7Account),
    address_revision: version,
    used_bytes: z.int().nonnegative(),
    quota_bytes: z.int().positive(),
    unread: z.int().nonnegative(),
    observed_at: utc,
    unlocked_until: utc,
  })
  .refine((v) => authorized(v.observed_at, v.unlocked_until))

export const folders = ['inbox', 'unread', 'starred', 'all', 'archive', 'spam', 'trash'] as const
export type Folder = (typeof folders)[number]
const printable = (v: string) => scalar(v) && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v)
// Older Server labels trimmed Unicode White_Space, which excludes U+FEFF.
// Keep the original characters for byte accounting and update comparisons.
const storedLabel = (v: string) => printable(v) && !/^\p{White_Space}|\p{White_Space}$/u.test(v)
const sender = z
  .string()
  .max(254)
  .refine((v) => printable(v) && v === v.trim())
  .refine(
    (v) =>
      v === v.toLowerCase() &&
      /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(v),
  )
export const summary = z.strictObject({
  id: uuid,
  sender,
  subject: z.string().refine((v) => storedLabel(v) && encoder.encode(v).length <= 512),
  arrived_at: utc,
  size: size.positive(),
  attachment_count: z.int().min(0).max(32),
  read: z.boolean(),
  starred: z.boolean(),
  folder: z.enum(['inbox', 'archive', 'spam', 'trash']),
  revision: version,
})
const text = z
  .string()
  .refine(
    (v) =>
      scalar(v) && encoder.encode(v).length <= 65536 && !/\p{Cc}/u.test(v.replace(/[\n\r\t]/g, '')),
  )
const attachment = z.strictObject({
  filename: z
    .string()
    .refine(
      (v) =>
        storedLabel(v) &&
        v.length > 0 &&
        [...v].length <= 180 &&
        !/[\\/]/.test(v) &&
        v !== '.' &&
        v !== '..',
    ),
  size,
  state: z.literal('quarantined'),
})
export const detail = z
  .strictObject({
    message: summary,
    attachments: z.array(attachment).max(32),
    text,
    parts: z.int().min(1).max(256),
  })
  .refine(
    (v) =>
      v.attachments.length === v.message.attachment_count &&
      v.attachments.reduce(
        (n, a) => n + a.size + encoder.encode(a.filename).length,
        encoder.encode(v.text + v.message.subject + v.message.sender).length,
      ) <= v.message.size &&
      (v.parts === 1 || encoder.encode(v.text).length >= 65533),
  )
export const block = z.strictObject({
  part: z.int().min(1).max(255),
  text: text.refine((v) => !!v),
})
export const removal = z.strictObject({
  operation_id: uuid,
  message_id: uuid,
  revision: version,
  expires_at: utc,
  state: z.enum(['prepared', 'committed', 'expired']),
})
export type Protection = z.infer<typeof protection>
export type Setup = z.infer<typeof setup>
export type Recovery = z.infer<typeof recovery>
export type Overview = z.infer<typeof overview>
export type Summary = z.infer<typeof summary>
export type Detail = z.infer<typeof detail>
export type Removal = z.infer<typeof removal>
export type Filter = {
  folder: Folder
  query: string
  since?: number
  until?: number
  after?: string
}

export function matchesFolder(item: Summary, folder: Folder) {
  if (folder === item.folder) return true
  if (item.folder === 'spam' || item.folder === 'trash') return false
  return (
    folder === 'all' ||
    (folder === 'unread' && !item.read) ||
    (folder === 'starred' && item.starred)
  )
}
export function page(filter: Filter) {
  return z
    .strictObject({ items: z.array(summary).max(25), next_cursor: uuid.nullable() })
    .refine(({ items, next_cursor }) => {
      if (next_cursor !== null && (items.length !== 25 || items.at(-1)?.id !== next_cursor))
        return false
      const seen = new Set([filter.after])
      return items.every((item) => {
        if (
          seen.has(item.id) ||
          !matchesFolder(item, filter.folder) ||
          item.arrived_at < (filter.since ?? 0) ||
          item.arrived_at >= (filter.until ?? 253402300800)
        )
          return false
        seen.add(item.id)
        return true
      })
    })
}
export type Listing = z.infer<ReturnType<typeof page>>

// Calendar days in the user's local time, including days with a DST transition.
export function days(start: string, end: string) {
  function day(value: string, next: boolean) {
    if (!value) return undefined
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
    const date = new Date(value + 'T00:00:00')
    if (
      date.getFullYear() !== Number(value.slice(0, 4)) ||
      date.getMonth() + 1 !== Number(value.slice(5, 7)) ||
      date.getDate() !== Number(value.slice(8))
    )
      return NaN
    // A skipped midnight may already have normalized to 01:00. Resolve
    // tomorrow's midnight independently, including across month ends.
    if (next) date.setHours(24, 0, 0, 0)
    return date.getTime() / 1000
  }
  const since = day(start, false),
    until = day(end, true)
  if (!(
    (since ?? 0) >= 0 &&
    (since ?? 0) < (until ?? 253402300800) &&
    (until ?? 0) <= 253402300800
  ))
    return null
  return { since, until }
}
