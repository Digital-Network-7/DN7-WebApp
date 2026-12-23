import { z } from 'zod'
import { ApiProblem, request, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { encoder, scalar, uuid } from '../api/wire'
import { utc } from './membership'

const login = z
  .strictObject({
    id: uuid,
    browser: z.enum(['edge', 'firefox', 'chrome', 'safari', 'other']),
    platform: z.enum(['ios', 'android', 'windows', 'macos', 'linux', 'other']),
    issued_at: z.int().positive(),
    expires_at: z.int().positive(),
  })
  .refine((item) => item.expires_at - item.issued_at === 86400)
export type Login = z.infer<typeof login>
function before(a: Login, b: Login) {
  return a.issued_at > b.issued_at || (a.issued_at === b.issued_at && a.id < b.id)
}

export const loginPage = z
  .strictObject({
    current: login,
    others: z.array(login).max(25),
    next_cursor: uuid.nullable(),
  })
  .refine(({ current, others, next_cursor }) => {
    if (next_cursor !== null && (others.length !== 25 || next_cursor !== others.at(-1)?.id))
      return false
    const seen = new Set([current.id])
    for (const [index, item] of others.entries()) {
      if (seen.has(item.id) || (index > 0 && !before(others[index - 1]!, item))) return false
      seen.add(item.id)
    }
    return true
  })
export type Logins = z.infer<typeof loginPage>

export function appendLogins(previous: Logins, page: Logins): Logins {
  const a = previous.current,
    b = page.current
  const tail = previous.others.at(-1)
  const head = page.others[0]
  const seen = new Set(previous.others.map((item) => item.id))
  if (
    !tail ||
    previous.next_cursor !== tail.id ||
    a.id !== b.id ||
    a.issued_at !== b.issued_at ||
    a.expires_at !== b.expires_at ||
    a.browser !== b.browser ||
    a.platform !== b.platform ||
    (head && !before(tail, head)) ||
    page.others.some((item) => seen.has(item.id))
  )
    throw new ApiProblem('version_conflict', 412)
  return { current: a, others: [...previous.others, ...page.others], next_cursor: page.next_cursor }
}

// Most rows need eight digits. Extend only colliding prefixes, including
// collisions with the current login, so every confirmation has a unique ID.
export function labels(data: Logins) {
  const ids = [data.current.id, ...data.others.map((item) => item.id)].sort()
  const result = new Map<string, string>()
  for (const [index, id] of ids.entries()) {
    let width = 8
    for (const neighbor of [ids[index - 1], ids[index + 1]]) {
      while (neighbor && width < id.length && neighbor.slice(0, width) === id.slice(0, width))
        width++
    }
    result.set(id, id.slice(0, width))
  }
  return result
}
export function loginTime(seconds: number) {
  // Do not truncate or throw on positive safe integers outside Date's range.
  return seconds <= 253402300799 ? utc(seconds) : String(seconds) + ' s (Unix, UTC)'
}

export async function readLogins(session: Session, signal: AbortSignal, previous?: Logins) {
  const cursor = previous?.next_cursor
  if (
    previous &&
    (!cursor || !uuid.safeParse(cursor).success || cursor !== previous.others.at(-1)?.id)
  )
    throw new ApiProblem('invalid_input')
  const page = await request(
    'account/logins' + (cursor ? '?after=' + cursor : ''),
    loginPage,
    undefined,
    signal,
    { status: 200, errors: true },
  )
  signal.throwIfAborted()
  await verifySession(session, signal)
  return previous ? appendLogins(previous, page) : page
}

export type Command =
  | { action: 'one'; id: string }
  | { action: 'others'; current: string }
  | { action: 'password'; current: string; next: string; repeat: string }

function valid(value: string) {
  if (value.length > 128 || !scalar(value)) return false
  const size = encoder.encode(value).length
  return size >= 12 && size <= 128
}
export function invalid(command: Command) {
  if (command.action === 'one') return
  if (!valid(command.current)) return 'current_length'
  if (command.action === 'password') {
    if (!valid(command.next)) return 'new_length'
    if (command.next === command.current) return 'same_password'
    if (command.repeat !== command.next) return 'password_mismatch'
  }
}

// The browser has one cookie jar across tabs. Check its identity immediately
// before mutating. A failed preflight is distinguishable from a lost write.
export async function changeLogin(
  session: Session,
  data: Logins,
  command: Command,
  signal: AbortSignal,
) {
  const issue = invalid(command)
  if (issue) throw new ApiProblem(issue)
  if (
    command.action === 'one' &&
    (!uuid.safeParse(command.id).success ||
      command.id === data.current.id ||
      !data.others.some((item) => item.id === command.id))
  )
    throw new ApiProblem('invalid_input')
  signal.throwIfAborted()
  try {
    await verifySession(session, signal)
  } catch (error) {
    if (error instanceof ApiProblem && error.isExpired) throw error
    throw new ApiProblem('preflight_failed')
  }
  signal.throwIfAborted()
  const csrf = session.csrf_token
  const strict = { status: 204, errors: true } as const
  switch (command.action) {
    case 'one':
      return request(
        'account/logins/' + command.id,
        z.undefined(),
        { method: 'DELETE', csrf },
        signal,
        strict,
      )
    case 'others':
      return request(
        'account/logins/revoke-others',
        z.undefined(),
        { method: 'POST', csrf, data: { current_password: command.current } },
        signal,
        strict,
      )
    case 'password':
      return request(
        'account/password',
        z.undefined(),
        {
          method: 'PUT',
          csrf,
          data: { current_password: command.current, new_password: command.next },
        },
        signal,
        strict,
      )
  }
}
