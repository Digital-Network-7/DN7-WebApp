import { request, ApiProblem, registrationEnabled, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { allowed, inventory, matches, type Change, type Inventory } from './model'

type Write = { before: Inventory; change: Change }
export async function readNetworks(
  session: Session,
  signal: AbortSignal,
  write?: Write,
): Promise<Inventory> {
  if (!registrationEnabled()) throw new ApiProblem('not_found', 404)
  signal.throwIfAborted()
  let path = 'networks'
  let mutation
  if (write) {
    const { before, change } = write
    if (!inventory.safeParse(before).success || !allowed(before, change))
      throw new ApiProblem('invalid_input', 400)
    const auth = { csrf: session.csrf_token, version: before.revision }
    switch (change.kind) {
      case 'create':
        mutation = {
          ...auth,
          method: 'POST' as const,
          data: { name: change.name.trim(), region: change.region },
        }
        break
      case 'order':
        path += '/order'
        mutation = { ...auth, method: 'PUT' as const, data: { network_ids: change.ids } }
        break
      case 'remove':
        path += '/' + change.id
        mutation = { ...auth, method: 'DELETE' as const }
        break
    }
  }
  const result = await request(path, inventory, mutation, signal, { status: 200, errors: true })
  const actual = await verifySession(session, signal)
  signal.throwIfAborted()
  if (actual.user.plan !== result.plan) throw new ApiProblem('inventory_changed', 412)
  if (write && !matches(write.before, write.change, result))
    throw new ApiProblem('invalid_response')
  return result
}
