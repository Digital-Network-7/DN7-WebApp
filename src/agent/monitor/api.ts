import { ApiProblem, request, verifySession } from '../../api/client'
import type { Session } from '../../api/models'
import { uuid } from '../../api/wire'
import { sameDevice, type Binding } from '../wire'
import {
  cursor,
  periodSchema,
  reportSchema,
  ruleSchema,
  sameRule,
  smaller,
  type Period,
  type Report,
  type Rule,
} from './model'

export type Query = { period: Period; before?: string }
export type Save = { previous: Report; rule: Rule; confirm: true }

export async function monitoring(
  session: Session,
  binding: Binding,
  query: Query | Save,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!uuid.safeParse(binding.agent_id).success || !uuid.safeParse(binding.device_id).success)
    throw new ApiProblem('invalid_input', 400)
  let path = 'agent/monitoring/' + binding.agent_id
  let mutation
  if ('previous' in query) {
    const { previous, rule, confirm } = query
    if (
      confirm !== true ||
      !reportSchema.safeParse(previous).success ||
      !sameDevice(previous, binding) ||
      !ruleSchema.safeParse(rule).success ||
      sameRule(rule, previous.policy) ||
      (!previous.policy.enabled && (!previous.capable || !rule.enabled))
    )
      throw new ApiProblem('invalid_input', 400)
    mutation = {
      method: 'PUT' as const,
      csrf: session.csrf_token,
      version: previous.revision,
      data: { ...rule, confirm },
    }
  } else {
    if (
      !periodSchema.safeParse(query.period).success ||
      (query.before !== undefined && !cursor.safeParse(query.before).success)
    )
      throw new ApiProblem('invalid_input', 400)
    path += '?period=' + query.period + (query.before ? '&before=' + query.before : '')
  }
  const data = await request(path, reportSchema, mutation, signal, {
    status: 200,
    errors: true,
    limit: 64 * 1024,
  })
  await verifySession(session, signal)
  signal.throwIfAborted()
  const valid =
    'previous' in query
      ? data.revision === query.previous.revision + 1 &&
        data.history.period === 'hour' &&
        data.observed_at >= query.previous.observed_at &&
        sameRule(data.policy, query.rule)
      : data.history.period === query.period &&
        data.alerts.recent.every((a) => !query.before || smaller(a.id, query.before))
  if (!sameDevice(data, binding) || !valid) throw new ApiProblem('invalid_response')
  return data
}
