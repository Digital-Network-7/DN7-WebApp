import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import type { Session } from '../api/models'
import { checkVersion, library, remove, save } from './client'
import { type Draft, type Snippet, type Destination, confirmOnce, previewLife } from './model'

type View =
  | { kind: 'list' }
  | { kind: 'edit'; item?: Snippet }
  | { kind: 'delete'; item: Snippet }
  | { kind: 'review'; item: Snippet; target: Destination; commit: ReturnType<typeof confirmOnce> }
  | { kind: 'expired' | 'paused'; item: Snippet }

export function useLibrary(session: Session, signOut: (expired: boolean) => void) {
  const [view, setView] = useState<View>({ kind: 'list' })
  const [items, setItems] = useState<Snippet[]>()
  const [busy, setBusy] = useState<'read' | 'write'>()
  const [problem, setProblem] = useState<unknown>()
  const [uncertain, setUncertain] = useState(false)
  const last = useRef<AbortController | undefined>(undefined)

  const run = useCallback(
    async (kind: 'read' | 'write', task: (signal: AbortSignal) => Promise<() => void>) => {
      if (last.current) return
      const stop = new AbortController()
      last.current = stop
      setBusy(kind)
      setProblem(undefined)
      try {
        const commit = await task(stop.signal)
        if (!stop.signal.aborted) commit()
      } catch (error) {
        if (stop.signal.aborted) return
        if (error instanceof ApiProblem && error.isExpired) signOut(true)
        else {
          // A failed response after a mutation leaves the outcome uncertain.
          // Require a fresh list before any further changes.
          if (
            kind === 'write' &&
            (!(error instanceof ApiProblem) || !error.status || error.status >= 500)
          ) {
            setUncertain(true)
            setItems(undefined)
          } else if (error instanceof ApiProblem && (error.status === 404 || error.status === 412))
            setItems(undefined)
          setProblem(error)
        }
      } finally {
        if (last.current === stop) {
          last.current = undefined
          setBusy(undefined)
        }
      }
    },
    [signOut],
  )

  const reload = useCallback(
    () =>
      run('read', async (signal) => {
        const rows = await library(session, signal)
        return () => setItems(rows)
      }),
    [run, session],
  )
  useEffect(() => {
    void reload()
    return () => {
      last.current?.abort()
      last.current = undefined
    }
  }, [reload])
  useEffect(() => {
    if (view.kind !== 'review') return
    const expire = () => setView({ kind: 'expired', item: view.item })
    const visibility = () => {
      if (document.hidden) expire()
    }
    const timer = window.setTimeout(expire, previewLife)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', expire)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', expire)
    }
  }, [view])

  function go(next: View) {
    if (last.current) return
    setUncertain(false)
    setProblem(undefined)
    setView(next)
    if (next.kind === 'list' && !items) void reload()
  }
  const back = () => go({ kind: 'list' })
  function review(item: Snippet, target: Destination) {
    void run('read', async (signal) => {
      const verified = await checkVersion(session, item, signal)
      return () => {
        if (document.hidden) {
          setView({ kind: 'expired', item })
          return
        }
        setView({
          kind: 'review',
          target,
          item: verified,
          commit: confirmOnce(target, verified.command),
        })
      }
    })
  }
  function update(draft: Draft, item?: Snippet) {
    if (!items) return
    void run('write', async () => {
      const result = await save(session, draft, item)
      return () => {
        setItems([result, ...items.filter((entry) => entry.id !== result.id)])
        setView({ kind: 'list' })
      }
    })
  }
  function erase(item: Snippet) {
    if (!items) return
    void run('write', async () => {
      await remove(session, item)
      return () => {
        setItems(items.filter((entry) => entry.id !== item.id))
        setView({ kind: 'list' })
      }
    })
  }
  return { view, items, busy, problem, uncertain, go, back, reload, review, update, erase }
}
