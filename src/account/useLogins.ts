import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem, verifySession } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { changeLogin, readLogins, type Command, type Login, type Logins } from './logins'

export type Choice =
  { action: 'one'; item: Login; label: string } | { action: 'others' | 'password' }
export type Failure =
  | 'outdated'
  | 'load'
  | 'unavailable'
  | 'current_password_invalid'
  | 'rate_limited'
  | 'invalid_input'
  | 'preflight_failed'
  | 'unconfirmed_password'
  | 'unconfirmed_revoke'

function readFailure(e: unknown): Failure {
  if (e instanceof ApiProblem) {
    if (e.status === 412) return 'outdated'
    if (e.status === 404 && e.code === 'not_found') return 'unavailable'
    if (e.status === 429) return 'rate_limited'
  }
  return 'load'
}

function rejected(e: unknown): Failure | undefined {
  if (!(e instanceof ApiProblem)) return
  if (e.status === 403 && e.code === 'current_password_invalid') return e.code
  if (e.status === 400 && e.code === 'invalid_input') return e.code
  if (e.status === 429 && e.code === 'rate_limited') return e.code
  if (e.code === 'preflight_failed') return 'preflight_failed'
  if (e.status === 404 || e.status === 409 || e.status === 412) return 'outdated'
}

// Only the owner of the current operation may update the dialog. An explicit
// refresh always starts at page one and abandons any previous cursor.
export function useLogins(session: Session, signOut: SignOut) {
  const [data, setData] = useState<Logins>()
  const [choice, setChoice] = useState<Choice>()
  const [busy, setBusy] = useState<'read' | 'more' | 'write' | undefined>('read')
  const [error, setError] = useState<Failure>()
  const [success, setSuccess] = useState<'one' | 'others'>()
  const current = useRef<AbortController | undefined>(undefined)
  const writing = useRef(false)
  const deliberate = useRef(false)

  const load = useCallback(
    async (previous?: Logins, notice?: 'one' | 'others') => {
      if (writing.current) return
      current.current?.abort()
      const active = new AbortController()
      current.current = active
      deliberate.current = false
      setChoice(undefined)
      setError(undefined)
      setSuccess(notice)
      setBusy(previous ? 'more' : 'read')
      if (!previous) setData(undefined)
      try {
        const page = await readLogins(session, active.signal, previous)
        if (!active.signal.aborted) setData(page)
      } catch (e) {
        if (active.signal.aborted) return
        if (e instanceof ApiProblem && e.isExpired) return signOut(true)
        setData(undefined)
        setError(readFailure(e))
        deliberate.current = true
      } finally {
        if (!active.signal.aborted) {
          current.current = undefined
          setBusy(undefined)
        }
      }
    },
    [session, signOut],
  )

  useEffect(() => {
    function visible() {
      if (writing.current || deliberate.current) return
      if (document.hidden) {
        current.current?.abort()
        current.current = undefined
        setChoice(undefined)
        setData(undefined)
        setBusy('read')
      } else void load()
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      current.current?.abort()
    }
  }, [load])

  function select(next?: Choice) {
    if (current.current || !data) return
    setSuccess(undefined)
    setError(undefined)
    setChoice(next)
  }
  async function submit(command: Command) {
    if (
      current.current ||
      !choice ||
      !data ||
      document.hidden ||
      choice.action !== command.action ||
      (command.action === 'one' && (choice.action !== 'one' || choice.item.id !== command.id))
    )
      return
    const active = new AbortController()
    const { signal } = active
    current.current = active
    writing.current = true
    setError(undefined)
    setBusy('write')
    try {
      await changeLogin(session, data, command, signal)
      if (signal.aborted) return
      if (command.action === 'password') return signOut(false, 'changed')
      writing.current = false
      void load(undefined, command.action)
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof ApiProblem && e.isExpired) return signOut(true)
      const issue = rejected(e)
      if (issue && issue !== 'outdated') {
        setError(issue)
        return
      }
      if (!issue && command.action === 'password') {
        // A committed change invalidates even this browser. A read can
        // establish that sign-in is necessary, never that the write succeeded.
        try {
          await verifySession(session, signal)
        } catch (check) {
          if (signal.aborted) return
          if (check instanceof ApiProblem && check.isExpired) return signOut(true, 'unknown')
        }
      }
      if (signal.aborted) return
      deliberate.current = true
      setData(undefined)
      setChoice(undefined)
      setError(
        issue ?? (command.action === 'password' ? 'unconfirmed_password' : 'unconfirmed_revoke'),
      )
    } finally {
      if (current.current === active && !signal.aborted) {
        current.current = undefined
        writing.current = false
        setBusy(undefined)
      }
    }
  }
  return { data, choice, busy, error, success, select, load, submit }
}
