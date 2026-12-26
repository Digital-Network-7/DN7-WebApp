import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { readNetworks } from './api'
import type { Inventory, Change } from './model'

export function nextReview(value: Inventory) {
  if (!value.ends_at) return
  const end = value.ends_at
  return [7, 3, 1, 0].map((d) => end - d * 86400).find((at) => at > value.observed_at)
}

export function useNetworks(session: Session, signOut: SignOut) {
  const pending = useRef<AbortController | null>(null)
  const missedReview = useRef(false)
  const [busy, setBusy] = useState<'read' | 'write'>()
  const [data, setData] = useState<Inventory>()
  const [error, setError] = useState<unknown>()
  const [saved, setSaved] = useState<Change['kind']>()
  const run = useCallback(
    function request(write?: { before: Inventory; change: Change }, preserveError = false) {
      if (pending.current) return
      const job = new AbortController()
      pending.current = job
      missedReview.current = false
      setBusy(write ? 'write' : 'read')
      if (!preserveError) setError(undefined)
      setSaved(undefined)
      void readNetworks(session, job.signal, write).then(
        (snapshot) => {
          if (pending.current !== job) return
          pending.current = null
          setBusy(undefined)
          setData(snapshot)
          setSaved(write?.change.kind)
        },
        (error) => {
          if (pending.current !== job) return
          pending.current = null
          setBusy(undefined)
          if (error instanceof ApiProblem && error.isExpired) {
            signOut(true)
            return
          }
          // Uncertain completion or a stale inventory requires an explicit read.
          // Never repeat a change after a dropped response.
          const duplicate =
            write?.change.kind === 'create' &&
            error instanceof ApiProblem &&
            error.status === 409 &&
            error.code === 'network_name_taken'
          if (!duplicate) setData(undefined)
          setError(error)
          // Only a name conflict retains the same inventory, so its consumed
          // timer would never be replaced. Refresh once and keep the form error.
          if (duplicate && missedReview.current) request(undefined, true)
        },
      )
    },
    [session, signOut],
  )
  useEffect(() => {
    run()
    const restore = () => {
      if (!document.hidden) run()
    }
    document.addEventListener('visibilitychange', restore)
    window.addEventListener('pageshow', restore)
    return () => {
      pending.current?.abort()
      pending.current = null
      document.removeEventListener('visibilitychange', restore)
      window.removeEventListener('pageshow', restore)
    }
  }, [run])
  useEffect(() => {
    if (!data) return
    const due = nextReview(data)
    if (!due) return
    // Relative to the Server observation. Recheck long deadlines in bounded
    // intervals so they can never overflow the browser's signed timer.
    const timer = setTimeout(
      () => {
        if (pending.current) missedReview.current = true
        else run()
      },
      Math.min((due - data.observed_at) * 1000 + 150, 6 * 3600_000),
    )
    return () => clearTimeout(timer)
  }, [data, run])
  return { busy, data, error, saved, run }
}
