import { useState, useCallback, useEffect } from 'react'
import { LockKeyhole, ShieldCheck, Inbox } from 'lucide-react'
import { ApiProblem, type RefreshAddress } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { Busy, Dialog, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import type { Overview, Protection as Status } from './schema'
import { Protection } from './Protection'
import { Reader } from './Reader'
import type { RemovalState } from './Removal'
import { elapsed, stamp } from '../api/clock'
import { explain, useMailTask } from './task'
import './mail.css'

interface Props {
  session: Session
  refreshAddress: RefreshAddress
  removal: RemovalState
  signOut: SignOut
  dismiss: () => void
}
type State = { status: Status; box?: Overview; at: ReturnType<typeof stamp> }
export default function Mail({ session, signOut, dismiss, removal, refreshAddress }: Props) {
  const { t } = useLocale()
  const [state, setState] = useState<State>()
  const [replace, setReplace] = useState(false)
  const [paused, setPaused] = useState(false)
  const forget = useCallback(() => {
    setState(undefined)
    setReplace(false)
  }, [])
  const { busy, error, cancel, run } = useMailTask(session, signOut, forget, refreshAddress)
  const load = useCallback(() => {
    const at = stamp()
    run(
      async (api) => {
        const status = await api.status()
        const box = status.unlocked_until !== null ? await api.overview() : undefined
        if (
          box &&
          elapsed(at) >= Math.min(59000, (box.unlocked_until - box.observed_at - 1) * 1000)
        )
          throw new ApiProblem('inbox_locked', 403)
        return { status, box, at }
      },
      (next) => {
        if (document.hidden) {
          forget()
          setPaused(true)
        } else setState(next)
      },
      forget,
    )
  }, [run, forget])
  const refresh = useCallback(() => {
    cancel()
    forget()
    setPaused(false)
    load()
  }, [cancel, forget, load])
  useEffect(refresh, [refresh])
  const protecting = !!state && (!state.box || replace)
  useEffect(() => {
    const pause = () => {
      cancel()
      forget()
      setPaused(true)
    }
    const hide = () => {
      if (document.hidden && !protecting) pause()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', pause)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', pause)
    }
  }, [cancel, forget, protecting])
  const locked = useCallback(() => {
    cancel()
    forget()
    setPaused(true)
  }, [forget, cancel])
  useEffect(() => {
    const box = state?.box
    if (!state || !box || replace) return
    // Recheck the login, batch and address before the display lease expires.
    // A hidden tab or late timer cannot retain a readable mailbox indefinitely.
    const left =
      Math.min(59000, (box.unlocked_until - box.observed_at - 1) * 1000) - elapsed(state.at)
    if (left <= 0) {
      locked()
      return
    }
    const timer = setTimeout(locked, left)
    const check =
      left > 6500
        ? setTimeout(load, box.state === 'active' ? Math.min(left - 5000, 38000) : 1200)
        : undefined
    const wake = () => {
      if (elapsed(state.at) >= Math.min(59000, (box.unlocked_until - box.observed_at - 1) * 1000))
        locked()
    }
    window.addEventListener('focus', wake)
    return () => {
      clearTimeout(timer)
      clearTimeout(check)
      window.removeEventListener('focus', wake)
    }
  }, [load, locked, state, replace])
  function lock() {
    cancel()
    forget()
    run(
      (api) => api.lock(),
      refresh,
      () => setPaused(true),
    )
  }
  const box = state?.box
  const active = box?.state === 'active' && !replace
  const unavailable = error instanceof ApiProblem && error.status === 404
  return (
    <Dialog
      title={t('个人收件箱', 'Personal inbox')}
      dismiss={dismiss}
      className={active ? 'mail-dialog reading' : 'mail-dialog'}
      focusInput={false}
    >
      <div className="mail-top">
        <div>
          <Inbox size={17} />
          <bdi>{session.user.email}</bdi>
        </div>
        {box && !replace && (
          <button type="button" className="link" onClick={lock}>
            <LockKeyhole size={14} />
            {t('锁定收件箱', 'Lock inbox')}
          </button>
        )}
      </div>
      {error != null && (
        <Problem>
          {unavailable
            ? t('当前服务器尚未开启收件箱。', 'This server has not enabled inboxes.')
            : explain(error, t)}
        </Problem>
      )}
      {!state && (
        <div className="mail-blank">
          {busy ? (
            <Busy />
          ) : (
            <>
              {paused && (
                <p>
                  {t(
                    '收件内容已隐藏。继续前将重新检查访问权限。',
                    'Contents hidden. Access will be checked again before continuing.',
                  )}
                </p>
              )}
              <button className="secondary" type="button" onClick={refresh}>
                {t('重新检查', 'Check again')}
              </button>
            </>
          )}
        </div>
      )}
      {state && (!box || replace) && (
        <Protection
          status={state.status}
          busy={busy}
          run={run}
          refresh={refresh}
          replace={replace}
        />
      )}
      {box && !replace && box.state === 'provisioning' && (
        <div role="status" className="mail-blank">
          <Busy />
          {t('正在开通或更新收件地址…', 'Provisioning or updating your inbox…')}
          <button type="button" className="link" onClick={refresh}>
            {t('刷新', 'Refresh')}
          </button>
        </div>
      )}
      {active && box && state && (
        <>
          <Reader
            key={box.address_revision}
            removal={removal}
            session={session}
            box={box}
            signOut={signOut}
            lock={locked}
            onChange={load}
          />
          <div className="mail-safety">
            <span>
              <ShieldCheck size={15} />
              {t('剩余恢复码 ', 'Recovery codes left ')}
              {state.status.remaining_codes}
            </span>
            <button
              type="button"
              className="link"
              onClick={() => {
                cancel()
                setReplace(true)
              }}
            >
              {t('重新生成恢复码', 'Replace recovery codes')}
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}
