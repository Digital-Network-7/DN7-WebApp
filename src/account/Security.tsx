import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowLeft,
  CircleCheck,
  KeyRound,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from 'lucide-react'
import type { Session, SignOut } from '../api/models'
import { Busy, Dialog, IconButton, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { invalid, labels, loginTime, type Command, type Login } from './logins'
import { useLogins, type Choice, type Failure } from './useLogins'
import './security.css'

type Controller = ReturnType<typeof useLogins>
type ProblemCode = Failure | NonNullable<ReturnType<typeof invalid>>
function explain(code: ProblemCode, t: Translate) {
  switch (code) {
    case 'outdated':
      return t(
        '登录记录已变化或已过期。请刷新后重新核对。',
        'The login list changed or expired. Refresh it before deciding again.',
      )
    case 'load':
      return t(
        '无法核实登录记录，请刷新。',
        'Could not verify login records. Refresh to check again.',
      )
    case 'unavailable':
      return t('此服务暂未提供登录管理。', 'Login management is unavailable on this server.')
    case 'rate_limited':
      return t('操作过于频繁，请稍后再试。', 'Too many requests. Try again later.')
    case 'current_password_invalid':
      return t('当前密码不正确，请重新输入。', 'The current password is incorrect. Enter it again.')
    case 'invalid_input':
      return t('提交内容无效，请核对后再试。', 'Check your entries and try again.')
    case 'current_length':
      return t(
        '当前密码应为 12–128 个 UTF-8 字节。',
        'The current password must be 12–128 UTF-8 bytes.',
      )
    case 'new_length':
      return t('新密码应为 12–128 个 UTF-8 字节。', 'The new password must be 12–128 UTF-8 bytes.')
    case 'same_password':
      return t('新密码须与当前密码不同。', 'Choose a password different from the current one.')
    case 'password_mismatch':
      return t('两次输入的新密码不一致。', 'The two new passwords do not match.')
    case 'preflight_failed':
      return t(
        '无法核实当前登录，操作未提交。请检查网络后重试。',
        'Could not verify this login. No change was sent. Check the connection before trying again.',
      )
    case 'unconfirmed_password':
      return t(
        '密码更新结果未确认，未自动重试。请刷新登录记录。若需要重新登录，请核实密码后再继续。',
        'The password change is unconfirmed. DN7 did not retry. Refresh logins and check your password if sign-in is required.',
      )
    case 'unconfirmed_revoke':
      return t(
        '撤销结果未确认，未自动重试。请刷新登录记录，核对后再决定。',
        'Sign-out is unconfirmed. DN7 did not retry. Refresh the login list before deciding again.',
      )
  }
}

const browsers = { edge: 'Edge', firefox: 'Firefox', chrome: 'Chrome', safari: 'Safari' }
const platforms = {
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
}
function LoginRow({
  item,
  short,
  current = false,
  children,
}: {
  item: Login
  short: string
  current?: boolean
  children?: ReactNode
}) {
  const { t } = useLocale()
  const Icon = item.platform === 'ios' || item.platform === 'android' ? Smartphone : Monitor
  const browser =
    item.browser === 'other' ? t('其他浏览器', 'Other browser') : browsers[item.browser]
  const platform =
    item.platform === 'other' ? t('其他系统', 'Other platform') : platforms[item.platform]
  return (
    <div className={'login-row' + (current ? ' login-current' : '')}>
      <span className="login-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <div className="login-client">
        <div className="login-name">
          <strong>
            {browser} · {platform}
          </strong>
          <code>#{short}</code>
        </div>
        <dl>
          <div>
            <dt>{t('登录', 'Issued')}</dt>
            <dd>{loginTime(item.issued_at)}</dd>
          </div>
          <div>
            <dt>{t('到期', 'Expires')}</dt>
            <dd>{loginTime(item.expires_at)}</dd>
          </div>
        </dl>
      </div>
      {current && (
        <span className="login-here">
          <CircleCheck size={14} />
          {t('当前登录', 'This login')}
        </span>
      )}
      {children}
    </div>
  )
}

function actionName(action: Choice['action'], t: Translate) {
  return action === 'password'
    ? t('修改密码', 'Change password')
    : action === 'others'
      ? t('退出其他登录', 'Sign out other logins')
      : t('撤销登录', 'Revoke login')
}
function confirmation(action: Choice['action'], t: Translate) {
  return action === 'password'
    ? t('更新密码并退出', 'Update password and sign out')
    : action === 'others'
      ? t('确认退出其他登录', 'Confirm other sign-outs')
      : t('确认撤销', 'Confirm revocation')
}

function impact(action: Choice['action'], t: Translate) {
  switch (action) {
    case 'one':
      return t(
        '此登录的终端和文件授权将失效。当前登录和其他登录不受影响。',
        'This login will lose terminal and file access. Your current login and other logins stay active.',
      )
    case 'others':
      return t(
        '保留当前登录，退出其他所有登录，包括尚未加载的记录。它们的终端和文件授权将一起失效。',
        'Keep this login and sign out every other login, including those on later pages. Their terminal and file grants will end.',
      )
    case 'password':
      return t(
        '所有浏览器（包括本机）将退出登录，终端和文件授权会失效。请先保存暂存下载，再用新密码重新登录。',
        'All browsers, including this one, will sign out and lose terminal and file access. Save staged downloads first. Sign in again with the new password.',
      )
  }
}

function formCommand(choice: Choice, form: HTMLFormElement): Command {
  if (choice.action === 'one') return { action: 'one', id: choice.item.id }
  const fields = new FormData(form)
  const current = String(fields.get('current_password') ?? '')
  if (choice.action === 'others') return { action: 'others', current }
  return {
    action: 'password',
    current,
    next: String(fields.get('new_password') ?? ''),
    repeat: String(fields.get('repeat_password') ?? ''),
  }
}

function Decision({
  choice,
  control,
  email,
  cancel,
}: {
  choice: Choice
  control: Controller
  email: string
  cancel: () => void
}) {
  const { t } = useLocale()
  const [local, setLocal] = useState<ProblemCode>()
  const error = local ?? control.error
  const pending = control.busy === 'write'
  const panel = useRef<HTMLDivElement>(null)
  const problem = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panel.current?.focus()
  }, [])
  useLayoutEffect(() => {
    if (error && !pending) problem.current?.scrollIntoView({ block: 'nearest' })
  }, [error, pending])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || document.hidden) return
    const form = event.currentTarget
    const command = formCommand(choice, form)
    const issue = invalid(command)
    setLocal(issue)
    if (issue) {
      const field =
        issue === 'password_mismatch'
          ? 'repeat_password'
          : issue === 'current_length'
            ? 'current_password'
            : 'new_password'
      form.querySelector<HTMLInputElement>('[name="' + field + '"]')?.focus()
      return
    }
    // Credentials are not React state. Clear the fields before any network
    // operation, including the session check. Only the API receives the values.
    form.reset()
    void control.submit(command)
  }
  return (
    <form className="login-form" onSubmit={submit} method="post">
      <div
        className="account-content security-content"
        tabIndex={0}
        ref={panel}
        role="region"
        aria-label={actionName(choice.action, t)}
      >
        <strong className="security-owner">{email}</strong>
        {choice.action === 'one' && <LoginRow item={choice.item} short={choice.label} />}
        <div className="login-impact">
          <ShieldAlert size={18} />
          <div>
            <p>{impact(choice.action, t)}</p>
            <p>
              {t(
                '上传可能已提交。若结果不确定，请先核对远端文件。已配对的 Agent 保留。',
                'Uploads may already have committed. Check the remote file before retrying. Paired Agents remain linked.',
              )}
            </p>
          </div>
        </div>
        {choice.action !== 'one' && (
          <>
            <input type="hidden" name="username" autoComplete="username" value={email} />
            <label>
              {t('当前密码', 'Current password')}
              <input
                type="password"
                name="current_password"
                autoComplete="current-password"
                required
                disabled={pending}
                aria-invalid={error === 'current_length' || error === 'current_password_invalid'}
                spellCheck={false}
              />
            </label>
          </>
        )}
        {choice.action === 'password' && (
          <>
            <label>
              {t('新密码', 'New password')}
              <input
                type="password"
                name="new_password"
                autoComplete="new-password"
                required
                disabled={pending}
                aria-invalid={error === 'new_length' || error === 'same_password'}
                aria-describedby="new-password-rules"
                spellCheck={false}
              />
            </label>
            <p className="hint" id="new-password-rules">
              {t(
                '12–128 个 UTF-8 字节，须与当前密码不同。保留所有空格。',
                'Use 12–128 UTF-8 bytes and a different password. Spaces are preserved.',
              )}
            </p>
            <label>
              {t('确认新密码', 'Confirm new password')}
              <input
                type="password"
                name="repeat_password"
                autoComplete="new-password"
                required
                disabled={pending}
                aria-invalid={error === 'password_mismatch'}
                spellCheck={false}
              />
            </label>
          </>
        )}
        {error && (
          <div ref={problem}>
            <Problem>{explain(error, t)}</Problem>
          </div>
        )}
      </div>
      <footer>
        <button type="button" className="secondary" disabled={pending} onClick={cancel}>
          {t('取消', 'Cancel')}
        </button>
        <button type="submit" className="danger" disabled={pending}>
          {pending && <Busy />}
          {confirmation(choice.action, t)}
        </button>
      </footer>
    </form>
  )
}

