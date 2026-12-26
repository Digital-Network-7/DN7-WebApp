import { z } from 'zod'
import { decimal, uuid } from '../../api/wire'

export const windows = {
  hour: { count: 60, step: 60 },
  day: { count: 96, step: 900 },
  week: { count: 168, step: 3600 },
} as const

export const periodSchema = z.enum(['hour', 'day', 'week'])
export type Period = z.infer<typeof periodSchema>

const time = z.int().positive().max(253402300799)
const percent = z.int().min(1).max(100)
const bp = z.int().min(0).max(10_000)
export const cursor = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => v.length < 19 || v <= '9223372036854775807')
// Seven days of u64 intervals can exceed a single u64 byte counter.
const total = z.string().regex(/^(0|[1-9]\d{0,23})$/)
export const ruleSchema = z.strictObject({
  enabled: z.boolean(),
  cpu_percent: percent,
  memory_percent: percent,
  disk_percent: percent,
})
const point = z.strictObject({
  samples: z.int().positive().max(180),
  cpu_bp: bp.nullable(),
  memory_bp: bp,
  disk_bp: bp,
  receive_bps: decimal.nullable(),
  send_bps: decimal.nullable(),
})
const history = z
  .strictObject({
    period: periodSchema,
    start: time,
    step: z.int().positive().max(3600),
    points: z.array(point.nullable()).max(168),
    traffic: z.strictObject({
      seconds: z.int().nonnegative().max(604800),
      received: total.nullable(),
      sent: total.nullable(),
    }),
  })
  .refine((h) => {
    const { count, step } = windows[h.period]
    const { seconds, received, sent } = h.traffic
    return (
      h.step === step &&
      h.points.length === count &&
      h.points.every((p) => !p || p.samples <= step / 20) &&
      seconds < count * step &&
      (seconds === 0
        ? received === null && sent === null
        : seconds >= 20 && received !== null && sent !== null && h.points.some((p) => p !== null))
    )
  })
const episode = z
  .strictObject({
    id: cursor,
    kind: z.enum(['cpu', 'memory', 'disk', 'offline', 'no_data']),
    started_at: time,
    ended_at: time.nullable(),
    outcome: z.enum(['recovered', 'rules_changed', 'disabled', 'offline', 'revoked']).nullable(),
    threshold_percent: percent.nullable(),
    observed_bp: bp.nullable(),
  })
  .refine((a) => {
    const signal = a.kind === 'offline' || a.kind === 'no_data'
    if (
      signal
        ? a.threshold_percent !== null || a.observed_bp !== null
        : a.threshold_percent === null ||
          a.observed_bp === null ||
          a.observed_bp < 100 * a.threshold_percent
    )
      return false
    return (
      (a.ended_at === null) === (a.outcome === null) &&
      (a.ended_at === null || a.ended_at >= a.started_at) &&
      (a.outcome !== 'offline' || a.kind === 'no_data') &&
      (a.outcome !== 'rules_changed' || !signal)
    )
  })
function descending(values: Episode[]) {
  return values.every((v, i) => i === 0 || smaller(v.id, values[i - 1]?.id ?? ''))
}
export function smaller(a: string, b: string) {
  return a.length === b.length ? a < b : a.length < b.length
}
const alerts = z
  .strictObject({
    active: z.array(episode).max(4),
    recent: z.array(episode).max(20),
    next: cursor.nullable(),
  })
  .refine(({ active, recent, next }) => {
    const kinds = new Set(active.map((a) => a.kind))
    return (
      kinds.size === active.length &&
      !(kinds.has('no_data') && kinds.has('offline')) &&
      new Set([...active, ...recent].map((a) => a.id)).size === active.length + recent.length &&
      active.every((a) => a.ended_at === null) &&
      recent.every((a) => a.ended_at !== null) &&
      descending(active) &&
      descending(recent) &&
      (next === null || (recent.length === 20 && next === recent.at(-1)?.id))
    )
  })

export const reportSchema = z
  .strictObject({
    agent_id: uuid,
    device_id: uuid,
    revision: z.int().positive(),
    policy: ruleSchema,
    online: z.boolean(),
    capable: z.boolean(),
    observed_at: time,
    last_heartbeat_at: time.nullable(),
    last_sample_at: time.nullable(),
    history,
    alerts,
  })
  .refine((r) => {
    const { observed_at: now, last_heartbeat_at: beat, last_sample_at: sample, history: h } = r
    const hasSamples = h.points.some((p) => p !== null)
    return (
      (!r.capable || r.online) &&
      (r.policy.enabled || r.alerts.active.length === 0) &&
      (r.revision > 1 || (!r.policy.enabled && beat === null && !r.alerts.recent.length)) &&
      (beat === null || beat <= now) &&
      (sample === null || (beat !== null && sample <= beat)) &&
      h.start + h.step * h.points.length === now + 1 &&
      hasSamples === (sample !== null && sample >= h.start) &&
      (sample === null ||
        sample < h.start ||
        h.points[Math.floor((sample - h.start) / h.step)] !== null) &&
      [...r.alerts.active, ...r.alerts.recent].every(
        (a) =>
          a.started_at <= now &&
          (a.ended_at === null || (a.ended_at <= now && a.ended_at >= now - 604800)),
      )
    )
  })

export type Rule = z.infer<typeof ruleSchema>
export type Report = z.infer<typeof reportSchema>
export type Episode = z.infer<typeof episode>
export type History = z.infer<typeof history>
export type Point = z.infer<typeof point>
export function sameRule(a: Rule, b: Rule) {
  return (
    a.enabled === b.enabled &&
    a.cpu_percent === b.cpu_percent &&
    a.memory_percent === b.memory_percent &&
    a.disk_percent === b.disk_percent
  )
}
