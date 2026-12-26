import { ApiProblem, registrationEnabled, verifySession, type RefreshAddress } from '../api/client'
import { elapsed, stamp } from '../api/clock'
import type { Session } from '../api/models'
import { dn7Account } from './names'

export function requireVerified(session: Session) {
  if (!registrationEnabled() || !dn7Account(session.user.email))
    throw new ApiProblem('registration_closed', 403)
}
export async function sameUser(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  const verified = await verifySession(session, signal, refreshAddress)
  if (verified.user.email !== session.user.email) throw new ApiProblem('address_changed')
}

export function secondsLeft(attempt: {
  started: ReturnType<typeof stamp>
  expires_at: number
  observed_at: number
}) {
  // Unix second timestamps omit the fraction. Drop that second and the
  // entire round trip rather than display a code after its deadline.
  const ttl = (attempt.expires_at - attempt.observed_at - 1) * 1000
  return Math.max(0, Math.ceil((ttl - elapsed(attempt.started)) / 1000))
}
