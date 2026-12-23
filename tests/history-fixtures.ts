import type { HistoricalUsage, MonthlyReading, WindowSize } from '../src/account/history'

export function monthSample(): MonthlyReading {
  return {
    uploaded_bytes: '120',
    downloaded_bytes: '180',
    high_speed_bytes: '240',
    reserved_bytes: '30',
    frozen_bytes: '7',
  }
}
export function report(limit: WindowSize = 6): HistoricalUsage {
  return {
    metering_enabled: true,
    as_of: Date.UTC(2026, 10, 7) / 1000,
    periods: Array.from({ length: limit }, (_, i) => ({
      starts_at: Date.UTC(2026, 10 - i, 1) / 1000,
      ends_at: Date.UTC(2026, 11 - i, 1) / 1000,
      usage:
        i === 0 ? monthSample() : i === 2 ? { ...monthSample(), downloaded_bytes: '280' } : null,
    })),
  }
}
