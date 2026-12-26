import { useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, ScanFace, Server, SquareTerminal } from 'lucide-react'
import type { SignOutNotice, Session } from '../api/models'
import { authenticate, registrationEnabled, unconfirmedWrite } from '../api/client'
import { describe } from '../api/problems'
import { mode } from '../account/names'
import { Enrollment, type SignupResult } from './Enrollment'
import { Logo, Problem, Busy } from '../ui/common'
import { LanguageButton, useLocale } from '../ui/locale'

function BrandArt() {
  return (
    <div className="brand-art" aria-hidden="true">
      <div className="orbital">
        <div className="ring" />
        <div className="ring" />
        <div className="ring" />
        <div className="ring" />
        <svg className="paths" viewBox="0 0 480 480" fill="none">
          <path d="M92 280h55a12 12 0 0 0 12-12v-16a12 12 0 0 1 12-12h69M240 240h64a12 12 0 0 0 12-12v-57a12 12 0 0 1 12-12h50M240 240v94a12 12 0 0 0 12 12h53" />
        </svg>
        <span className="orb mark-orb">
          <Logo size={88} />
        </span>
        <span className="orb terminal-orb">
          <SquareTerminal />
        </span>
        <span className="orb host-orb">
          <Server />
        </span>
        <span className="orb user-orb">
          <ScanFace />
        </span>
      </div>
    </div>
  )
}

