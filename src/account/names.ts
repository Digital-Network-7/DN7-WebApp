import { z } from 'zod'
import { ApiProblem, request, verifySession, registrationEnabled } from '../api/client'
import type { Session } from '../api/models'
import { uuid, encoder } from '../api/wire'
import type { Translate } from '../ui/locale'
import { describe } from '../api/problems'

const domain = '@dn7.cn'
const nameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/)
  .refine((v) => !v.includes('..'))
const reserved = new Set([
  'admin',
  'postmaster',
  'abuse',
  'support',
  'security',
  'noreply',
  'root',
  'dn7',
  'mailer-daemon',
])
export const address = (name: string) => name + domain
export const normalizedName = (raw: string) => {
  const value = raw.trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(value)) return null
  const name = value.toLowerCase()
  return nameSchema.safeParse(name).success && !reserved.has(name) ? name : null
}
export const validPassword = (value: string) => {
  const n = encoder.encode(value).length
  return n >= 12 && n <= 128
}
export const dn7Account = (email: string) =>
  email.endsWith(domain) && nameSchema.safeParse(email.slice(0, -domain.length)).success
export const validAuxiliary = (v: string) =>
  /^(?=.{3,254}$)[a-zA-Z0-9.!#$%&'*+/=?^_{}|~\x60-]+@[\da-z-]+(?:\.[\da-z-]+)+$/i.test(v) &&
  !/(?:@|\.)dn7\.cn$/i.test(v)

const epoch = z.int().min(0).max(253402300799)
const challengeSchema = z.strictObject({
  challenge_id: uuid,
  email: z.string().refine(dn7Account),
  expires_at: epoch,
})
const modeSchema = z.strictObject({ mode: z.enum(['local', 'verified']) })
const grantSchema = z.strictObject({ grant: z.string().regex(/^[\w-]{43}$/) })
const createdSchema = z.strictObject({ email: z.string().refine(dn7Account) })
const options = { limit: 4096, errors: true }
function local() {
  if (!registrationEnabled()) throw new ApiProblem('registration_closed', 403)
}
export async function mode() {
  local()
  return (
    await request('auth/registration', modeSchema, undefined, undefined, {
      status: 200,
      ...options,
    })
  ).mode
}
export type Challenge = z.infer<typeof challengeSchema>
export async function startSignup(name: string, auxiliary_email: string) {
  local()
  if (normalizedName(name) !== name || !validAuxiliary(auxiliary_email))
    throw new ApiProblem('invalid_input')
  const challenge = await request(
    'auth/signup/start',
    challengeSchema,
    { method: 'POST', data: { source: 'web', name, auxiliary_email } },
    undefined,
    { status: 202, ...options },
  )
  if (challenge.email !== address(name)) throw new ApiProblem('invalid_response')
  return challenge
}
export async function checkCode(challenge: Challenge, code: string) {
  local()
  if (!/^\d{6}$/.test(code)) throw new ApiProblem('verification_invalid')
  const proof = await request(
    'auth/signup/verify',
    grantSchema,
    { method: 'POST', data: { challenge_id: challenge.challenge_id, code } },
    undefined,
    { status: 200, ...options },
  )
  return proof.grant
}
export async function createAccount(challenge: Challenge, grant: string, password: string) {
  local()
  if (!validPassword(password)) throw new ApiProblem('invalid_input')
  const result = await request(
    'auth/signup/finish',
    createdSchema,
    { method: 'POST', data: { challenge_id: challenge.challenge_id, grant, password } },
    undefined,
    { status: 201, ...options },
  )
  if (result.email !== challenge.email) throw new ApiProblem('invalid_response')
  return result.email
}

export const profileSchema = z
  .strictObject({
    name: nameSchema,
    revision: z.int().positive(),
    year: z.int().min(1970).max(9999),
    remaining: z.union([z.literal(0), z.literal(1)]),
    next_reset_at: epoch,
    observed_at: epoch,
    suggest_name: z.boolean(),
    protected: z
      .strictObject({ name: nameSchema, expires_at: epoch, can_restore: z.boolean() })
      .nullable(),
  })
  .refine((x) => {
    const until = Date.UTC(x.year + 1, 0, 1) / 1000 - 28800
    return (
      x.next_reset_at === until &&
      x.observed_at < until &&
      x.observed_at >= Date.UTC(x.year, 0, 1) / 1000 - 28800 &&
      (!x.suggest_name || (x.revision === 1 && /^wx[a-z0-9]{8}$/.test(x.name))) &&
      (!x.protected ||
        (x.protected.name !== x.name &&
          x.protected.expires_at > x.observed_at &&
          x.protected.expires_at - x.observed_at <= 30 * 86400))
    )
  })
export type Profile = z.infer<typeof profileSchema>
export type NameAction =
  { action: 'rename'; name: string; release?: string } | { action: 'restore'; name: string }

async function identity(session: Session, profile: Profile, signal?: AbortSignal) {
  const active = await verifySession(session, signal)
  if (active.user.email !== address(profile.name)) throw new ApiProblem('version_conflict', 412)
  return profile
}
export async function readName(session: Session, signal?: AbortSignal) {
  const profile = await request('account/name', profileSchema, undefined, signal, {
    status: 200,
    ...options,
  })
  return identity(session, profile, signal)
}
export async function skipName(session: Session, previous: Profile) {
  if (!previous.suggest_name) throw new ApiProblem('invalid_input')
  const profile = await request(
    'account/name/dismiss',
    profileSchema,
    { method: 'POST', csrf: session.csrf_token, version: previous.revision, data: {} },
    undefined,
    { status: 200, ...options },
  )
  if (
    profile.suggest_name ||
    profile.revision !== previous.revision ||
    profile.name !== previous.name ||
    profile.remaining !== previous.remaining
  )
    throw new ApiProblem('invalid_response')
  return identity(session, profile)
}
export async function changeName(
  session: Session,
  prior: Profile,
  change: NameAction,
  current_password: string,
) {
  if (
    !validPassword(current_password) ||
    change.name === prior.name ||
    normalizedName(change.name) !== change.name
  )
    throw new ApiProblem('invalid_input')
  if (change.action === 'restore') {
    if (!prior.protected?.can_restore || change.name !== prior.protected.name)
      throw new ApiProblem('operation_conflict')
  } else if (
    !prior.remaining ||
    prior.protected?.name !== change.release ||
    change.name === prior.protected?.name
  )
    throw new ApiProblem('release_required')
  const profile = await request(
    'account/name',
    profileSchema,
    {
      method: 'PUT',
      csrf: session.csrf_token,
      version: prior.revision,
      data: { change, current_password, expected_year: prior.year },
    },
    undefined,
    { status: 200, ...options },
  )
  if (
    profile.year !== prior.year ||
    profile.name !== change.name ||
    profile.protected?.name !== prior.name ||
    profile.revision !== prior.revision + 1 ||
    profile.remaining ||
    profile.protected.can_restore !== (change.action === 'rename')
  )
    throw new ApiProblem('invalid_response')
  return identity(session, profile)
}
export function explainName(error: unknown, t: Translate) {
  switch (error instanceof ApiProblem ? error.code : '') {
    case 'email_taken':
      return t(
        '此名称已被使用或仍在保护期内，请选择其他名称。',
        'That name is taken or protected. Choose another.',
      )
    case 'operation_conflict':
      return t(
        '账户资料有冲突。请核对绑定的邮箱或刷新账户信息。',
        'Account details conflict. Check the linked email or refresh your account.',
      )
    case 'verification_invalid':
      return t(
        '验证码或注册凭证不正确、已使用或已过期。请检查后重试或重新申请。',
        'The code or grant is incorrect, used or expired. Check the code or start again.',
      )
    case 'current_password_invalid':
      return t('当前密码不正确。', 'Incorrect current password.')
    case 'name_year_changed':
      return t(
        '北京时间已跨年，本次未改名。请刷新并重新核对年度次数。',
        'The year changed in Beijing. No name was changed. Refresh to review the new allowance.',
      )
    case 'rename_spent':
      return t('今年的改名机会已使用。', 'Your name change for this year has been used.')
    case 'version_conflict':
    case 'release_required':
      return t(
        '名称归属或保护状态已变化，请刷新后重新确认。',
        'Name ownership or protection changed. Refresh and confirm again.',
      )
    default:
      return describe(error, t)
  }
}
