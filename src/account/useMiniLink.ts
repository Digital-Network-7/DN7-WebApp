import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem, type RefreshAddress } from '../api/client'
import type { Session, SignOut } from '../api/models'
import {
  cancelLink,
  completeLink,
  left,
  loadLink,
  startLink,
  type Pending,
  type Status,
} from './miniLink'

export function useMiniLink(
  session: Session,
  signOut: SignOut,
  dismiss: () => void,
  refreshAddress: RefreshAddress,
) {
  const [status, setStatus] = useState<Status>()
  const [pending, setPending] = useState<Pending>()
  const [seconds, setSeconds] = useState(0)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<unknown>()
  const request = useRef<AbortController | null>(null)

  // Only a live view may settle a request. Rechecks are reads, never repeats.
  const run = useCallback(
    async (action: (signal: AbortSignal) => Promise<void>) => {
      if (request.current) return
      const current = new AbortController()
      request.current = current
      setError(undefined)
      setBusy(true)
      try {
        await action(current.signal)
      } catch (error) {
        if (current.signal.aborted) return
        if (error instanceof ApiProblem && error.isExpired) signOut(true)
        else setError(error)
      } finally {
        if (request.current === current) {
          request.current = null
          setBusy(false)
        }
      }
    },
    [signOut],
  )

  const refresh = useCallback(
    () =>
      run(async (signal) => {
        setStatus(undefined)
        const next = await loadLink(session, signal, refreshAddress)
        if (!signal.aborted) setStatus(next)
      }),
    [session, run, refreshAddress],
  )
  useEffect(() => {
    void refresh()
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [refresh])
  useEffect(() => {
    if (!pending) return
    const tick = () => {
      const remaining = left(pending)
      setSeconds(remaining)
      if (!remaining && !request.current) {
        setPending(undefined)
        setError(new ApiProblem('link_expired'))
      }
    }
    tick()
    const timer = window.setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [pending])
  function start(password: string) {
    if (!status || status.linked || pending) return
    void run(async (signal) => {
      const attempt = await startLink(session, password, signal)
      if (signal.aborted) return
      setSeconds(left(attempt))
      setPending(attempt)
    })
  }
  function close() {
    if (request.current) return
    if (!pending) return dismiss()
    const id = pending.challenge_id
    setPending(undefined)
    setStatus(undefined)
    void run(async (signal) => {
      try {
        await cancelLink(session, id, signal)
        if (!signal.aborted) dismiss()
      } catch (error) {
        if (error instanceof ApiProblem && error.isExpired) throw error
        throw new ApiProblem('cancel_unknown')
      }
    })
  }
  function confirm(approval: string, factor: string) {
    if (!pending) return
    void run(async (signal) => {
      try {
        await completeLink(session, pending, approval, factor, signal)
        if (!signal.aborted) signOut(false, 'linked')
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ApiProblem) {
          if (error.isExpired) throw error
          if (['invalid_input', 'verification_invalid', 'rate_limited'].includes(error.code))
            throw error
        }
        setPending(undefined)
        setStatus(undefined)
        if (
          error instanceof ApiProblem &&
          ['link_expired', 'operation_conflict', 'address_changed'].includes(error.code)
        )
          throw error
        // A missing or unreadable final reply can mean that the write
        // committed, invalidating this session. Never assume either outcome.
        try {
          const latest = await loadLink(session, signal)
          if (!signal.aborted) setStatus(latest)
        } catch (check) {
          if (!signal.aborted && check instanceof ApiProblem && check.isExpired) {
            signOut(true, 'link_unknown')
            return
          }
        }
        throw new ApiProblem('link_unknown')
      }
    })
  }
  return { status, pending, seconds, busy, error, refresh, start, confirm, close }
}
