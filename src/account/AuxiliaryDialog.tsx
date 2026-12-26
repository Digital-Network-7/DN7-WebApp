import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiProblem, type RefreshAddress } from '../api/client'
import { describe } from '../api/problems'
import type { Session, SignOut } from '../api/models'
import { Busy, Dialog, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { utc } from './membership'
import { useAuxiliary } from './useAuxiliary'
import './names.css'
import './mini-link.css'

function explain(error: unknown, t: Translate) {
  switch (error instanceof ApiProblem ? error.code : '') {
    case 'not_found':
      return t(
        '此服务暂未开放辅助邮箱换绑。',
        'This server does not offer auxiliary email changes.',
      )
    case 'proof_expired':
      return t('验证码已过期，请刷新后重新验证。', 'The code expired. Refresh and verify again.')
    case 'current_password_invalid':
      return t('当前密码不正确，请重试。', 'Your current password is incorrect.')
    case 'verification_invalid':
      return t(
        '验证未通过。请使用最新的代码，多次失败后须重新验证。',
        'Verification failed. Use fresh codes. Repeated failures require a new verification.',
      )
    case 'address_changed':
    case 'operation_conflict':
      return t(
        '账号或申请已变更，或邮箱不可用。请刷新后核对。',
        'The account or request changed, or the address is unavailable. Refresh to check.',
      )
    case 'auxiliary_unknown':
      return t(
        '无法确认操作结果。请核对当前状态和安全通知，系统未自动重试。',
        'Outcome unknown. Check the request status and security notices. No write was repeated.',
      )
    default:
      return describe(error, t)
  }
}
type Props = {
  session: Session
  signOut: SignOut
  dismiss: () => void
  refreshAddress: RefreshAddress
}
export default function Auxiliary({ session, signOut, dismiss, refreshAddress }: Props) {
  const { t } = useLocale()
  const { busy, status, proof, seconds, error, cancelled, refresh, cancel, start, submit } =
    useAuxiliary(session, signOut, refreshAddress)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [hidden, setHidden] = useState(() => document.hidden)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    function hide() {
      form.current?.reset()
      setHidden(true)
      setConfirmCancel(false)
    }
    function show() {
      setHidden(document.hidden)
    }
    function visibility() {
      if (document.hidden) hide()
      else show()
    }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  const pending = status?.pending
  const review = pending?.stage === 'review'
  const canBegin = pending ? review : status?.eligible
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (document.hidden || busy || hidden || !canBegin) return
    const data = new FormData(e.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '')
    e.currentTarget.reset()
    if (!proof)
      start({
        current_password: field('password'),
        authenticator_code: field('authenticator'),
        new_email: field('email'),
      })
    else if (seconds > 0 && field('consent') === 'on')
      submit(field('code'), review ? undefined : field('recovery'))
  }
  return (
    <Dialog
      title={t('更换辅助邮箱', 'Change auxiliary email')}
      dismiss={dismiss}
      locked={busy}
      className="username-dialog mini-link-dialog"
    >
      <section className="name-body">
        <div className="name-status">
          <span>{t('当前账号', 'Current account')}</span>
          <strong>{session.user.email}</strong>
        </div>
        {cancelled && (
          <p className="name-success" role="status">
            {t(
              '申请已取消，原辅助邮箱继续有效。',
              'Request cancelled. Your original auxiliary address is unchanged.',
            )}
          </p>
        )}
        {pending && (
          <div className="protected-address" role="status">
            <b>
              {pending.stage === 'notifying'
                ? t('等待原邮箱通知回执', 'Waiting for notification receipt')
                : review
                  ? t('请完成换绑复核', 'Ready for final review')
                  : t('申请处于等待期', 'Waiting period')}
            </b>
            {pending.stage === 'notifying' ? (
              <p>
                {t(
                  '收到投递回执后开始等待 72 小时。无需原邮箱回复。',
                  'The 72-hour wait starts when the delivery service acknowledges the notice. No reply is needed.',
                )}
              </p>
            ) : (
              <p>
                {t('复核开始于 ', 'Review opens ')}
                {utc(pending.review_at!)}
              </p>
            )}
            <p>
              {t('申请失效于 ', 'Request expires ')}
              {utc(pending.expires_at)}
            </p>
          </div>
        )}
        {busy && <Busy />}
        {status && !pending && !canBegin && (
          <p>
            {t(
              '请先在个人收件箱设置验证器，并确保有未使用的恢复码。',
              'Set up an authenticator in your personal inbox and make sure you have an unused recovery code.',
            )}
          </p>
        )}
        {pending && !review && (
          <p>
            {t(
              '届时请重新登录，在此处刷新状态并主动确认。过期不会自动换绑。若非本人申请，请立即取消。',
              'Return here and refresh to complete review. The address will never change automatically. Cancel immediately if you did not request this.',
            )}
          </p>
        )}
        {canBegin && !hidden && !confirmCancel && (
          <form
            key={proof?.challenge_id ?? 'start'}
            ref={form}
            className="name-form"
            onSubmit={send}
          >
            {!proof ? (
              <>
                <p>
                  {review
                    ? t(
                        '请再次输入申请时的新邮箱，使用新的动态码复核。',
                        'Enter the same new email and a fresh authenticator code for review.',
                      )
                    : t(
                        '原邮箱不可用时，可用当前密码、验证器和一枚恢复码申请换绑。通知原邮箱后等待 72 小时，再在 24 小时内复核。',
                        'Lost access to your old email? Use your current password, authenticator and one recovery code. After notifying the old address, wait 72 hours and finish review within 24 hours.',
                      )}
                </p>
                <label>
                  {t('新辅助邮箱', 'New auxiliary email')}
                  <input
                    type="email"
                    name="email"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={254}
                    required
                    disabled={busy}
                  />
                </label>
                <label>
                  {t('当前密码', 'Current password')}
                  <input
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                    disabled={busy}
                  />
                </label>
                <label>
                  {t('验证器动态码', 'Authenticator code')}
                  <input
                    name="authenticator"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    disabled={busy}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  {t('发送新邮箱验证码', 'Send code to new email')}
                </button>
              </>
            ) : (
              <>
                <p role="timer">
                  {t('验证码剩余 ', 'Code expires in ')}
                  {seconds}
                  {t(' 秒', ' seconds')}
                </p>
                <label>
                  {t('新邮箱验证码', 'Code from new email')}
                  <input
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    disabled={busy}
                  />
                </label>
                {!review && (
                  <label>
                    {t('一次性恢复码', 'Single-use recovery code')}
                    <input
                      type="password"
                      name="recovery"
                      pattern="[A-Z2-7]{26}"
                      maxLength={26}
                      autoComplete="off"
                      spellCheck={false}
                      required
                      disabled={busy}
                    />
                  </label>
                )}
                <label className="mini-ack">
                  <input type="checkbox" name="consent" disabled={busy} required />
                  {review
                    ? t(
                        '确认换绑并退出所有设备，相关连接与任务将停止。',
                        'Change my auxiliary email, sign out of all devices and stop linked connections and tasks.',
                      )
                    : t(
                        '同意通知原邮箱。提交将消耗一枚恢复码，取消或过期也不返还。',
                        'Notify the original address and use one recovery code. Cancellation or expiry will not return this code.',
                      )}
                </label>
                <button className="primary" disabled={busy || seconds <= 0}>
                  {review
                    ? t('确认换绑并退出', 'Confirm and sign out')
                    : t('提交换绑申请', 'Submit request')}
                </button>
              </>
            )}
          </form>
        )}
        {pending &&
          !hidden &&
          (confirmCancel ? (
            <div className="protected-address">
              <p>
                {t(
                  '将保留原邮箱，已使用的恢复码不返还。',
                  'Your old address stays active. The recovery code remains spent.',
                )}
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setConfirmCancel(false)
                  cancel()
                }}
              >
                {t('确认取消申请', 'Confirm cancellation')}
              </button>
              <button className="link" disabled={busy} onClick={() => setConfirmCancel(false)}>
                {t('保留申请', 'Keep request')}
              </button>
            </div>
          ) : (
            <button className="link" disabled={busy} onClick={() => setConfirmCancel(true)}>
              {t('取消换绑申请', 'Cancel change request')}
            </button>
          ))}
        {Boolean(error) && <Problem>{explain(error, t)}</Problem>}
      </section>
      <footer>
        <button
          className="link"
          type="button"
          disabled={busy}
          onClick={() => {
            setConfirmCancel(false)
            void refresh()
          }}
        >
          {proof ? t('重新验证', 'Restart verification') : t('刷新状态', 'Refresh status')}
        </button>
        <button className="secondary" type="button" disabled={busy} onClick={dismiss}>
          {t('完成', 'Done')}
        </button>
      </footer>
    </Dialog>
  )
}