interface Props {
  session: Session
  signOut: SignOut
  dismiss: () => void
  back: () => void
}
export function Security({ session, signOut, dismiss, back }: Props) {
  const { t } = useLocale()
  const control = useLogins(session, signOut)
  const { data, success, error, choice, load, busy, select } = control
  const ids = useMemo(() => (data ? labels(data) : new Map<string, string>()), [data])
  const restore = useRef<string | undefined>(undefined)
  const next = useRef<number | undefined>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (choice || busy) return
    if (restore.current) {
      document.getElementById(restore.current)?.focus()
      restore.current = undefined
    } else if (next.current !== undefined) {
      const row = panel.current?.querySelectorAll<HTMLElement>('li')[next.current]
      if (row) row.focus()
      else panel.current?.focus()
      next.current = undefined
    } else if (error || success) panel.current?.focus()
  }, [busy, choice, error, success])

  function cancel() {
    if (!choice) return
    restore.current =
      choice.action === 'one' ? 'security-' + choice.label : 'security-' + choice.action
    select()
  }

  return (
    <Dialog
      title={choice ? actionName(choice.action, t) : t('账户安全', 'Account security')}
      dismiss={dismiss}
      locked={busy === 'write'}
      className="account-dialog security-dialog"
      focusInput={false}
    >
      {choice ? (
        <Decision choice={choice} control={control} email={session.user.email} cancel={cancel} />
      ) : (
        <>
          <div className="security-summary">
            <div>
              <strong>{session.user.email}</strong>
              <p>
                {t(
                  '浏览器和系统信息为估计值，仅供辨识。时间均为 UTC。',
                  'Browser and platform details are estimates. All times use UTC.',
                )}
              </p>
            </div>
            <IconButton
              label={t('刷新登录记录', 'Refresh logins')}
              action={() => void load()}
              disabled={!!busy}
            >
              {busy === 'read' ? <Busy /> : <RefreshCw size={16} />}
            </IconButton>
          </div>
          <div
            className="account-content security-content"
            ref={panel}
            tabIndex={0}
            role="region"
            aria-label={t('登录记录', 'Logins')}
            aria-busy={!!busy}
          >
            {success && (
              <p className="login-success" role="status">
                {success === 'one'
                  ? t('已撤销所选登录。', 'Selected login revoked.')
                  : t(
                      '其他登录已退出，保留了当前登录。',
                      'Other logins were signed out. This login remains active.',
                    )}
              </p>
            )}
            {error && <Problem>{explain(error, t)}</Problem>}
            {busy === 'read' && (
              <p role="status" className="hint">
                {t('正在核实登录记录…', 'Checking logins…')}
              </p>
            )}
            {data && (
              <>
                <LoginRow item={data.current} short={ids.get(data.current.id)!} current />
                <div className="security-heading">
                  <h3>{t('其他登录', 'Other logins')}</h3>
                  {data.others.length > 0 && (
                    <button
                      className="link"
                      id="security-others"
                      disabled={!!busy}
                      onClick={() => select({ action: 'others' })}
                    >
                      <LogOut size={14} />
                      {actionName('others', t)}
                    </button>
                  )}
                </div>
                {data.others.length === 0 ? (
                  <p className="hint" role="status">
                    {t('暂无其他登录。', 'No other logins.')}
                  </p>
                ) : (
                  <ul className="login-list">
                    {data.others.map((item) => {
                      const label = ids.get(item.id)!
                      return (
                        <li key={item.id} tabIndex={-1}>
                          <LoginRow item={item} short={label}>
                            <button
                              id={'security-' + label}
                              className="secondary"
                              disabled={!!busy}
                              aria-label={actionName('one', t) + ' ' + label}
                              onClick={() => select({ action: 'one', item, label })}
                            >
                              {t('撤销', 'Revoke')}
                            </button>
                          </LoginRow>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {data.next_cursor && (
                  <button
                    className="secondary login-more"
                    disabled={!!busy}
                    onClick={() => {
                      next.current = data.others.length
                      void load(data)
                    }}
                  >
                    {busy === 'more' && <Busy />}
                    {t('加载更多登录', 'Load more logins')}
                  </button>
                )}
              </>
            )}
          </div>
          <footer>
            <button className="secondary" onClick={back}>
              <ArrowLeft size={15} />
              {t('返回账户', 'Back to account')}
            </button>
            {data && (
              <button
                className="primary"
                id="security-password"
                disabled={!!busy}
                onClick={() => select({ action: 'password' })}
              >
                <KeyRound size={15} />
                {actionName('password', t)}
              </button>
            )}
          </footer>
        </>
      )}
    </Dialog>
  )
}
