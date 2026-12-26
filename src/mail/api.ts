import { z } from 'zod'
import {
  ApiProblem,
  registrationEnabled,
  request,
  verifySession,
  type RefreshAddress,
} from '../api/client'
import type { Session } from '../api/models'
import { dn7Account } from '../account/names'
import { uuid } from '../api/wire'
import * as wire from './schema'

export type Update =
  | { action: 'star' | 'read'; value: boolean }
  | { action: 'inbox' | 'archive' | 'spam' | 'trash' | 'restore' }
export type Approval = { operation_id: string; message_id: string; revision: number }
type Proof = { current_password: string; code: string }
type Write = { method: 'POST' | 'PUT'; data?: unknown; version?: number }
function requireMatch(ok: boolean): asserts ok {
  if (!ok) throw new ApiProblem('invalid_response')
}
function identity(id: string) {
  requireMatch(uuid.safeParse(id).success)
  return id
}
const post = (data?: unknown, version?: number): Write => ({ method: 'POST', data, version })

export function mailApi(session: Session, signal: AbortSignal, refreshAddress?: RefreshAddress) {
  async function read<T>(
    path: string,
    schema: z.ZodType<T>,
    mutation?: Write,
    limit?: number,
    status: 200 | 204 = 200,
  ) {
    if (!registrationEnabled() || !dn7Account(session.user.email))
      throw new ApiProblem('inbox_unavailable', 404)
    signal.throwIfAborted()
    const result = await request(
      path,
      schema,
      mutation && { ...mutation, csrf: session.csrf_token },
      signal,
      { status, limit, errors: true },
    )
    const check = !mutation && (path === 'account/protection' || path === 'mail')
    const actual = await verifySession(session, signal, check ? refreshAddress : undefined)
    signal.throwIfAborted()
    if (actual.user.email !== session.user.email) throw new ApiProblem('address_changed', 409)
    return result
  }
  function empty(path: string, data?: unknown) {
    return read('account/' + path, z.undefined(), post(data), undefined, 204)
  }
  async function decision(
    path: string,
    target: Approval,
    write?: { mutation: Write; state: 'prepared' | 'committed' },
  ) {
    const result = await read('mail/' + path, wire.removal, write?.mutation)
    requireMatch(
      (!write || result.state === write.state) &&
        result.message_id === target.message_id &&
        result.revision === target.revision &&
        result.operation_id === target.operation_id,
    )
    return result
  }
  return {
    status: () => read('account/protection', wire.protection),
    begin: (current_password: string) =>
      read('account/protection/setup', wire.setup, post({ current_password })),
    bind: (challenge_id: string, code: string) =>
      read('account/protection/enroll', wire.recovery, post({ challenge_id, code })),
    confirm: (batch_id: string, confirmation: string) =>
      empty('recovery/confirm', { batch_id, confirmation }),
    replace: (proof: Proof) => read('account/recovery/replace', wire.recovery, post(proof)),
    lock: () => empty('protection/lock'),
    unlock: (code: string) => empty('protection/unlock', { code }),
    async overview() {
      const result = await read('mail', wire.overview)
      requireMatch(result.address === session.user.email)
      return result
    },
    search: (filter: wire.Filter) =>
      read('mail/search', wire.page(filter), post(filter), 128 * 1024),
    async open(id: string) {
      const result = await read('mail/messages/' + identity(id), wire.detail, undefined, 192 * 1024)
      requireMatch(result.message.id === id)
      return result
    },
    async part(message: wire.Summary, part: number) {
      const result = await read(
        'mail/messages/' + identity(message.id) + '/text',
        wire.block,
        post({ part, revision: message.revision }),
        144 * 1024,
      )
      requireMatch(result.part === part)
      return result.text
    },
    async update(item: wire.Summary, change: Update) {
      const result = await read('mail/messages/' + identity(item.id), wire.summary, {
        method: 'PUT',
        version: item.revision,
        data: change,
      })
      requireMatch(
        result.id === item.id &&
          [item.revision, item.revision + 1].includes(result.revision) &&
          result.subject === item.subject &&
          result.sender === item.sender &&
          result.arrived_at === item.arrived_at &&
          result.size === item.size &&
          result.attachment_count === item.attachment_count &&
          result.read === (change.action === 'read' ? change.value : item.read) &&
          result.starred === (change.action === 'star' ? change.value : item.starred),
      )
      switch (change.action) {
        case 'restore':
          requireMatch(item.folder === 'trash' && result.folder !== 'trash')
          break
        case 'read':
        case 'star':
          requireMatch(result.folder === item.folder)
          break
        default:
          requireMatch(result.folder === change.action)
      }
      if (
        item.folder !== result.folder ||
        item.read !== result.read ||
        item.starred !== result.starred
      )
        requireMatch(result.revision === item.revision + 1)
      return result
    },
    prepare: (target: Approval, proof: Proof) =>
      decision('messages/' + identity(target.message_id) + '/removal', target, {
        mutation: post({ operation_id: identity(target.operation_id), ...proof }, target.revision),
        state: 'prepared',
      }),
    commit: (target: Approval) =>
      decision('removals/' + identity(target.operation_id), target, {
        mutation: post({ message_id: identity(target.message_id) }, target.revision),
        state: 'committed',
      }),
    reconcile: (target: Approval) => decision('removals/' + identity(target.operation_id), target),
  }
}
export type MailApi = ReturnType<typeof mailApi>
