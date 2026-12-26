import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { describe } from '../api/problems'
import type { Translate } from '../ui/locale'
import { mailApi, type MailApi } from './api'

export function explain(error: unknown, t: Translate) {
  switch (error instanceof ApiProblem ? error.code : '') {
    case 'current_password_invalid':
      return t('当前密码不正确。', 'The current password is incorrect.')
    case 'verification_invalid':
      return t(
        '验证未通过。请检查确认串，或等待验证器显示新的动态码。',
        'Check your confirmation string or wait for a fresh authenticator code.',
      )
    case 'inbox_locked':
      return t('收件箱已锁定，请重新验证。', 'The inbox is locked. Verify again.')
    case 'address_changed':
      return t('地址已改变。请重新载入工作台。', 'Your address changed. Reload the workspace.')
    case 'version_conflict':
    case 'operation_conflict':
      return t('内容已变化，请刷新后再操作。', 'The record changed. Refresh before trying again.')
    case 'not_found':
      return t('此内容不可用，请刷新核对。', 'This item is unavailable. Refresh to check again.')
    default:
      return describe(error, t)
  }
}

export type Run = <T>(
  action: (api: MailApi) => Promise<T>,
  done: (value: T) => void,
  failed?: (error: unknown) => void,
) => void

// Only the most recent, still-mounted view may commit a response. No automatic mutation retries.
export function useMailTask(session: Session, signOut: SignOut, lock: () => void) {
  const job = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const stop = useCallback(() => {
    job.current?.abort()
    job.current = null
  }, [])
  const cancel = useCallback(() => {
    stop()
    setBusy(false)
    setError(undefined)
  }, [stop])
  useEffect(() => stop, [stop])
  const run = useCallback<Run>(
    (action, done, failed) => {
      if (job.current) return
      const request = new AbortController()
      job.current = request
      setBusy(true)
      setError(undefined)
      const api = mailApi(session, request.signal)
      const settle = () => {
        if (job.current !== request || request.signal.aborted) return false
        job.current = null
        setBusy(false)
        return true
      }
      void action(api).then(
        (value) => {
          if (settle()) done(value)
        },
        (error) => {
          if (!settle()) return
          if (error instanceof ApiProblem) {
            if (error.isExpired) {
              signOut(true)
              return
            }
            if (
              error.code === 'inbox_locked' ||
              error.code === 'address_changed' ||
              (error.status === 403 && error.code !== 'current_password_invalid')
            )
              lock()
          }
          setError(error)
          failed?.(error)
        },
      )
    },
    [session, signOut, lock],
  )
  return { busy, error, cancel, run }
}

export function stamp() {
  return { mono: performance.now(), wall: Date.now() }
}
export function elapsed(start: ReturnType<typeof stamp>) {
  const delta = Date.now() - start.wall
  return delta < 0 ? Infinity : Math.max(delta, performance.now() - start.mono)
}
