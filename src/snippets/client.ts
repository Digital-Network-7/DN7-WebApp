import { z } from 'zod'
import { ApiProblem, request, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { type Draft, type Snippet, problem, record, page, maxSnippets } from './model'

const path = 'snippets'
// A page can contain 100 commands, each 2048 bytes of JSON-escaped text.
const limit = 512 * 1024
const invalid = () => new ApiProblem('invalid_response')

export async function library(session: Session, signal: AbortSignal) {
  const all: Snippet[] = []
  let after = ''
  do {
    const url = path + (after ? '?after=' + after : '')
    const current = await request(url, page, undefined, signal, { status: 200, limit })
    for (const item of current.items) {
      const last = all.at(-1)
      if ((last && item.id <= last.id) || all.length >= maxSnippets) throw invalid()
      all.push(item)
    }
    after = current.next_cursor ?? ''
    if (
      after &&
      (current.items.length === 0 || after !== all.at(-1)?.id || all.length >= maxSnippets)
    )
      throw invalid()
  } while (after)
  await verifySession(session, signal)
  return all
}
export async function checkVersion(session: Session, item: Snippet, signal: AbortSignal) {
  const latest = await request(path + '/' + item.id, record, undefined, signal, { status: 200 })
  await verifySession(session, signal)
  if (latest.id !== item.id) throw invalid()
  if (latest.version !== item.version) throw new ApiProblem('version_conflict', 412)
  if (latest.command !== item.command || latest.name !== item.name) throw invalid()
  return latest
}
export async function save(session: Session, draft: Draft, item?: Snippet) {
  if (problem(draft)) throw new ApiProblem('invalid_input')
  const data = { name: draft.name.trim(), command: draft.command }
  const row = await request(
    item ? path + '/' + item.id : path,
    record,
    {
      method: item ? 'PUT' : 'POST',
      data,
      csrf: session.csrf_token,
      version: item?.version,
    },
    undefined,
    { status: item ? 200 : 201 },
  )
  if (
    (item && row.id !== item.id) ||
    row.version !== (item?.version ?? 0) + 1 ||
    row.name !== data.name ||
    row.command !== data.command
  )
    throw invalid()
  return row
}
export async function remove(session: Session, item: Snippet) {
  await request(
    path + '/' + item.id,
    z.undefined(),
    {
      method: 'DELETE',
      csrf: session.csrf_token,
      version: item.version,
    },
    undefined,
    { status: 204 },
  )
}
