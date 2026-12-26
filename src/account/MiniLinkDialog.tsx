import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleCheck, Smartphone } from 'lucide-react'
import type { Session, SignOut } from '../api/models'
import { ApiProblem, type RefreshAddress } from '../api/client'
import { describe } from '../api/problems'
import { Busy, Dialog, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { useMiniLink } from './useMiniLink'
import './names.css'
import './mini-link.css'

function explain(error: unknown, t: Translate) {
  switch (error instanceof ApiProblem ? error.code : '') {
    case 'current_password_invalid':
      return t('当前密码不正确，请重试。', 'Your current password is incorrect.')
    case 'verification_invalid':
      return t(
        '验证未通过。请核对两组代码和有效期，超过次数后请重新发起。',
        'Verification failed. Check both codes and their expiry. Start again if the attempt limit was reached.',
      )
    case 'operation_conflict':
    case 'address_changed':
      return t(
        '账号或绑定状态已变化。请刷新后核对。',
        'Your account or connection changed. Refresh to check.',
      )
    case 'link_expired':
      return t('本次绑定已过期，请重新发起。', 'This request expired. Start a new one.')
    case 'link_unknown':
      return t(
        '无法确认绑定结果，请核对当前状态。未自动重试。',
        'Binding is unconfirmed. Check the current status. No request was repeated.',
      )
    case 'cancel_unknown':
      return t(
        '取消结果未知。请勿再使用刚才的代码，申请最迟两分钟后过期。',
        'Cancellation is unconfirmed. Discard the codes. The request expires within two minutes.',
      )
    case 'not_found':
      return t('此服务暂未开放小程序绑定。', 'MiniApp linking is unavailable on this server.')
    default:
      return describe(error, t)
  }
}

interface Props {
  session: Session
  refreshAddress: RefreshAddress
  signOut: SignOut
  dismiss: () => void
}
export function MiniLink({ session, signOut, dismiss, refreshAddress }: Props) {
  const { t } = useLocale()
  const { status, pending, seconds, busy, error, start, refresh, close, confirm } = useMiniLink(
    session,
    signOut,
    dismiss,
    refreshAddress,
  )
  const form = useRef<HTMLFormElement>(null)
  const [reviewed, setReviewed] = useState(false)
  const [hidden, setHidden] = useState(() => document.hidden)
  useEffect(() => {
    const hide = () => {
      form.current?.reset()
      setReviewed(false)
      setHidden(true)
    }
    const show = () => setHidden(document.hidden)
    const visibility = () => (document.hidden ? hide() : show())
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (hidden || busy) return
    const values = new FormData(e.currentTarget)
    if (!pending) start(String(values.get('password') ?? ''))
    else if (reviewed && seconds)
      confirm(String(values.get('approval') ?? ''), String(values.get('factor') ?? ''))
    e.currentTarget.reset()
    setReviewed(false)
  }
  return (
    <Dialog
      title={t('小程序绑定', 'MiniApp connection')}
      dismiss={close}
      locked={busy}
      className="username-dialog mini-link-dialog"
    >
      <section className="name-body">
        <div className="name-status">
          <span>{t('当前账号', 'Current account')}</span>
          <strong>{session.user.email}</strong>
        </div>
        {status?.linked ? (
          <>
            <div className="name-success" role="status">
              <CircleCheck size={17} aria-hidden="true" />
              {t('已绑定小程序', 'MiniApp linked')}
            </div>
            <p>
              {t(
                '可在小程序登录此账号。两端共用账号和资产，登录状态彼此独立。',
                'Use the MiniApp to sign in to this account. Both clients share the same assets and keep independent sessions.',
              )}
            </p>
          </>
        ) : status && !hidden ? (
          <form
            className="name-form"
            key={pending?.challenge_id ?? 'password'}
            ref={form}
            onSubmit={submit}
            autoComplete="off"
          >
            {!pending ? (
              <>
                <p>
                  {t(
                    '在自己的小程序中选择“绑定已有账号”。完成绑定后，小程序可登录此账号并访问资产。请勿使用他人发来的代码。',
                    'On your own device, choose “Link existing account” in the MiniApp. Once linked it can sign in and access your assets. Never use a code someone sends you.',
                  )}
                </p>
                <p>
                  {status.method === 'email'
                    ? t(
                        '将向已验证的辅助邮箱发送一组验证码。',
                        'We will send a verification code to your verified auxiliary email.',
                      )
                    : t(
                        '完成时需要验证器的动态码。',
                        'You will need a code from your authenticator.',
                      )}
                </p>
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
                <button className="primary" disabled={busy}>
                  {busy ? <Busy /> : <Smartphone size={16} aria-hidden="true" />}
                  {t('生成绑定码', 'Generate link code')}
                </button>
              </>
            ) : seconds > 0 ? (
              <>
                <div className="protected-address mini-code">
                  <span>{t('在自己的小程序输入', 'Enter this in your MiniApp')}</span>
                  <strong className="mini-entry">{pending.link_code}</strong>
                  <span role="timer">
                    {t('剩余 ', 'Expires in ')}
                    {seconds}
                    {t(' 秒', ' seconds')}
                  </span>
                </div>
                <p>
                  {t(
                    '核对小程序显示的完整账号。确认后，回到这里输入两组代码。',
                    'Check the full account address in the MiniApp. After approval, enter both codes below.',
                  )}
                </p>
                <label>
                  {t('小程序确认码', 'MiniApp approval code')}
                  <input
                    name="approval"
                    required
                    minLength={8}
                    maxLength={8}
                    pattern="[A-Za-z2-7]{8}"
                    autoCapitalize="characters"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={busy}
                  />
                </label>
                <label>
                  {pending.method === 'email'
                    ? t('辅助邮箱验证码', 'Auxiliary email code')
                    : t('验证器动态码', 'Authenticator code')}
                  <input
                    name="factor"
                    type="text"
                    inputMode="numeric"
                    minLength={6}
                    maxLength={6}
                    required
                    pattern="[0-9]{6}"
                    autoComplete="one-time-code"
                    disabled={busy}
                  />
                </label>
                <label className="mini-ack">
                  <input
                    type="checkbox"
                    required
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                    disabled={busy}
                  />
                  {t(
                    '确认是我的账号。绑定后退出全部设备，相关连接与任务也会停止。',
                    'This is my account. Linking signs out all devices and stops associated connections and tasks.',
                  )}
                </label>
                <button className="primary" disabled={!reviewed || busy}>
                  {busy && <Busy />}
                  {t('确认绑定并退出', 'Link and sign out')}
                </button>
              </>
            ) : (
              <Busy />
            )}
          </form>
        ) : busy ? (
          <Busy />
        ) : null}
        {Boolean(error) && <Problem>{explain(error, t)}</Problem>}
      </section>
      <footer>
        {pending ? (
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            {t('取消绑定', 'Cancel request')}
          </button>
        ) : (
          <>
            <button className="link" disabled={busy} onClick={() => void refresh()}>
              {t('刷新状态', 'Refresh status')}
            </button>
            <button className="secondary" disabled={busy} onClick={close}>
              {t('完成', 'Done')}
            </button>
          </>
        )}
      </footer>
    </Dialog>
  )
}
