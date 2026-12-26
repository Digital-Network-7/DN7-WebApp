import { expect, it } from 'vitest'
import { applyConfirmation } from './useAgents'

const revoked = { device_id: crypto.randomUUID(), agent_id: crypto.randomUUID() }
const item = { ...revoked, device_name: 'Rack', online: true }
const other = { ...item, device_id: crypto.randomUUID(), agent_id: crypto.randomUUID() }
const replacement = { device_id: item.device_id, agent_id: crypto.randomUUID() }

it('retires only the confirmed pair, even if the device has already changed installation', () => {
  const directory = { enabled: true, items: [item, other] }
  const next = applyConfirmation(directory, { revoked })
  expect(next.items).toEqual([other])
  expect(next.checkingEmpty).toBe(false)
  expect(directory.items).toEqual([item, other])
  for (const change of [replacement, { ...revoked, device_id: other.device_id }]) {
    const refreshed = { enabled: true, items: [{ ...item, ...change }] }
    expect(applyConfirmation(refreshed, { revoked })).toBe(refreshed)
  }
})

it('keeps an empty page unconfirmed until the directory settles', () => {
  const directory = { enabled: false, items: [{ ...item, online: false }] }
  expect(applyConfirmation(directory, { revoked })).toEqual({
    enabled: false,
    items: [],
    checkingEmpty: true,
  })
})

it('requires new telemetry after replacement and ignores a late revocation for the old pair', () => {
  const next = applyConfirmation(
    { enabled: true, items: [item] },
    {
      binding: replacement,
      device_name: 'Storage',
      replace: revoked,
    },
  )
  expect(next.items).toEqual([
    { ...replacement, device_name: 'Storage', online: false, verifying: true },
  ])
  expect(applyConfirmation(next, { revoked })).toBe(next)
})
