import { it, expect } from 'vitest'
import { keyBytes, mayReconnect, reselect } from './actions'

const grant = {
  device_id: crypto.randomUUID(),
  identity_id: crypto.randomUUID(),
  device_version: 2,
  identity_version: 1,
  relay_url: 'wss://a.example.invalid/ws/v1/terminal',
}
it('reuses only current metadata and independently approved relay destinations', () => {
  const other = { ...grant, relay_url: 'wss://b.example.invalid/ws/v1/terminal' }
  const allowed = (url: string) => url === other.relay_url
  expect(reselect(grant, [other], allowed)).toBe(other.relay_url)
  for (const rows of [
    [],
    [grant],
    [other, other],
    [other, grant],
    [{ ...other, device_version: 3 }],
    [{ ...other, identity_version: 2 }],
    [{ ...other, device_id: crypto.randomUUID() }],
    [{ ...other, identity_id: crypto.randomUUID() }],
  ]) {
    expect(reselect(grant, rows, allowed)).toBeUndefined()
  }
})
it('offers a fresh connection only after completed or interrupted sessions', () => {
  expect(mayReconnect({ kind: 'closed', reason: 'exit', exitCode: 7 })).toBe(true)
  expect(mayReconnect({ kind: 'closed', reason: 'user' })).toBe(true)
  expect(mayReconnect({ kind: 'failed', issue: 'interrupted' })).toBe(true)
  expect(mayReconnect({ kind: 'closed', reason: 'revoked' })).toBe(false)
  for (const issue of [
    'uncertain',
    'auth.invalid_grant',
    'denied',
    'ssh.host_key_changed',
    'unapproved',
    'invalid',
  ] as const)
    expect(mayReconnect({ kind: 'failed', issue })).toBe(false)
  for (const kind of ['active', 'authorizing', 'connecting', 'closing'] as const)
    expect(mayReconnect({ kind })).toBe(false)
})
it('generates one intentional key and respects application cursor mode', () => {
  expect(keyBytes('interrupt', false)).toBe('\x03')
  expect(keyBytes('tab', true)).toBe('\t')
  expect(keyBytes('escape', false)).toBe('\x1b')
  for (const [key, code] of [
    ['up', 'A'],
    ['down', 'B'],
    ['right', 'C'],
    ['left', 'D'],
  ] as const) {
    expect(keyBytes(key, false)).toBe('\x1b[' + code)
    expect(keyBytes(key, true)).toBe('\x1bO' + code)
  }
})
