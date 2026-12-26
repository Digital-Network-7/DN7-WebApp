import { z } from 'zod'
import { ApiProblem, request, type RefreshAddress } from '../api/client'
import { stamp } from '../api/clock'
import type { Session } from '../api/models'
import { uuid } from '../api/wire'
import { dn7Account, validAuxiliary, validPassword } from './names'
import { requireVerified, sameUser, secondsLeft } from './verified'

const root = 'account/auxiliary'
const options = { limit: 1536, errors: true }
const time = z.int().positive().max(253402300799)
const day = 86400
const status = z
  .strictObject({
    account: z.string().refine(dn7Account),
    observed_at: time,
    eligible: z.boolean(),
    pending: z
      .strictObject({
        request_id: uuid,
        created_at: time,
        stage: z.enum(['notifying', 'waiting', 'review']),
        review_at: time.nullable(),
        expires_at: time,
      })
      .nullable(),
  })
  .refine(({ pending: p, observed_at: now }) => {
    if (!p) return true
    if (p.created_at > now || now >= p.expires_at) return false
    if (p.stage === 'notifying') return p.review_at === null && p.expires_at === p.created_at + day
    if (p.review_at === null || p.expires_at !== p.review_at + day) return false
    const sent = p.review_at - 3 * day
    return (
      p.created_at <= sent &&
      sent < p.created_at + day &&
      sent <= now &&
      (p.stage === 'review') === now >= p.review_at
    )
  })
const challenge = z
  .strictObject({ challenge_id: uuid, observed_at: time, expires_at: time })
  .refine((v) => v.observed_at < v.expires_at && v.expires_at - v.observed_at <= 300)
export type AuxiliaryStatus = z.infer<typeof status>
export type Proof = z.infer<typeof challenge> & {
  account: string
  request_id: string | null
  started: ReturnType<typeof stamp>
}
type Factors = { current_password: string; authenticator_code: string; new_email: string }
const otp = /^\d{6}$/
const post = (s: Session, data: object) => ({
  method: 'POST' as const,
  csrf: s.csrf_token,
  data: { ...data, confirm: true },
})
function check(s: Session, reply: AuxiliaryStatus) {
  if (reply.account !== s.user.email) throw new ApiProblem('invalid_response')
  return reply
}
export async function loadAuxiliary(
  session: Session,
  signal?: AbortSignal,
  refreshAddress?: RefreshAddress,
) {
  requireVerified(session)
  const reply = await request(root, status, undefined, signal, { ...options, status: 200 })
  await sameUser(session, signal, refreshAddress)
  return check(session, reply)
}
export async function startAuxiliary(
  session: Session,
  { new_email, current_password, authenticator_code }: Factors,
  request_id: string | null,
  signal?: AbortSignal,
): Promise<Proof> {
  requireVerified(session)
  if (
    !validPassword(current_password) ||
    !validAuxiliary(new_email) ||
    !otp.test(authenticator_code) ||
    (request_id !== null && !uuid.safeParse(request_id).success)
  )
    throw new ApiProblem('invalid_input')
  await sameUser(session, signal)
  const started = stamp()
  const data = {
    new_email,
    current_password,
    authenticator_code,
    ...(request_id ? { request_id } : {}),
  }
  const response = await request(
    root + (request_id ? '/review' : '/start'),
    challenge,
    post(session, data),
    signal,
    { ...options, status: 201 },
  )
  const proof = { ...response, request_id, started, account: session.user.email }
  if (!secondsLeft(proof)) throw new ApiProblem('proof_expired')
  return proof
}
export async function submitAuxiliary(
  session: Session,
  proof: Proof,
  email_code: string,
  recovery_code?: string,
  signal?: AbortSignal,
) {
  requireVerified(session)
  const { challenge_id, request_id } = proof
  if (
    proof.account !== session.user.email ||
    !otp.test(email_code) ||
    (request_id === null
      ? !/^[A-Z2-7]{26}$/.test(recovery_code ?? '')
      : recovery_code !== undefined || !uuid.safeParse(request_id).success) ||
    !uuid.safeParse(challenge_id).success
  )
    throw new ApiProblem('invalid_input')
  if (!secondsLeft(proof)) throw new ApiProblem('proof_expired')
  await sameUser(session, signal)
  if (!secondsLeft(proof)) throw new ApiProblem('proof_expired')
  if (request_id) {
    return request(
      root + '/confirm',
      z.undefined(),
      post(session, { challenge_id, email_code, request_id }),
      signal,
      { ...options, status: 204 },
    )
  }
  const reply = check(
    session,
    await request(
      root + '/request',
      status,
      post(session, { challenge_id, email_code, recovery_code }),
      signal,
      { ...options, status: 202 },
    ),
  )
  if (!reply.pending || reply.pending.stage !== 'notifying')
    throw new ApiProblem('invalid_response')
  return reply
}
export async function cancelAuxiliary(session: Session, request_id: string, signal?: AbortSignal) {
  requireVerified(session)
  if (!uuid.safeParse(request_id).success) throw new ApiProblem('invalid_input')
  await sameUser(session, signal)
  return request(root + '/cancel', z.undefined(), post(session, { request_id }), signal, {
    ...options,
    status: 204,
  })
}
