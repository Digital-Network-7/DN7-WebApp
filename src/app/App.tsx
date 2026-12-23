import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem, me } from '../api/client'
import { describe } from '../api/problems'
import type { PasswordNotice, Session } from '../api/models'
import { Auth } from '../auth/Auth'
import { Logo, Busy, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import { Workspace } from '../workspace/Workspace'

type View =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'signed-out'; expired: boolean; passwordNotice?: PasswordNotice }
  | { kind: 'workspace'; session: Session }

export function App() {
  const { t } = useLocale()
  const [view, setView] = useState<View>({ kind: 'loading' })
  const check = useRef<AbortController | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)

  const bootstrap = useCallback(async () => {
    check.current?.abort()
    const current = new AbortController()
    check.current = current
    setView({ kind: 'loading' })
    try {
      const session = await me(current.signal)
      if (!current.signal.aborted) setView({ kind: 'workspace', session })
    } catch (error) {
      if (current.signal.aborted) return
      setView(
        error instanceof ApiProblem && error.isExpired
          ? { kind: 'signed-out', expired: false }
          : { kind: 'failed', error },
      )
    }
  }, [])

  useEffect(() => {
    void bootstrap()
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('dn7.auth')
      channel.current.onmessage = () => void bootstrap()
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) void bootstrap()
    }
    window.addEventListener('pageshow', restore)
    return () => {
      check.current?.abort()
      channel.current?.close()
      channel.current = null
      window.removeEventListener('pageshow', restore)
    }
  }, [bootstrap])

  const change = useCallback((next: View) => {
    check.current?.abort()
    setView(next)
    channel.current?.postMessage('changed')
  }, [])
  const signOut = useCallback(
    (expired: boolean, passwordNotice?: PasswordNotice) =>
      change({ kind: 'signed-out', expired, passwordNotice }),
    [change],
  )

  if (view.kind === 'signed-out')
    return (
      <Auth
        onSession={(session) => change({ kind: 'workspace', session })}
        expired={view.expired}
        passwordNotice={view.passwordNotice}
      />
    )
  if (view.kind === 'workspace')
    return <Workspace key={view.session.user.id} session={view.session} signOut={signOut} />
  return (
    <main className="loading">
      <Logo size={48} />
      {view.kind === 'failed' ? (
        <>
          <Problem>{describe(view.error, t)}</Problem>
          <button className="secondary" onClick={bootstrap}>
            {t('重试', 'Retry')}
          </button>
        </>
      ) : (
        <div role="status">
          <Busy />
          {t('正在连接 DN7', 'Connecting to DN7')}
        </div>
      )}
    </main>
  )
}
