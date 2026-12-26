import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import type { Session } from '../api/models'
import { readDirectory, type Position } from './client'
import {
  sameDevice,
  type AgentDevice,
  type Binding,
  type Inventory,
  type StandbyList,
} from './wire'

// Owner replies confirm a binding change. Only a fresh directory can
// establish presence, measurements and whether the owner can act on it.
export type Confirmation =
  { binding: Binding; device_name: string; replace?: Binding } | { revoked: Binding }
export type ListedAgent = AgentDevice & { verifying?: true }
export type AgentRetry = { pairing: number; revoke: number }
type Directory = Omit<Inventory, 'items'> & { items: ListedAgent[]; checkingEmpty?: boolean }

export const installation = ({ device_id, agent_id }: Binding) => device_id + ':' + agent_id

export function applyConfirmation(current: Directory, confirmed: Confirmation): Directory {
  if ('revoked' in confirmed) {
    const items = current.items.filter((item) => !sameDevice(item, confirmed.revoked))
    if (items.length === current.items.length) return current
    // The final local row may have been the end of a later page.
    return { ...current, items, checkingEmpty: !items.length }
  }
  const { replace, binding, device_name } = confirmed
  if (!replace) return current
  return {
    ...current,
    items: current.items.map((item) =>
      sameDevice(item, replace)
        ? { ...binding, device_name, online: false, verifying: true }
        : item,
    ),
  }
}

const disabled: Inventory = { enabled: false, items: [] }
const period = 30_000

export function useAgents(session: Session, signOut: (expired: boolean) => void) {
  const [snapshot, setSnapshot] = useState<Directory>(disabled)
  const [standby, setStandby] = useState<StandbyList>()
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retryAt, setRetryAt] = useState<AgentRetry>({ pairing: 0, revoke: 0 })
  const active = useRef<AbortController | null>(null)
  const loaded = useRef<Position | null>(null)
  const directorySeen = useRef(false)
  // Only explicit confirmations add an entry, scoped to this workspace.
  const retired = useRef(new Set<string>())
  const [position, setPosition] = useState<Position | null>(null)
  const next = useRef<number | undefined>(undefined)
  const request = useCallback(
    async function load(page = loaded.current) {
      window.clearTimeout(next.current)
      active.current?.abort()
      const pending = new AbortController()
      active.current = pending
      setBusy(true)
      setStandby(undefined)
      let poll = true
      try {
        const { data, report, position } = await readDirectory(session, pending.signal, page)
        if (pending.signal.aborted) return
        if (data.items.some((item) => retired.current.has(installation(item)))) {
          throw new ApiProblem('invalid_response')
        }
        directorySeen.current = true
        loaded.current = position
        setPosition(position)
        setStandby(report)
        poll = data.enabled || data.items.length > 0
        setSnapshot(data)
        setStale(false)
      } catch (e) {
        if (pending.signal.aborted) return
        if (e instanceof ApiProblem && e.isExpired) {
          poll = false
          signOut(true)
        } else if (
          !page &&
          !directorySeen.current &&
          e instanceof ApiProblem &&
          e.code === 'not_found' &&
          e.status === 404
        ) {
          // An older Server may lack Agent support. Once a directory has
          // been verified, a later 404 cannot prove the account is empty.
          poll = false
          loaded.current = null
          setPosition(null)
          setSnapshot(disabled)
          setStale(false)
        } else {
          // Do not present previously cached metrics as live after a failed read.
          setStale(true)
        }
      } finally {
        if (!pending.signal.aborted) {
          setBusy(false)
          if (poll && !document.hidden) next.current = window.setTimeout(() => void load(), period)
        }
      }
    },
    [session, signOut],
  )

  useEffect(() => {
    function visibility() {
      window.clearTimeout(next.current)
      if (document.hidden) {
        active.current?.abort()
        setStandby(undefined)
        setStale(true)
      } else void request()
    }
    void request()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.clearTimeout(next.current)
      active.current?.abort()
    }
  }, [session, request])
  const cursor = snapshot.next_cursor
  const pager =
    position || cursor
      ? {
          busy,
          first: position ? () => void request(null) : undefined,
          next: cursor ? () => void request({ after: cursor }) : undefined,
        }
      : undefined
  function refresh(confirmed?: Confirmation) {
    if (confirmed) {
      const prior = 'revoked' in confirmed ? confirmed.revoked : confirmed.replace
      if (prior) {
        retired.current.add(installation(prior))
        setSnapshot((current) => applyConfirmation(current, confirmed))
      }
      if ('binding' in confirmed && (pager || snapshot.items.length === 128))
        return request({ from: confirmed.binding.device_id })
    }
    return request()
  }
  return { snapshot, standby, stale, busy, pager, refresh, retryAt, setRetryAt }
}
