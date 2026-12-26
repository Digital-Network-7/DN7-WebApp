import { z } from 'zod'
import { ApiProblem, registrationEnabled, request, verifySession } from '../api/client'
import { elapsed, stamp } from '../api/clock'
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

function allowed(session: Session) {
  if (!registrationEnabled() || !dn7Account(session.user.email))
    throw new ApiProblem('registration_closed', 403)
}
async function current(session: Session, signal?: AbortSignal) {
  const verified = await verifySession(session, signal)
  if (verified.user.email !== session.user.email) throw new ApiProblem('address_changed')
}

export function normalizeCode(input: string) {
  return /^[A-Za-z2-7]{8}$/.test(input) ? input.toUpperCase() : null
}

export function left(attempt: Pending) {
  // Unix second timestamps omit the fraction. Drop that second and the
  // entire round trip rather than display a code after its deadline.
  const ttl = (attempt.expires_at - attempt.observed_at - 1) * 1000
  return Math.max(0, Math.ceil((ttl - elapsed(attempt.started)) / 1000))
}

export async function loadLink(session: Session, signal?: AbortSignal) {
  allowed(session)
  const result = await request(path, profile, undefined, signal, { ...options, status: 200 })
  if (result.account !== session.user.email) throw new ApiProblem('invalid_response')
  await current(session, signal)
  return result
}

export async function startLink(session: Session, current_password: string, signal?: AbortSignal) {
  allowed(session)
  if (!validPassword(current_password)) throw new ApiProblem('invalid_input')
  await current(session, signal)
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
  if (!left(attempt)) throw new ApiProblem('link_expired')
  return attempt
}

export async function cancelLink(session: Session, challenge_id: string, signal?: AbortSignal) {
  allowed(session)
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
  allowed(session)
  const approval_code = normalizeCode(approval)
  if (attempt.account !== session.user.email || !approval_code || !/^\d{6}$/.test(factor_code))
    throw new ApiProblem('invalid_input')
  if (!left(attempt)) throw new ApiProblem('link_expired')
  await current(session, signal)
  if (!left(attempt)) throw new ApiProblem('link_expired')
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