export function Auth({
  onSession,
  expired,
  signOutNotice,
}: {
  onSession: (session: Session) => void
  expired: boolean
  signOutNotice?: SignOutNotice
}) {
  const { t } = useLocale()
  const [register, setRegister] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [signup, setSignup] = useState<SignupResult>()
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [invalidSize, setInvalidSize] = useState(false)
  const [showExpiry, setShowExpiry] = useState(expired)
  const [notice, setNotice] = useState(signOutNotice)
  const action = register ? t('创建账户', 'Create account') : t('登录', 'Sign in')
  async function reset() {
    if (busy) return
    setSignup(undefined)
    setShowExpiry(false)
    setNotice(undefined)
    setVisible(false)
    setInvalidSize(false)
    setError(null)
    if (register) {
      setRegister(false)
      return
    }
    setBusy(true)
    try {
      const available = await mode()
      if (available === 'verified') setEnrolling(true)
      else setRegister(true)
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email')).trim()
    const password = String(form.get('password'))
    const size = new TextEncoder().encode(password).length
    setInvalidSize(size < 12 || size > 128)
    setError(null)
    setShowExpiry(false)
    setNotice(undefined)
    if (size < 12 || size > 128) return
    setBusy(true)
    try {
      onSession(await authenticate(register ? 'register' : 'login', email, password))
    } catch (e) {
      if (register && unconfirmedWrite(e)) {
        setSignup({ email, confirmed: false })
        setVisible(false)
        setRegister(false)
        return
      }
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <header className="auth-top">
        <div className="wordmark">
          <Logo />
          DN7
        </div>
        <LanguageButton />
      </header>
      <div className="auth-layout">
        <BrandArt />
        <section className="auth-form" aria-labelledby="auth-title">
          <div className="overline">
            DN7 <span>/</span> WEB APP
          </div>
          {enrolling ? (
            <Enrollment
              onResult={(result) => {
                setSignup(result)
                setEnrolling(false)
              }}
              cancel={() => setEnrolling(false)}
            />
          ) : (
            <>
              <h1 id="auth-title">
                {register
                  ? t('创建 DN7 账户', 'Create a DN7 account')
                  : t('登录 DN7', 'Sign in to DN7')}
              </h1>
              <form method="post" onSubmit={submit} key={signup?.email ?? String(register)}>
                {signup && !signup.confirmed && (
                  <Problem>
                    {t(
                      '注册结果尚未确认。请用下方邮箱和刚设置的密码登录核对。系统未自动重试注册。',
                      'Registration is unconfirmed. Sign in with the email below and the password you just set to check. Registration was not retried.',
                    )}
                  </Problem>
                )}
                {signup?.confirmed && (
                  <p className="hint" role="status">
                    {t(
                      '账户已创建。请使用刚刚设置的密码登录。',
                      'Account created. Sign in with the password you just set.',
                    )}
                  </p>
                )}
                {notice === 'auxiliary' && (
                  <p className="hint" role="status">
                    {t(
                      '辅助邮箱已换绑，所有设备均已退出。请重新登录。',
                      'Auxiliary email updated. All devices were signed out. Sign in again.',
                    )}
                  </p>
                )}
                {notice === 'auxiliary_unknown' && (
                  <Problem>
                    {t(
                      '无法确认换绑结果。请重新登录，核对安全通知。系统未自动重试。',
                      'Change unconfirmed. Sign in and check your security notices. No request was repeated.',
                    )}
                  </Problem>
                )}
                {notice === 'linked' && (
                  <p className="hint" role="status">
                    {t(
                      '小程序已绑定，所有设备均已退出。请重新登录。',
                      'MiniApp linked. All sessions ended. Sign in again.',
                    )}
                  </p>
                )}
                {notice === 'link_unknown' && (
                  <Problem>
                    {t(
                      '无法确认绑定结果。请重新登录核对绑定状态，系统未自动重试。',
                      'Binding is unconfirmed. Sign in to check your account. No request was repeated.',
                    )}
                  </Problem>
                )}
                {notice === 'changed' && (
                  <p className="hint" role="status">
                    {t(
                      '密码已更新，所有浏览器均已退出。请使用新密码重新登录。',
                      'Password updated. All browsers were signed out. Sign in with your new password.',
                    )}
                  </p>
                )}
                {notice === 'unknown' && (
                  <Problem>
                    {t(
                      '无法确认密码是否已更新。未自动重试，请重新登录核对。',
                      'The password update is unconfirmed. DN7 did not retry. Sign in again to check.',
                    )}
                  </Problem>
                )}
                {!notice && showExpiry && (
                  <Problem>
                    {t('登录状态已变更，请重新登录。', 'Your session changed. Sign in again.')}
                  </Problem>
                )}
                <label>
                  {t('邮箱', 'Email')}
                  <input
                    type="email"
                    name="email"
                    defaultValue={signup?.email}
                    placeholder={register ? 'name@example.com' : 'name@dn7.cn'}
                    required
                    maxLength={254}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={busy}
                  />
                </label>
                <label htmlFor="password">{t('密码', 'Password')}</label>
                <div className="password">
                  <input
                    key={String(register)}
                    id="password"
                    type={visible ? 'text' : 'password'}
                    name="password"
                    autoComplete={register ? 'new-password' : 'current-password'}
                    aria-describedby={register || invalidSize ? 'password-help' : undefined}
                    aria-invalid={invalidSize}
                    required
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={
                      visible ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')
                    }
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {(register || invalidSize) && (
                  <p
                    className={'hint' + (invalidSize ? ' invalid' : '')}
                    role={invalidSize ? 'alert' : undefined}
                    id="password-help"
                  >
                    {t(
                      '使用 12 至 128 字节的密码，中文字符通常占 3 字节。',
                      'Use 12–128 UTF-8 bytes. Each ASCII character is one byte.',
                    )}
                  </p>
                )}
                {Boolean(error) && <Problem>{describe(error, t)}</Problem>}
                <button className="primary auth-submit" disabled={busy}>
                  {action}
                  {busy ? <Busy /> : <ArrowRight size={17} />}
                </button>
              </form>
              {registrationEnabled() ? (
                <div className="auth-switch">
                  {register
                    ? t('已有账户？', 'Have an account?')
                    : t('还没有账户？', 'New to DN7?')}
                  <button type="button" className="link" disabled={busy} onClick={reset}>
                    {register ? t('直接登录', 'Sign in') : t('创建账户', 'Create account')}
                  </button>
                </div>
              ) : (
                <p className="auth-switch">
                  {t(
                    '暂未开放注册，请使用已有账户登录。',
                    'Registration is closed. Sign in with an existing account.',
                  )}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      <footer>
        <span>Digital Network Seven</span>
        {!registrationEnabled() && (
          <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
            沪ICP备2026021336号
          </a>
        )}
        <span>第七网络</span>
      </footer>
    </main>
  )
}
