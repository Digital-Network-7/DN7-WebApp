import { z } from 'zod'
import { scalar, uuid } from '../api/wire'

const tier = z.enum(['free', 'pro', 'ultra'])
const limit = { free: 1, pro: 2, ultra: 5 } as const
const revision = z.number().int().positive().safe()
const seconds = revision.max(253402300799)
const state = z.enum(['eligible', 'frozen_limit', 'frozen_region'])
const region = z.enum(['mainland', 'overseas'])
export type Region = z.infer<typeof region>
export type Status = z.infer<typeof state>
export function labelValid(text: string) {
  return (
    scalar(text) &&
    [...text.trim()].length >= 1 &&
    [...text.trim()].length <= 48 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)
  )
}
const item = z.strictObject({
  id: uuid,
  name: z.string().refine((v) => labelValid(v) && v.trim() === v),
  region,
  created_at: seconds,
  revision,
  keep_rank: revision.nullable(),
  state,
  on_expiry: state.nullable(),
})
export type Network = z.infer<typeof item>
export const preferences = (items: Network[]) =>
  items
    .filter((a) => a.keep_rank !== null)
    .sort((a, b) => a.keep_rank! - b.keep_rank!)
    .map((a) => a.id)

// Same order as Server. Unranked items keep their serial creation order,
// including when two networks were created in the same second.
export function ordered(items: Network[], ids: string[]) {
  const rank = new Map(ids.map((id, index) => [id, index]))
  return [...items].sort((a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length))
}
export function preview(items: Network[], ids: string[], plan: z.infer<typeof tier>) {
  let available: number = limit[plan]
  const result = new Map<string, Status>()
  for (const row of ordered(items, ids)) {
    if (plan === 'free' && row.region !== 'mainland') result.set(row.id, 'frozen_region')
    else if (available === 0) result.set(row.id, 'frozen_limit')
    else {
      result.set(row.id, 'eligible')
      available--
    }
  }
  return result
}

export const inventory = z
  .strictObject({
    revision,
    plan: tier,
    limit: revision,
    remaining: z.number().int().nonnegative().safe(),
    ends_at: seconds.nullable(),
    observed_at: seconds,
    notice_days: z.union([z.literal(1), z.literal(3), z.literal(7)]).nullable(),
    items: z.array(item),
    forwarding: z.literal(false),
  })
  .refine((value) => {
    const { items, plan, ends_at, observed_at, notice_days } = value
    if (
      value.limit !== limit[plan] ||
      (plan === 'free') !== (ends_at === null) ||
      (ends_at !== null && ends_at <= observed_at)
    )
      return false
    const byId = new Map(items.map((n) => [n.id, n]))
    const ids = preferences(items)
    if (byId.size !== items.length || ids.some((id, i) => byId.get(id)?.keep_rank !== i + 1))
      return false
    const now = preview(items, ids, plan)
    const expiry = preview(items, ids, 'free')
    let active = 0
    let affected = false
    for (const row of items) {
      if (
        row.created_at > observed_at ||
        row.revision > value.revision ||
        now.get(row.id) !== row.state ||
        row.on_expiry !== (ends_at === null ? null : expiry.get(row.id))
      )
        return false
      if (row.state === 'eligible') {
        active++
        if (row.on_expiry && row.on_expiry !== 'eligible') affected = true
      }
    }
    if (notice_days && (!affected || !ends_at || ends_at - observed_at > notice_days * 86400))
      return false
    return value.remaining === value.limit - active
  })
export type Inventory = z.infer<typeof inventory>
export type Change =
  | { kind: 'create'; name: string; region: Region }
  | { kind: 'remove'; id: string }
  | { kind: 'order'; ids: string[] }

export function allowed(before: Inventory, change: Change) {
  const ids = new Set(before.items.map((n) => n.id))
  switch (change.kind) {
    case 'create':
      return (
        before.remaining > 0 &&
        labelValid(change.name) &&
        region.safeParse(change.region).success &&
        (before.plan !== 'free' || change.region === 'mainland')
      )
    case 'remove':
      return ids.has(change.id)
    case 'order':
      return change.ids.every((id) => ids.delete(id))
  }
}

export function matches(before: Inventory, change: Change, after: Inventory) {
  if (
    !allowed(before, change) ||
    after.revision !== before.revision + 1 ||
    before.plan !== after.plan ||
    before.ends_at !== after.ends_at ||
    after.observed_at < before.observed_at
  )
    return false
  const kept = before.items.filter((n) => change.kind !== 'remove' || n.id !== change.id)
  const ids = change.kind === 'order' ? change.ids : preferences(kept)
  if (after.items.length !== kept.length + Number(change.kind === 'create')) return false
  if (preferences(after.items).join() !== ids.join()) return false
  if (
    !kept.every((row, i) => {
      const other = after.items[i]
      return (
        other &&
        other.id === row.id &&
        other.region === row.region &&
        other.created_at === row.created_at &&
        other.name === row.name &&
        other.revision === row.revision + Number(row.state !== other.state)
      )
    })
  )
    return false
  if (change.kind !== 'create') return true
  const added = after.items.at(-1)!
  return (
    added.name === change.name.trim() &&
    added.region === change.region &&
    added.revision === 1 &&
    added.created_at === after.observed_at &&
    added.state === 'eligible'
  )
}
