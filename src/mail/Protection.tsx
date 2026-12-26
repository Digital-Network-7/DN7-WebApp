import { useEffect, useState, type FormEvent } from 'react'
import { ShieldCheck, KeyRound, Fingerprint } from 'lucide-react'
import { Busy } from '../ui/common'
import { useLocale } from '../ui/locale'
import type { Protection as Status, Setup, Recovery } from './schema'
import { elapsed, stamp } from '../api/clock'
import { type Run } from './task'

export function Proof({ password = true, code = true }: { password?: boolean; code?: boolean }) {
  const { t } = useLocale()
  return (
    <>
      {password && (
        <label>
          {t('当前密码', 'Current password')}
          <input
            name="password"
            autoComplete="current-password"
            required
            type="password"
            maxLength={128}
          />
        </label>
      )}
      {code && (
        <label>
          {t('验证器动态码', 'Authenticator code')}
          <input
            name="code"
            type="text"
            inputMode="numeric"
            required
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]{6}"
            placeholder="000000"
          />
        </label>
      )}
    </>
  )
}

export function credentials(e: FormEvent<HTMLFormElement>) {
  e.preventDefault()
  const form = new FormData(e.currentTarget)
  e.currentTarget.reset()
  return {
    current_password: String(form.get('password') ?? ''),
    code: String(form.get('code') ?? ''),
    confirmation: String(form.get('confirmation') ?? '')
      .trim()
      .toUpperCase(),
  }
}

type Step =
  | { type: 'start' | 'unlock' | 'replace' }
  | { type: 'bind'; value: Setup; started: ReturnType<typeof stamp> }
  | { type: 'save'; value: Recovery; started: ReturnType<typeof stamp> }
