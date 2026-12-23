import { useCallback, useEffect, useState } from 'react'
import { ApiProblem, verifySession } from '../api/client'
import type { Session } from '../api/models'
import type { Membership } from './membership'

type Summary = Pick<Membership, 'plan' | 'ends_at'>

// The workspace badge is a hint. Only the server can decide access. A paid
// plan can expire while the panel is closed, including in a suspended tab.
export function usePlan(session: Session, panelOpen: boolean, signOut: (expired: boolean) => void) {
  const [current, setCurrent] = useState<Summary | undefined>({
    plan: session.user.plan,
    ends_at: null,
  })
  const verified = useCallback(({ plan, ends_at }: Membership) => setCurrent({ plan, ends_at }), [])
  useEffect(() => {
    if (panelOpen) return
    const expires = current?.ends_at === null || !current ? Infinity : current.ends_at * 1000
    let pending: AbortController | undefined
    let timer: number | undefined
    async function check() {
      if (document.hidden || pending) return
      const controller = new AbortController()
      pending = controller
      try {
        const { user } = await verifySession(session, controller.signal)
        if (controller.signal.aborted) return
        if (user.plan !== current?.plan || Date.now() >= expires)
          setCurrent({ plan: user.plan, ends_at: null })
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof ApiProblem && error.isExpired) signOut(true)
        else if (Date.now() >= expires) setCurrent(undefined)
      } finally {
        pending = undefined
      }
    }
    const schedule = () => {
      const remaining = expires - Date.now()
      if (remaining <= 0) void check()
      else if (Number.isFinite(remaining))
        timer = window.setTimeout(schedule, Math.min(remaining + 500, 2147483647))
    }
    schedule()
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      pending?.abort()
      document.removeEventListener('visibilitychange', check)
    }
  }, [session, current, panelOpen, signOut])
  return { plan: current?.plan, verified }
}
