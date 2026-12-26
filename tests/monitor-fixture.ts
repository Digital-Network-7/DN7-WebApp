import { windows, type Period, type Report, type Rule } from '../src/agent/monitor/model'
import type { Binding } from '../src/agent/wire'

export const rule: Rule = { enabled: true, cpu_percent: 90, memory_percent: 90, disk_percent: 90 }
export const observed = 1_899_999_999
export const ids: Binding = {
  agent_id: '267da8df-82ea-45c8-ac88-1ba7d7c62211',
  device_id: '82e31294-8b26-4d60-b26c-89f121956d21',
}
export function snapshot(
  binding: Binding = ids,
  period: Period = 'hour',
  recording = true,
): Report {
  const { step, count } = windows[period]
  const points = Array.from({ length: count }, (_, index) => {
    if (!recording || (index > 6 && index < 12) || (index > 17 && index < 21)) return null
    return {
      samples: 2,
      cpu_bp:
        index === 2 ? null : Math.floor(4500 + 2700 * Math.sin(index / 4) + (index % 3) * 650),
      memory_bp: 3150 + (index % 7) * 480,
      disk_bp: 7300 + (index % 2) * 210,
      receive_bps: String((index % 14) * 100_000),
      send_bps: index === 7 ? null : String((index % 18) * 64_000),
    }
  })
  return {
    agent_id: binding.agent_id,
    device_id: binding.device_id,
    revision: recording ? 2 : 1,
    policy: { ...rule, enabled: recording },
    online: true,
    capable: true,
    observed_at: observed,
    last_sample_at: recording ? observed - 1 : null,
    last_heartbeat_at: recording ? observed - 1 : null,
    history: {
      period,
      step,
      start: observed + 1 - count * step,
      points,
      traffic: recording
        ? { received: '123456789', sent: '0', seconds: 1200 }
        : { received: null, sent: null, seconds: 0 },
    },
    alerts: {
      active: recording
        ? [
            {
              id: '2',
              kind: 'disk',
              started_at: observed - 3,
              ended_at: null,
              outcome: null,
              threshold_percent: 90,
              observed_bp: 9300,
            },
          ]
        : [],
      recent: recording
        ? [
            {
              id: '1',
              kind: 'no_data',
              started_at: observed - 153,
              ended_at: observed - 100,
              outcome: 'recovered',
              threshold_percent: null,
              observed_bp: null,
            },
          ]
        : [],
      next: null,
    },
  }
}