interface Props {
  status: Status
  replace: boolean
  run: Run
  busy: boolean
  refresh: () => void
}
export function Protection({ status, replace, run, busy, refresh }: Props) {
  const { t } = useLocale()
  const [step, setStep] = useState<Step>(() => ({
    type: !status.authenticator
      ? 'start'
      : replace || !status.recovery_confirmed
        ? 'replace'
        : 'unlock',
  }))
  // Switching to an authenticator on the same phone temporarily hides the
  // document. Remove sensitive DOM nodes but retain only this short-lived
  // challenge in memory. Recheck the session before rendering it again.
  const [concealed, setConcealed] = useState(() => document.hidden)
  useEffect(() => {
    const hide = () => {
      if (document.hidden) setConcealed(true)
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  useEffect(() => {
    if (!('value' in step)) return
    const timeout = 599000 - elapsed(step.started)
    const timer = setTimeout(refresh, Math.max(timeout, 0))
    return () => clearTimeout(timer)
  }, [refresh, step])
  if (concealed)
    return (
      <div className="mail-blank">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => {
            run(
              (api) => api.status(),
              (now) => {
                if (document.hidden) return
                if (
                  'value' in step &&
                  (elapsed(step.started) >= 599000 ||
                    now.observed_at >= step.value.expires_at ||
                    (step.type === 'bind'
                      ? now.authenticator
                      : !now.authenticator || now.recovery_confirmed))
                )
                  refresh()
                else setConcealed(false)
              },
            )
          }}
        >
          {t('继续验证', 'Resume verification')}
        </button>
      </div>
    )
  function submit(e: FormEvent<HTMLFormElement>) {
    const started = stamp()
    const { current_password, code, confirmation } = credentials(e)
    switch (step.type) {
      case 'start':
        return run(
          (api) => api.begin(current_password),
          (value) => setStep({ type: 'bind', value, started }),
        )
      case 'bind':
        return run(
          (api) => api.bind(step.value.challenge_id, code),
          (value) => setStep({ type: 'save', value, started }),
        )
      case 'save':
        return run((api) => api.confirm(step.value.batch_id, confirmation), refresh)
      case 'unlock':
        return run((api) => api.unlock(code), refresh)
      case 'replace':
        return run(
          (api) => api.replace({ current_password, code }),
          (value) => setStep({ type: 'save', value, started }),
        )
    }
  }
  function introduction() {
    switch (step.type) {
      case 'start':
        return (
          <>
            <ShieldCheck size={27} />
            <h3>{t('保护你的收件箱', 'Protect your inbox')}</h3>
            <p>
              {t(
                '辅助邮箱已验证。绑定独立验证器、保存并确认恢复码后，系统会开通私人收件箱。当前仅限本地联调，尚不能接收公网邮件。',
                'Your external email is verified. Add an authenticator and confirm saved recovery codes to activate your inbox. This local integration does not accept public email.',
              )}
            </p>
            <Proof code={false} />
          </>
        )
      case 'bind':
        return (
          <>
            <Fingerprint size={27} />
            <h3>{t('添加到验证器', 'Add to your authenticator')}</h3>
            <p>
              {t(
                '手动录入以下密钥，选择基于时间的六位动态码，每 30 秒更新。不要分享此密钥。',
                'Enter this private key in your authenticator. Choose six time-based digits, SHA-1, every 30 seconds. Keep it private.',
              )}
            </p>
            <code className="mail-secret">{step.value.secret}</code>
            <Proof password={false} />
          </>
        )
      case 'save':
        return (
          <>
            <KeyRound size={27} />
            <h3>{t('离线保存 10 枚恢复码', 'Store 10 recovery codes offline')}</h3>
            <p>
              {t(
                '仅显示一次。每枚只能用一次。关闭后无法取回本组，请先保存，再在十分钟内输入下方的独立确认串。最多可输错五次。',
                'Shown once. Save each single-use code before closing. Enter the separate confirmation string within ten minutes. Five incorrect attempts are allowed.',
              )}
            </p>
            <ol className="mail-codes">
              {step.value.codes.map((code, i) => (
                <li key={i}>
                  <code>{code}</code>
                </li>
              ))}
            </ol>
            <div className="mail-confirm">
              {t('确认串', 'Confirmation string')} <code>{step.value.confirmation}</code>
            </div>
            <label>
              {t('输入确认串', 'Enter confirmation string')}
              <input
                required
                name="confirmation"
                autoComplete="off"
                spellCheck={false}
                maxLength={16}
                pattern="[a-zA-Z2-7]{16}"
              />
            </label>
          </>
        )
      case 'replace':
        return (
          <>
            <KeyRound size={27} />
            <h3>{t('重新生成恢复码', 'Replace recovery codes')}</h3>
            <p>
              {t(
                '旧组会立即作废，所有收件箱会话都会锁定。确认新组前无法继续读信。请输入当前密码及尚未使用的动态码。',
                'Replacing your codes immediately cancels the old set and locks all inbox sessions. Confirm the new set to resume reading. Use your current password and a fresh authenticator code.',
              )}
            </p>
            <Proof />
          </>
        )
      case 'unlock':
        return (
          <>
            <Fingerprint size={27} />
            <h3>{t('解锁收件箱', 'Unlock inbox')}</h3>
            <p>
              {t(
                '解锁仅对当前登录生效，最长十分钟。每个动态码只能使用一次。',
                'Unlock only this login for up to ten minutes. Each authenticator code can be used once.',
              )}
            </p>
            <Proof password={false} />
          </>
        )
    }
  }
  const action = {
    start: t('开始绑定', 'Start setup'),
    bind: t('验证并绑定', 'Verify and bind'),
    save: t('已保存，确认开通', 'Confirm saved codes'),
    replace: t('作废并重新生成', 'Replace my codes'),
    unlock: t('解锁', 'Unlock'),
  }
  return (
    <form key={step.type} className="mail-proof" onSubmit={submit}>
      <fieldset disabled={busy}>
        {introduction()}
        <button className={step.type === 'replace' ? 'danger' : 'primary'}>
          {busy && <Busy />}
          {action[step.type]}
        </button>
        {step.type === 'unlock' && (
          <button type="button" className="link" onClick={() => setStep({ type: 'replace' })}>
            {t('重新生成恢复码', 'Replace recovery codes')}
          </button>
        )}
        {step.type !== 'start' && step.type !== 'unlock' && (
          <button type="button" className="link" onClick={refresh}>
            {step.type === 'save' ? t('放弃本组并返回', 'Discard this view') : t('返回', 'Back')}
          </button>
        )}
      </fieldset>
    </form>
  )
}
