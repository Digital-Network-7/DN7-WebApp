import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { ids, observed, rule, snapshot } from '../../../tests/monitor-fixture'
import { type Report, reportSchema } from './model'
import { monitoring } from './api'
import { series, reading } from './series'
import { fetchApi } from '../../api/transport'
import { decodeSnapshot, ProtocolFault } from '../../api/wire'
import type { Session } from '../../api/models'

const owner: Session = {
  user: {
    id: 'e8ae6347-cd51-426a-8663-f59c8f7ee93f',
    email: 'owner@example.invalid',
    plan: 'free',
  },
  csrf_token: 'fixture',
}
const signal = new AbortController().signal
const http = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubGlobal('location', new URL('http://localhost:5173'))
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  http.mockReset()
  vi.unstubAllGlobals()
})

it('renders separated runs, single samples, an unknown value, real zero and u64 rates', () => {
  const { history } = snapshot()
  const cpu = series(history, 'cpu_bp')
  expect(cpu.runs.map((run) => run.length)).toEqual([2, 4, 6, 39])
  expect(reading(cpu.values[2])).toBe('—')
  const first = history.points[0]!
  first.receive_bps = '18446744073709551615'
  history.points[1] = null
  const traffic = series(history, 'receive_bps')
  expect(traffic.runs[0]).toHaveLength(1)
  expect(traffic.runs[0]?.[0]?.y).toBe(12)
  expect(reading('0')).toBe('0 bit/s')
  expect(reading(0)).toBe('0%')
  history.points.fill(null)
  expect(series(history, 'disk_bp').runs).toEqual([])
})
it('accepts large weekly snapshots with exact byte counts and rejects duplicate fields', () => {
  const report = snapshot(ids, 'week')
  report.history.traffic.sent = '36893488147419103230'
  const raw = JSON.stringify(report)
  expect(raw.length).toBeGreaterThan(16 * 1024)
  expect(decodeSnapshot(raw, reportSchema, 65536)).toEqual(report)
  expect(() =>
    decodeSnapshot(raw.replace('"revision":2', '"revision":1,"revision":2'), reportSchema, 65536),
  ).toThrow(ProtocolFault)
})
const corrupt: Record<string, (r: Report) => void> = {
  shape: (r) => {
    r.history.step = 65
  },
  missing: (r) => {
    r.history.points.pop()
  },
  sampleBeforeBucket: (r) => {
    r.last_sample_at = observed - 90
  },
  future: (r) => {
    r.last_sample_at = observed + 1
  },
  contradictory: (r) => {
    r.last_heartbeat_at = null
  },
  empty: (r) => {
    r.history.points.fill(null)
  },
  badLimit: (r) => {
    r.policy.disk_percent = 0
  },
  coverage: (r) => {
    r.history.traffic.seconds = 0
  },
  counter: (r) => {
    r.history.traffic.received = '01'
  },
  rate: (r) => {
    r.history.points[0]!.send_bps = '18446744073709551616'
  },
  cadence: (r) => {
    r.history.points[0]!.samples = 4
  },
  usage: (r) => {
    r.history.points[0]!.memory_bp = 10_001
  },
  malformed: (r) => {
    r.alerts.active[0]!.threshold_percent = null
  },
  low: (r) => {
    r.alerts.active[0]!.threshold_percent = 100
  },
  unfinished: (r) => {
    r.alerts.recent[0]!.outcome = null
  },
  duplicate: (r) => {
    r.alerts.recent[0]!.id = '2'
  },
  stale: (r) => {
    r.alerts.recent[0]!.ended_at = observed - 604801
  },
  cursor: (r) => {
    r.alerts.next = '1'
  },
  revoked: (r) => {
    r.policy.enabled = false
  },
  installation: (r) => {
    r.online = false
  },
}
it.each(Object.keys(corrupt))('rejects %s contradictions', (key) => {
  const report = snapshot()
  corrupt[key]!(report)
  expect(reportSchema.safeParse(report).success).toBe(false)
})
it('writes only to the current installation with explicit consent and a version', async () => {
  const previous = snapshot(ids, 'hour', false)
  http.mockResolvedValueOnce(Response.json(snapshot())).mockResolvedValueOnce(Response.json(owner))
  const current = await monitoring(owner, ids, { previous, confirm: true, rule }, signal)
  expect(current.policy).toEqual(rule)
  const [url, opts] = http.mock.calls[0]!
  expect(url).toEqual('/api/v1/agent/monitoring/' + ids.agent_id)
  expect(opts?.method).toBe('PUT')
  const headers = new Headers(opts?.headers)
  expect(headers.get('If-Match')).toBe('"1"')
  expect(headers.get('X-CSRF-Token')).toBe(owner.csrf_token)
  expect(JSON.parse(String(opts?.body))).toEqual({ ...rule, confirm: true })
  expect(http.mock.calls[1]?.[0]).toBe('/api/v1/auth/me')
})
it('matches the request window, cursor and current cookie before showing any report', async () => {
  const valid = snapshot(ids, 'week')
  for (const stale of [
    snapshot(),
    snapshot({ ...ids, device_id: owner.user.id }, 'week'),
    snapshot({ ...ids, agent_id: owner.user.id }, 'week'),
  ]) {
    http.mockResolvedValueOnce(Response.json(stale)).mockResolvedValueOnce(Response.json(owner))
    await expect(monitoring(owner, ids, { period: 'week' }, signal)).rejects.toMatchObject({
      code: 'invalid_response',
    })
  }
  http.mockResolvedValueOnce(Response.json(valid)).mockResolvedValueOnce(Response.json(owner))
  await expect(
    monitoring(owner, ids, { period: 'week', before: '1' }, signal),
  ).rejects.toMatchObject({ code: 'invalid_response' })
  http
    .mockResolvedValueOnce(Response.json(valid))
    .mockResolvedValueOnce(Response.json({ ...owner, csrf_token: 'changed' }))
  await expect(
    monitoring(owner, ids, { period: 'week', before: '20' }, signal),
  ).rejects.toMatchObject({ status: 401 })
})
it('prevents unsupported inputs, stale settings, query smuggling and invalid paths', async () => {
  const previous = snapshot(ids, 'hour', false)
  previous.capable = false
  await expect(
    monitoring(owner, ids, { previous, confirm: true, rule }, signal),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  await expect(
    monitoring(owner, ids, { period: 'day', before: '01' }, signal),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  await expect(
    monitoring(owner, { ...ids, agent_id: '../private' }, { period: 'day' }, signal),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  const base = 'agent/monitoring/' + ids.agent_id + '?period=day'
  for (const path of [
    base + '&period=hour',
    base + '&before=1&foo=2',
    'account?period=day',
    base + '#test',
  ])
    await expect(fetchApi(path, { method: 'GET' })).rejects.toThrow(ProtocolFault)
  await expect(fetchApi(base, { method: 'PUT' })).rejects.toThrow(ProtocolFault)
  expect(http).not.toHaveBeenCalled()
  previous.capable = true
  http.mockResolvedValueOnce(Response.json(previous)).mockResolvedValueOnce(Response.json(owner))
  await expect(
    monitoring(owner, ids, { previous, rule, confirm: true }, signal),
  ).rejects.toMatchObject({ code: 'invalid_response' })
})
