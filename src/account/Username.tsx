import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, RotateCcw, ShieldCheck } from 'lucide-react'
import { ApiProblem } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { Busy, Dialog, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import {
  address,
  changeName,
  explainName,
  normalizedName,
  readName,
  skipName,
  validPassword,
  type NameAction,
  type Profile,
} from './names'
import { NameField } from './NameField'

interface Props {
  session: Session
  signOut: SignOut
  changed: (profile: Profile) => boolean
  dismiss: () => void
  suggestion?: Profile
}

export function Username({ session, signOut, changed, dismiss, suggestion }: Props) {
  const { lang, t } = useLocale()
  const [profile, setProfile] = useState(suggestion)
  const [choice, setChoice] = useState<NameAction>()
  const [initial, setInitial] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(!suggestion)
  const [problem, setProblem] = useState<unknown>()
  const [saved, setSaved] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const pass = useRef<HTMLInputElement>(null)
  const fmt = (at: number) =>
    new Intl.DateTimeFormat(lang, {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(at * 1000))
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ApiProblem && e.isExpired) signOut(true)
      else setProblem(e)
    },
    [signOut],
  )
  const refresh = useCallback(async () => {
    request.current?.abort()
    const pending = new AbortController()
    request.current = pending
    setProblem(undefined)
    setLoading(true)
    setChoice(undefined)
    setProfile(undefined)
    setSaved(false)
    try {
      const next = await readName(session, pending.signal)
      if (pending.signal.aborted) return
      if (!changed(next)) throw new ApiProblem('version_conflict', 412)
      setProfile(next)
      setUnconfirmed(false)
    } catch (e) {
      if (!pending.signal.aborted) fail(e)
    } finally {
      if (!pending.signal.aborted) setLoading(false)
    }
  }, [session, changed, fail])
  useEffect(() => {
    if (!suggestion) void refresh()
    return () => request.current?.abort()
  }, [suggestion, refresh])
  useEffect(() => {
    if (choice) pass.current?.focus()
  }, [choice])

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile?.remaining || busy) return
    const name = normalizedName(String(new FormData(event.currentTarget).get('name') ?? ''))
    if (!name || [profile.name, profile.protected?.name].includes(name)) {
      setProblem(new ApiProblem('invalid_input'))
      return
    }
    setInitial(name)
    setProblem(undefined)
    setSaved(false)
    setChoice({
      action: 'rename',
      name,
      ...(profile.protected ? { release: profile.protected.name } : {}),
    })
  }
  async function skip() {
    if (!profile?.suggest_name || busy) return
    setBusy(true)
    setProblem(undefined)
    try {
      await skipName(session, profile)
      dismiss()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || !choice || busy) return
    const password = String(new FormData(event.currentTarget).get('password') ?? '')
    if (pass.current) pass.current.value = ''
    if (!validPassword(password)) {
      setProblem(new ApiProblem('invalid_input'))
      return
    }
    setBusy(true)
    setProblem(undefined)
    try {
      const next = await changeName(session, profile, choice, password)
      if (!changed(next)) throw new ApiProblem('version_conflict', 412)
      setChoice(undefined)
      setInitial('')
      setProfile(next)
      setSaved(true)
    } catch (error) {
      // Never replay a release or a password after a transport failure.
      if (!(error instanceof ApiProblem) || ![400, 403, 429].includes(error.status)) {
        setChoice(undefined)
        setUnconfirmed(true)
      }
      fail(error)
    } finally {
      setBusy(false)
    }
  }
  const prior = profile?.protected
  const returning = choice?.action === 'restore'
  return (
    <Dialog
      title={t('用户名与登录地址', 'Username and address')}
      dismiss={dismiss}
      locked={busy}
      className="username-dialog"
    >
      <section className="name-body">
        {loading ? (
          <p role="status">
            <Busy />
            {t('正在核对账户…', 'Checking account…')}
          </p>
        ) : (
          profile && (
            <>
              <div className="name-status">
                <span>{t('当前登录地址', 'Current sign-in address')}</span>
                <strong>{address(profile.name)}</strong>
              </div>
              {saved && (
                <div role="status" className="name-success">
                  <ShieldCheck size={16} />
                  {t(
                    '已更新，所有设备下次登录请使用新地址。',
                    'Updated. Use your new address next time you sign in on any device.',
                  )}
                </div>
              )}
              {!unconfirmed && !choice && (
                <>
                  {suggestion && profile.suggest_name && (
                    <p className="hint">
                      {t(
                        '这是小程序分配的默认用户名。可保留它，或使用今年的改名机会。',
                        'This name was assigned by MiniApp. Keep it or use this year’s name change.',
                      )}
                    </p>
                  )}
                  <p className="name-quota">
                    {t('今年剩余 ', 'Changes remaining this year ')}
                    <b>{profile.remaining} / 1</b>
                    <span>
                      {t('北京时间 ', 'Resets at ')}
                      {fmt(profile.next_reset_at)}
                      {t(' 刷新', ' Beijing time')}
                    </span>
                  </p>
                  {prior && (
                    <div className="protected-address">
                      <b>{address(prior.name)}</b>
                      <p>
                        {t('保护至北京时间 ', 'Protected until ')}
                        {fmt(prior.expires_at)}
                        {t('', ' Beijing time')}
                      </p>
                      {prior.can_restore ? (
                        <button
                          className="link"
                          onClick={() => {
                            setProblem(undefined)
                            setSaved(false)
                            setChoice({ action: 'restore', name: prior.name })
                          }}
                          disabled={busy}
                        >
                          <RotateCcw size={14} />
                          {t('换回旧名', 'Restore previous name')}
                        </button>
                      ) : (
                        <p>
                          {t(
                            '已换回一次，保护期内不能再次换回。',
                            'Already restored once. A second swap is unavailable.',
                          )}
                        </p>
                      )}
                    </div>
                  )}
                  {profile.remaining === 1 && (
                    <form method="post" onSubmit={prepare} className="name-form">
                      <NameField
                        label={t('新用户名', 'New username')}
                        disabled={busy}
                        initial={initial}
                      />
                      <button className="primary" disabled={busy}>
                        {t('核对改名', 'Review change')}
                        <ArrowRight size={16} />
                      </button>
                    </form>
                  )}
                </>
              )}
              {choice && !unconfirmed && (
                <form className="name-form" onSubmit={confirm} method="post">
                  <div className="name-status">
                    <span>
                      {returning
                        ? t('换回后使用', 'Restore this address')
                        : t('改名后使用', 'New sign-in address')}
                    </span>
                    <strong>{address(choice.name)}</strong>
                  </div>
                  <p>
                    {t(
                      '按北京时间计算，确认后 ' +
                        profile.year +
                        ' 年内无法再次改名。当前名称将保护 30 天。旧地址释放后可能由其他人使用，请先迁移第三方服务和告警。',
                      'No further changes will be available in ' +
                        profile.year +
                        ' (Beijing time). Your current name is protected for 30 days. Move alerts and external accounts before the address is released.',
                    )}
                  </p>
                  {choice.action === 'rename' && choice.release && (
                    <label className="name-release">
                      <input type="checkbox" required disabled={busy} />
                      <span>
                        {t('我确认立即释放 ', 'I agree to immediately release ')}
                        <b>{address(choice.release)}</b>
                        {t('，无法再换回。', ' and lose the option to restore it.')}
                      </span>
                    </label>
                  )}
                  <label>
                    {t('当前密码', 'Current password')}
                    <input
                      ref={pass}
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                      disabled={busy}
                    />
                  </label>
                  <button className="primary" disabled={busy}>
                    {busy ? <Busy /> : null}
                    {returning
                      ? t('确认换回', 'Confirm restoration')
                      : t('确认改名', 'Confirm change')}
                  </button>
                </form>
              )}
            </>
          )
        )}
        {Boolean(problem) && <Problem>{explainName(problem, t)}</Problem>}
        {unconfirmed && (
          <p className="hint">
            {t(
              '请重新核对当前名称，操作不会自动重试。',
              'Check the current name again. DN7 will not retry this change.',
            )}
          </p>
        )}
      </section>
      <footer>
        {choice ? (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              setProblem(undefined)
              setChoice(undefined)
            }}
          >
            {t('取消', 'Cancel')}
          </button>
        ) : (
          <>
            {suggestion && profile?.suggest_name && !unconfirmed ? (
              <button className="secondary" onClick={() => void skip()} disabled={busy}>
                {t('跳过，保留默认名', 'Skip and keep this name')}
              </button>
            ) : (
              <button className="secondary" disabled={busy} onClick={dismiss}>
                {t('完成', 'Done')}
              </button>
            )}
            <button className="link" disabled={loading || busy} onClick={() => void refresh()}>
              {t('刷新资料', 'Refresh details')}
            </button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
