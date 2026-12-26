import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem, verifySession } from '../api/client'
import type { Session } from '../api/models'
import { readAgents, readStandby, type Position } from './client'
import type { Inventory, StandbyList } from './wire'

const disabled: Inventory = { enabled: false, items: [] }
const period = 30_000

export function useAgents(session: Session, signOut: (expired: boolean) => void) {
  const [snapshot, setSnapshot] = useState<Inventory>(disabled)
  const [standby, setStandby] = useState<StandbyList>()
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const active = useRef<AbortController | null>(null)
  const loaded = useRef<Position | null>(null)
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
        const data = await readAgents(pending.signal, page ?? undefined)
        if (pending.signal.aborted) return
        const report =
          data.enabled && data.items.some((item) => item.online)
            ? await readStandby(pending.signal, page ?? undefined)
            : undefined
        if (pending.signal.aborted) return
        // Both lists are scoped to a cookie that can change in another tab.
        if (data.enabled || data.items.length) await verifySession(session, pending.signal)
        if (pending.signal.aborted) return
        loaded.current = page
        setPosition(page)
        setStandby(report)
        poll = data.enabled || data.items.length > 0
        setSnapshot(data)
        setStale(false)
      } catch (e) {
        if (pending.signal.aborted) return
        if (e instanceof ApiProblem && e.isExpired) {
          poll = false
          signOut(true)
        } else if (e instanceof ApiProblem && e.code === 'not_found' && e.status === 404) {
          // Earlier Servers do not expose the optional Agent control module.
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
  function refresh(focus?: string) {
    if (focus && (pager || snapshot.items.length === 128)) return request({ from: focus })
    return request()
  }
  return { snapshot, standby, stale, busy, pager, refresh, retryAt, setRetryAt }
}
