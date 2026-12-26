import { z } from 'zod'
import { ApiProblem, request, type RefreshAddress } from '../api/client'
import { requireVerified, sameUser, secondsLeft } from './verified'
import { stamp } from '../api/clock'
import type { Session } from '../api/models'
import { uuid } from '../api/wire'
import { dn7Account, validPassword } from './names'

const path = 'account/mini'
const options = { limit: 1536, errors: true }
const profile = z.strictObject({
  account: z.string().refine(dn7Account),
  linked: z.boolean(),
  method: z.enum(['email', 'authenticator']),
})
const time = z.int().positive().max(253402300799)
const challenge = profile
  .extend({
    linked: z.literal(false),
    link_code: z.string().regex(/^[A-Z2-7]{8}$/),
    challenge_id: uuid,
    observed_at: time,
    expires_at: time,
  })
  .refine((v) => v.expires_at > v.observed_at && v.expires_at - v.observed_at <= 120)
export type Status = z.infer<typeof profile>
export type Pending = z.infer<typeof challenge> & { started: ReturnType<typeof stamp> }

export function normalizeCode(input: string) {
  return /^[A-Za-z2-7]{8}$/.test(input) ? input.toUpperCase() : null
}

export { secondsLeft as left }
export async function loadLink(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  requireVerified(session)
  const result = await request(path, profile, undefined, signal, { ...options, status: 200 })
  await sameUser(session, signal, refreshAddress)
  if (result.account !== session.user.email) throw new ApiProblem('invalid_response')
  return result
}

export async function startLink(session: Session, current_password: string, signal?: AbortSignal) {
  requireVerified(session)
  if (!validPassword(current_password)) throw new ApiProblem('invalid_input')
  await sameUser(session, signal)
  const started = stamp()
  const reply = await request(
    path + '/start',
    challenge,
    {
      method: 'POST',
      csrf: session.csrf_token,
      data: { current_password, confirm: true },
    },
    signal,
    { ...options, status: 201 },
  )
  if (reply.account !== session.user.email) throw new ApiProblem('invalid_response')
  const attempt = { ...reply, started }
  if (!secondsLeft(attempt)) throw new ApiProblem('link_expired')
  return attempt
}

export async function cancelLink(session: Session, challenge_id: string, signal?: AbortSignal) {
  requireVerified(session)
  if (!uuid.safeParse(challenge_id).success) throw new ApiProblem('invalid_input')
  return request(
    path + '/cancel',
    z.undefined(),
    { method: 'POST', csrf: session.csrf_token, data: { challenge_id } },
    signal,
    { ...options, status: 204 },
  )
}

export async function completeLink(
  session: Session,
  attempt: Pending,
  approval: string,
  factor_code: string,
  signal?: AbortSignal,
) {
  requireVerified(session)
  const approval_code = normalizeCode(approval)
  if (attempt.account !== session.user.email || !approval_code || !/^\d{6}$/.test(factor_code))
    throw new ApiProblem('invalid_input')
  if (!secondsLeft(attempt)) throw new ApiProblem('link_expired')
  await sameUser(session, signal)
  if (!secondsLeft(attempt)) throw new ApiProblem('link_expired')
  return request(
    path + '/confirm',
    z.undefined(),
    {
      method: 'POST',
      csrf: session.csrf_token,
      data: { challenge_id: attempt.challenge_id, approval_code, factor_code, confirm: true },
    },
    signal,
    { ...options, status: 204 },
  )
}
