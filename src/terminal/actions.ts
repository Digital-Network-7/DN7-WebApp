import type { Capability } from './gateway'
import type { Phase } from './stream'

export type Approval = Pick<
  Capability,
  'device_id' | 'device_version' | 'identity_id' | 'identity_version'
>

// Reconnection requests a new grant for the exact same versions. The
// authority may pick a different Relay within the independent allowlist.
export function reselect(
  original: Approval,
  grants: Capability[],
  permits: (url: string) => boolean,
) {
  const matches = grants.filter(
    (row) => row.device_id === original.device_id && row.identity_id === original.identity_id,
  )
  if (matches.length !== 1) return
  const grant = matches[0]!
  if (
    grant.device_version !== original.device_version ||
    grant.identity_version !== original.identity_version ||
    !permits(grant.relay_url)
  )
    return
  return grant.relay_url
}
export function mayReconnect(phase: Phase) {
  if (phase.kind === 'closed')
    return ['exit', 'user', 'disconnected', 'timeout'].includes(phase.reason)
  return (
    phase.kind === 'failed' &&
    ['interrupted', 'unavailable', 'terminal.slow_consumer'].includes(phase.issue)
  )
}
export const keys = ['escape', 'tab', 'left', 'up', 'down', 'right', 'interrupt'] as const
export type TouchKey = (typeof keys)[number]
export function keyBytes(key: TouchKey, applicationCursor: boolean) {
  const arrow = { up: 'A', down: 'B', right: 'C', left: 'D' }
  switch (key) {
    case 'escape':
      return '\x1b'
    case 'tab':
      return '\t'
    case 'interrupt':
      return '\x03'
    default:
      return '\x1b' + (applicationCursor ? 'O' : '[') + arrow[key]
  }
}
