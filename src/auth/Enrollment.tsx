import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowLeft } from 'lucide-react'
import { Busy, Problem } from '../ui/common'
import { ApiProblem, unconfirmedWrite } from '../api/client'
import { useLocale, type Translate } from '../ui/locale'
import {
  address,
  checkCode,
  createAccount,
  explainName,
  normalizedName,
  startSignup,
  validAuxiliary,
  validPassword,
  type Challenge,
} from '../account/names'
import { NameField } from '../account/NameField'

type Step =
  | { page: 1 }
  | { page: 2 }
  | { page: 3; challenge: Challenge }
  | { page: 4; challenge: Challenge; grant: string }
export type SignupResult = { email: string; confirmed: boolean }
type Props = { onResult: (result: SignupResult) => void; cancel: () => void }
type Message = (t: Translate) => string
export function Enrollment({ onResult, cancel }: Props) {
  const { t } = useLocale()
  const [step, setStep] = useState<Step>({ page: 1 })
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [aux, setAux] = useState('')
  const [problem, setProblem] = useState<Message>()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    form.current?.querySelector('input')?.focus()
  }, [step])
  function back() {
    setProblem(undefined)
    if (step.page === 1) cancel()
    else setStep(step.page === 2 ? { page: 1 } : { page: 2 })
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const field = (id: string) => String(data.get(id) ?? '')
    setProblem(undefined)
    setBusy(true)
    try {
      switch (step.page) {
        case 1: {
          const chosen = normalizedName(field('name'))
          if (!chosen) {
            setProblem(
              () => (tr: Translate) =>
                tr(
                  '请检查名称格式，避开系统保留名。',
                  'Check the name format and avoid reserved names.',
                ),
            )
            return
          }
          setName(chosen)
          setStep({ page: 2 })
          return
        }
        case 2: {
          const email = field('auxiliary_email').trim()
          if (!validAuxiliary(email)) {
            setProblem(
              () => (tr: Translate) =>
                tr('请使用 dn7.cn 以外的有效邮箱。', 'Use a valid address outside dn7.cn.'),
            )
            return
          }
          setAux(email)
          const challenge = await startSignup(name, email)
          setStep({ page: 3, challenge })
          return
        }
        case 3: {
          const code = field('code').trim()
          event.currentTarget.reset()
          const grant = await checkCode(step.challenge, code)
          setStep({ page: 4, challenge: step.challenge, grant })
          return
        }
        case 4: {
          const secret = field('password')
          event.currentTarget.reset()
          if (!validPassword(secret)) {
            setProblem(
              () => (tr: Translate) =>
                tr('请使用 12–128 字节的密码。', 'Use a 12–128 byte password.'),
            )
            return
          }
          if (secret !== field('confirm')) {
            setProblem(
              () => (tr: Translate) => tr('两次输入的密码不同。', 'The passwords do not match.'),
            )
            return
          }
          try {
            const email = await createAccount(step.challenge, step.grant, secret)
            onResult({ email, confirmed: true })
          } catch (error) {
            // Completion consumes the grant in the same transaction as the
            // account insert. A second submit cannot establish the outcome.
            if (unconfirmedWrite(error)) {
              onResult({ email: step.challenge.email, confirmed: false })
              return
            }
            if (
              error instanceof ApiProblem &&
              error.status === 400 &&
              error.code === 'verification_invalid'
            )
              setStep({ page: 2 })
            throw error
          }
        }
      }
    } catch (error) {
      setProblem(() => (tr: Translate) => explainName(error, tr))
    } finally {
      setBusy(false)
    }
  }
  const labels = [
    t('选择用户名', 'Choose a username'),
    t('绑定辅助邮箱', 'Link an external email'),
    t('验证辅助邮箱', 'Verify your email'),
    t('设置登录密码', 'Set your password'),
  ]
  const actions = [
    t('下一步', 'Continue'),
    t('发送验证码', 'Send code'),
    t('验证', 'Verify'),
    t('创建账户', 'Create account'),
  ]
  return (
    <>
      <h1 id="auth-title">{labels[step.page - 1]}</h1>
      <div
        className="signup-progress"
        role="progressbar"
        aria-label={t('注册进度', 'Sign-up progress')}
        aria-valuemin={1}
        aria-valuemax={4}
        aria-valuenow={step.page}
      >
        {labels.map((_, i) => (
          <span key={i} className={i < step.page ? 'filled' : ''} />
        ))}
      </div>
      <form key={step.page} method="post" ref={form} onSubmit={submit}>
        {step.page !== 1 && <div className="signup-address">{address(name)}</div>}
        {step.page === 1 && (
          <NameField label={t('用户名', 'Username')} disabled={busy} initial={name} />
        )}
        {step.page === 2 && (
          <>
            <label>
              {t('辅助邮箱', 'External email')}
              <input
                type="email"
                name="auxiliary_email"
                autoComplete="email"
                required
                disabled={busy}
                maxLength={254}
                autoCapitalize="none"
                spellCheck={false}
                defaultValue={aux}
              />
            </label>
            <p className="hint">
              {t(
                '用于接收验证码和找回账户。请使用 DN7 以外的邮箱。',
                'Use a non-DN7 email to receive codes and recover your account.',
              )}
            </p>
          </>
        )}
        {step.page === 3 && (
          <>
            <label>
              {t('六位验证码', 'Six-digit code')}
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                minLength={6}
                pattern="[0-9]{6}"
                required
                name="code"
                disabled={busy}
              />
            </label>
            <p className="hint">
              {t('验证码已发送至 ', 'A code was sent to ')}
              <bdi>{aux}</bdi>
              {t('，10 分钟内有效。', ' and expires in 10 minutes.')}
            </p>
          </>
        )}
        {step.page === 4 && (
          <>
            <label>
              {t('登录密码', 'Password')}
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                required
                disabled={busy}
              />
            </label>
            <label>
              {t('确认密码', 'Confirm password')}
              <input
                type="password"
                name="confirm"
                autoComplete="new-password"
                required
                disabled={busy}
              />
            </label>
            <p className="hint">
              {t(
                '12–128 字节。注册后使用完整 DN7 地址登录。',
                'Use 12–128 bytes. Sign in with your full DN7 address after registration.',
              )}
            </p>
          </>
        )}
        {problem && <Problem>{problem(t)}</Problem>}
        <button className="primary auth-submit" disabled={busy}>
          {actions[step.page - 1]}
          {busy ? <Busy /> : <ArrowRight size={17} />}
        </button>
        {step.page !== 1 && (
          <button type="button" className="link" onClick={back} disabled={busy}>
            <ArrowLeft size={14} />
            {step.page === 2
              ? t('重新选名', 'Choose a different name')
              : t('重新验证辅助邮箱', 'Restart email verification')}
          </button>
        )}
      </form>
      <div className="auth-switch">
        <button className="link" type="button" onClick={cancel} disabled={busy}>
          {t('返回登录', 'Back to sign in')}
        </button>
      </div>
    </>
  )
}
