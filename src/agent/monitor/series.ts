import type { History, Point } from './model'
import { rate } from '../values'

export type Metric = Exclude<keyof Point, 'samples'>
export const metrics = ['cpu_bp', 'memory_bp', 'disk_bp', 'receive_bps', 'send_bps'] as const
export const network = (metric: Metric) => metric === 'receive_bps' || metric === 'send_bps'
export function reading(value: Point[Metric] | undefined) {
  if (value == null) return '—'
  return typeof value === 'string' ? rate(value) : String(value / 100) + '%'
}

// Compute the scale before converting to viewport units. A one-point run
// needs its own marker, and no path may interpolate across missing buckets.
export function series(h: History, metric: Metric) {
  const values = h.points.map((p) => p?.[metric] ?? null)
  const maximum = network(metric)
    ? values.reduce<bigint>((max, n) => (n !== null && BigInt(n) > max ? BigInt(n) : max), 0n)
    : 10000n
  const span = maximum || 1n
  const runs: { x: number; y: number }[][] = []
  let current: { x: number; y: number }[] = []
  for (const [index, value] of values.entries()) {
    if (value === null) {
      current = []
      continue
    }
    if (!current.length) runs.push(current)
    current.push({
      x: ((index + 0.5) * 600) / values.length,
      y: 112 - Number((BigInt(value) * 10000n) / span) / 100,
    })
  }
  return { runs, maximum: network(metric) ? rate(span.toString()) : '100%', values }
}

const formatters = new Map<string, Intl.DateTimeFormat>()
export function formatTime(at: number | null, lang: string, seconds = false) {
  if (at === null) return '—'
  const key = lang + String(seconds)
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(lang, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(seconds ? { second: '2-digit' as const } : {}),
      hourCycle: 'h23',
    })
    formatters.set(key, formatter)
  }
  return formatter.format(at * 1000)
}
