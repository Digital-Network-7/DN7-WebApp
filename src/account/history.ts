import { z } from 'zod'
import { decimal } from '../api/wire'
import { counters, instant, isMonth, validCounters } from './membership'

export type WindowSize = 6 | 12
const reading = z.strictObject({ ...counters, frozen_bytes: decimal })
const period = z
  .strictObject({
    starts_at: instant,
    ends_at: instant,
    usage: reading
      .refine(
        (data) => validCounters(data) && BigInt(data.frozen_bytes) <= BigInt(data.reserved_bytes),
        { when: ({ value }) => reading.safeParse(value).success },
      )
      .nullable(),
  })
  .refine(isMonth)

export const historySchema = (limit: WindowSize) =>
  z
    .strictObject({
      metering_enabled: z.boolean(),
      as_of: instant.nullable(),
      periods: z.array(period).max(limit),
    })
    .refine(({ as_of, periods }) => {
      if (as_of === null) return periods.length === 0
      const current = periods[0]
      if (
        !current ||
        periods.length !== limit ||
        as_of < current.starts_at ||
        as_of >= current.ends_at
      )
        return false
      return periods.every((month, i) => i === 0 || periods[i - 1]?.starts_at === month.ends_at)
    })
export type HistoricalUsage = z.infer<ReturnType<typeof historySchema>>
export type MonthlyReading = z.infer<typeof reading>

export function traffic(reading: MonthlyReading) {
  return BigInt(reading.uploaded_bytes) + BigInt(reading.downloaded_bytes)
}
export function peakTraffic(history: HistoricalUsage) {
  return history.periods.reduce((max, { usage }) => {
    const total = usage ? traffic(usage) : 0n
    return total > max ? total : max
  }, 0n)
}
