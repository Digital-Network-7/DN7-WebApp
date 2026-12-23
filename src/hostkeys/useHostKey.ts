import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import type { Device, Identity, Session } from '../api/models'
import { decide, readKey } from './api'
import { follows, type Binding, type HostKey } from './model'

type Scope = Binding & { session: Session }
type Visit = {
  owner: Scope
  stop: AbortController
  key?: HostKey | null
  locked: boolean
}
type Issue = 'conflict' | 'unknown' | 'unavailable'
type Snapshot = {
  owner: Scope
  key: HostKey | null
  phase: 'ready' | 'review' | 'writing' | 'refresh' | Issue
}

function conflict(e: unknown) {
  return (
    e instanceof ApiProblem &&
    (e.status === 409 || e.status === 412 || e.status === 404 || e.code === 'version_conflict')
  )
}

// Track only the selected SSH device. Browser tabs, terminal tabs and the
// device list can all change independently while a request is in flight.
export function useHostKey(
  session: Session,
  device: Device | undefined,
  identity: Identity | undefined,
  signOut: (expired: boolean) => void,
  refresh: () => Promise<void>,
  block: (id: string) => void,
) {
  const owner = useMemo(
    () =>
      device && identity && device.identity_id === identity.id
        ? { session, device, identity }
        : undefined,
    [session, device, identity],
  )
  const active = useRef<Visit | undefined>(undefined)
  const [data, setData] = useState<Snapshot>()
  const snapshot = data?.owner === owner ? data : undefined
  const [seen] = useState(() => new Map<string, HostKey>())
  useLayoutEffect(() => () => seen.clear(), [session, seen])

  useLayoutEffect(() => {
    function clear() {
      active.current?.stop.abort()
      active.current = undefined
    }
    function load() {
      // A submitted request must settle even while the tab is in the
      // background. An uncertain write requires a deliberate refresh.
      if (active.current?.locked) return
      clear()
      setData(undefined)
      if (!owner || document.hidden) return
      const stop = new AbortController()
      const visit: Visit = { owner, stop, locked: false }
      active.current = visit
      void readKey(owner.session, owner, stop.signal)
        .then((key) => {
          if (stop.signal.aborted) return
          // An enrolled device may disappear from the current operator
          // assignment. It cannot silently return to optional review.
          const known = seen.get(owner.device.id)
          if (known && (!key || !follows(known, key))) throw new ApiProblem('version_conflict')
          if (key) {
            seen.set(owner.device.id, key)
            if (key.state !== 'trusted') block(owner.device.id)
          }
          visit.key = key
          setData({ owner, key, phase: 'ready' })
        })
        .catch((e: unknown) => {
          if (stop.signal.aborted) return
          if (e instanceof ApiProblem && e.isExpired) return signOut(true)
          setData({ owner, key: null, phase: conflict(e) ? 'conflict' : 'unavailable' })
        })
    }
    load()
    document.addEventListener('visibilitychange', load)
    return () => {
      document.removeEventListener('visibilitychange', load)
      clear()
    }
  }, [owner, block, signOut, seen])

  function review(open: boolean) {
    if (!snapshot?.key || active.current?.locked || active.current?.key !== snapshot.key) return
    setData({ ...snapshot, phase: open ? 'review' : 'ready' })
  }
  async function submit() {
    const visit = active.current
    if (
      snapshot?.phase !== 'review' ||
      !snapshot.key ||
      !visit ||
      visit.locked ||
      document.hidden ||
      visit.owner !== snapshot.owner ||
      visit.key !== snapshot.key
    )
      return
    // Lock synchronously, before the first await and before React re-renders.
    visit.locked = true
    setData({ ...snapshot, phase: 'writing' })
    const { owner, key } = snapshot
    const action = key.state === 'trusted' ? 'revoke' : 'confirm'
    const signal = visit.stop.signal
    try {
      const updated = await decide(owner.session, owner, key, action, signal)
      if (signal.aborted) return
      seen.set(owner.device.id, updated)
      if (action === 'revoke') block(owner.device.id)
      setData({ owner, key: updated, phase: 'refresh' })
      // Rediscover independent grants. A decision never opens a connection.
      void refresh()
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof ApiProblem && e.isExpired) return signOut(true)
      if (action === 'revoke') block(owner.device.id)
      setData({ owner, key: null, phase: conflict(e) ? 'conflict' : 'unknown' })
    }
  }

  return {
    snapshot,
    review,
    submit,
    refresh,
    dialog: snapshot?.phase === 'review' || snapshot?.phase === 'writing',
    // This flag can suppress stale launch controls. A true value alone
    // conveys no grant, even when a key was explicitly trusted.
    permits: snapshot?.phase === 'ready' && (!snapshot.key || snapshot.key.state === 'trusted'),
  }
}
export type HostReview = ReturnType<typeof useHostKey>
