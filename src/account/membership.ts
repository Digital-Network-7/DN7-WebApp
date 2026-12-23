import { z } from 'zod'
import { planId, type PlanId } from '../api/models'
import { decimal, U64_MAX } from '../api/wire'

export const instant = z.int().min(0).max(253402300799)
export const isMonth = (value: { starts_at: number; ends_at: number }) => {
  const start = new Date(value.starts_at * 1000)
  const first = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1) / 1000
  const next = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) / 1000
  return first === value.starts_at && next === value.ends_at
}
const month = z.strictObject({ starts_at: instant, ends_at: instant }).refine(isMonth)
export const counters = {
  uploaded_bytes: decimal,
  downloaded_bytes: decimal,
  high_speed_bytes: decimal,
  reserved_bytes: decimal,
}
// Up and down are confirmed totals. A reservation occupies high-speed
// credit but remains outside those totals, including after task closure.
export function validCounters(usage: Record<keyof typeof counters, string>) {
  const delivered = BigInt(usage.uploaded_bytes) + BigInt(usage.downloaded_bytes)
  const high = BigInt(usage.high_speed_bytes)
  return delivered <= U64_MAX && high <= delivered && high + BigInt(usage.reserved_bytes) <= U64_MAX
}
const meterFields = z.strictObject({ ...counters, as_of: instant })
const meter = meterFields.refine(validCounters, {
  when: ({ value }) => meterFields.safeParse(value).success,
})
const option = z
  .strictObject({
    plan: planId,
    monthly_fen: z.int().nonnegative(),
    yearly_fen: z.int().nonnegative(),
    speed_mbps: z.int().positive(),
    priority: z.int().min(1).max(3),
    monthly_high_speed_bytes: decimal.nullable(),
    overage_kbps: z.int().positive().nullable(),
  })
  .refine((v) =>
    v.plan === 'free'
      ? v.monthly_fen === 0 && v.yearly_fen === 0
      : v.monthly_fen > 0 && v.yearly_fen > 0,
  )
export const membershipSchema = z
  .strictObject({
    plan: planId,
    revision: z.int().positive(),
    starts_at: instant,
    ends_at: instant.nullable(),
    period: month.nullable(),
    usage: meter.nullable(),
    plans: z.array(option).length(3),
  })
  .refine((data) => {
    const { usage, period, plans } = data
    if (
      data.plan === 'free'
        ? data.ends_at !== null
        : data.ends_at === null || data.ends_at <= data.starts_at
    )
      return false
    if (usage && (!period || usage.as_of < period.starts_at || usage.as_of >= period.ends_at))
      return false
    return (
      new Set(plans.map((p) => p.plan)).size === 3 &&
      new Set(plans.map((p) => p.priority)).size === 3
    )
  })
export type Membership = z.infer<typeof membershipSchema>
export type Tier = Membership['plans'][number]
export const order: PlanId[] = ['free', 'pro', 'ultra']
export const display: Record<PlanId, string> = { free: 'Free', pro: 'Pro', ultra: 'Ultra' }

export function price(fen: number) {
  const amount = BigInt(fen)
  const cents = amount % 100n
  return '¥' + String(amount / 100n) + (cents ? '.' + String(cents).padStart(2, '0') : '')
}
export function utc(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
}
export function consumed(used: string, allowance: string | null) {
  if (allowance === null || allowance === '0') return undefined
  const fraction = (BigInt(used) * 1000n) / BigInt(allowance)
  return Math.min(100, Number(fraction) / 10)
}
