import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Clock, Monitor, Radio, Server } from 'lucide-react'
import { Dialog, Busy, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { ApiProblem } from '../api/client'
import { ProtocolFault } from '../api/wire'
import { describe } from '../api/problems'
import { Owner, AgentProblem } from './client'
import { sameDevice, type AgentDevice, type Inventory, type Preview } from './wire'
import type { AgentRetry, Confirmation } from './useAgents'

export type AgentAction = { kind: 'pair' } | { kind: 'replace' | 'revoke'; item: AgentDevice }

export function ChooseMethod({
  ssh,
  agent,
  dismiss,
}: {
  ssh: () => void
  agent: () => void
  dismiss: () => void
}) {
  const { t } = useLocale()
  return (
    <Dialog title={t('添加设备', 'Add device')} dismiss={dismiss}>
      <div className="methods">
        <button onClick={agent}>
          <Monitor size={20} />
          <span>
            <strong>{t('Agent 设备', 'Agent device')}</strong>
            <small>
              {t(
                '推荐 · 配对设备并查看 Agent 上报的运行指标。',
                'Recommended · Pair a device to view Agent metrics.',
              )}
            </small>
          </span>
          <ArrowRight size={16} />
        </button>
        <button onClick={ssh}>
          <Server size={20} />
          <span>
            <strong>{t('SSH 主机', 'SSH host')}</strong>
            <small>
              {t(
                '按需使用终端和 SFTP，不采集性能指标。',
                'On-demand terminal and SFTP without background monitoring.',
              )}
            </small>
          </span>
          <ArrowRight size={16} />
        </button>
      </div>
    </Dialog>
  )
}

function message(error: unknown, t: Translate) {
  if (error instanceof ProtocolFault)
    return t(
      '无法校验响应。请刷新设备列表后再操作。',
      'The reply could not be verified. Refresh the device list before continuing.',
    )
  if (error instanceof AgentProblem) {
    switch (error.code) {
      case 'agent_invalid':
        return t(
          '配对请求无效，请检查设备上的配对码。',
          'Invalid request. Check the code shown on the device.',
        )
      case 'agent_denied':
        return t(
          '请求未获授权。请核对设备和配对码。',
          'Request denied. Check the device and pairing code.',
        )
      case 'agent_conflict':
        return t(
          '配对已过期或绑定已变更，请刷新设备列表。',
          'Pairing expired or the binding changed. Refresh the list.',
        )
      case 'agent_busy':
        return t('请求过于频繁，请稍后重试。', 'Too many requests. Wait before trying again.')
    }
  }
  return describe(error, t)
}

function CurrentBinding({ item }: { item: AgentDevice }) {
  const { t } = useLocale()
  return (
    <section className="pair-warning">
      <strong>{t('以下绑定将被撤销', 'Binding to be revoked')}</strong>
      <bdi>{item.device_name}</bdi>
      <span>{t('设备 ID', 'Device ID')}</span>
      <code>{item.device_id}</code>
      <span>{t('安装 ID', 'Agent ID')}</span>
      <code>{item.agent_id}</code>
    </section>
  )
}

function Steps({ checking }: { checking: boolean }) {
  const { t } = useLocale()
  const step = checking ? 2 : 1
  return (
    <ol className="pair-steps">
      {[t('安装', 'Install'), t('配对', 'Pair'), t('确认绑定', 'Confirm')].map((label, i) => (
        <li
          key={i}
          className={i < step ? 'done' : ''}
          aria-current={step === i ? 'step' : undefined}
        >
          <b>{i < step ? <Check size={13} /> : i + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  )
}

interface Props {
  action: AgentAction
  inventory: Inventory
  stale: boolean
  csrf: string
  retryAt: AgentRetry
  postpone: (update: (current: AgentRetry) => AgentRetry) => void
  dismiss: () => void
  expired: () => void
  complete: (confirmed?: Confirmation) => void
}

export function AgentDialog({
  action,
  inventory,
  stale,
  csrf,
  retryAt: deadlines,
  postpone,
  dismiss,
  expired,
  complete,
}: Props) {
  const { t } = useLocale()
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [uncertain, setUncertain] = useState(false)
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(Date.now)
  const running = useRef(false)
  const alive = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  const revoking = action.kind === 'revoke'
  // Adding and replacing share Server's pairing-code lookup limit.
  const operation = revoking ? 'revoke' : 'pairing'
  const retryAt = deadlines[operation]
  const existing = action.kind === 'pair' ? undefined : action.item
  const unavailable =
    stale ||
    (!revoking && !inventory.enabled) ||
    (!!existing && !inventory.items.some((item) => sameDevice(item, existing)))
  const deadline = preview ? Date.parse(preview.expires_at) : 0
  const timeout = !!preview && deadline <= now
  const wait = Math.max(0, Math.ceil((retryAt - now) / 1000))
  const title = revoking
    ? t('撤销绑定', 'Revoke binding')
    : existing
      ? t('更换 Agent 安装', 'Replace Agent installation')
      : t('添加 Agent 设备', 'Add Agent device')
  const confirm = revoking
    ? t('确认撤销', 'Confirm revocation')
    : existing
      ? t('确认更换', 'Confirm replacement')
      : t('确认绑定', 'Confirm pairing')
  const ready =
    !pending &&
    !unavailable &&
    !uncertain &&
    !wait &&
    (revoking || (preview ? !timeout && checked : /^\d{8}$/.test(code)))

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (!preview && !wait) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [preview, wait])
  useEffect(() => {
    field.current?.focus()
  }, [preview])
  useEffect(() => {
    const clear = () => {
      setCode('')
      setPreview(null)
      setChecked(false)
    }
    window.addEventListener('pagehide', clear)
    return () => window.removeEventListener('pagehide', clear)
  }, [])

  function reset() {
    setCode('')
    setPreview(null)
    setChecked(false)
    setError(null)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || running.current || Date.now() < retryAt) return
    if (preview && Date.now() >= deadline) {
      setNow(Date.now())
      return
    }
    const owner = new Owner(csrf)
    const willCommit = !!preview || revoking
    running.current = true
    setPending(true)
    setError(null)
    try {
      if (action.kind === 'revoke') {
        const revoked = await owner.revoke(action.item)
        if (alive.current) complete({ revoked })
      } else if (preview) {
        const binding = await owner.confirm(preview)
        if (alive.current)
          complete({ binding, device_name: preview.device_name, replace: preview.replace })
      } else {
        const result = await owner.preview(code, existing)
        if (!alive.current) return
        setCode('')
        setChecked(false)
        setNow(Date.now())
        setPreview(result)
      }
    } catch (e) {
      if (!alive.current) return
      reset()
      if (e instanceof ApiProblem && e.isExpired) {
        expired()
        return
      }
      if (e instanceof AgentProblem && e.code === 'agent_busy') {
        const time = Date.now()
        setNow(time)
        const until = time + (e.delay ?? 1000)
        postpone((current) => ({ ...current, [operation]: Math.max(until, current[operation]) }))
      }
      // A missing confirmation response gives no evidence that the action
      // failed. Require a fresh inventory read before the next decision.
      if (willCommit && (!(e instanceof ApiProblem) || e.status === 0 || e.status >= 500))
        setUncertain(true)
      setError(e)
    } finally {
      running.current = false
      if (alive.current) setPending(false)
    }
  }

  return (
    <Dialog title={title} dismiss={dismiss} locked={pending}>
      <form onSubmit={submit} autoComplete="off">
        <fieldset className="pairing" disabled={pending}>
          {!revoking && <Steps checking={!!preview} />}
          {unavailable ? (
            <Problem>
              {t(
                '设备状态已变更。请关闭并刷新列表。',
                'Device status changed. Close this dialog and refresh the list.',
              )}
            </Problem>
          ) : uncertain ? (
            <Problem>
              {t(
                '操作结果尚未确认。请刷新列表核对绑定，再决定是否继续。',
                'The result is unknown. Refresh the list and verify the binding before continuing.',
              )}
            </Problem>
          ) : revoking ? (
            <p>
              {t(
                '撤销后，此安装将立即断开。要再次接入，必须重新配对。',
                'This installation will disconnect immediately. Pair it again to restore access.',
              )}
            </p>
          ) : preview ? (
            <>
              <div className="pair-card verification">
                <span>{t('设备名称', 'Device name')}</span>
                <strong>
                  <bdi>{preview.device_name}</bdi>
                </strong>
                <span>{t('完整配对 ID', 'Full pairing ID')}</span>
                <code>{preview.pairing_id}</code>
                <small>
                  <Clock size={14} />
                  {timeout
                    ? t('预览已过期', 'Preview expired')
                    : Math.ceil((deadline - now) / 1000) + t(' 秒内有效', ' s remaining')}
                </small>
              </div>
              <label className="pair-check">
                <input
                  ref={field}
                  type="checkbox"
                  disabled={timeout}
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                {t(
                  '我已在设备上核对名称和完整配对 ID，两项均一致。',
                  'I checked the name and full pairing ID on the device. Both match.',
                )}
              </label>
            </>
          ) : (
            <>
              <div className="pair-card">
                <label htmlFor="pair-code">
                  <Radio size={17} />
                  {t('一次性配对码', 'One-time pairing code')}
                </label>
                <input
                  id="pair-code"
                  ref={field}
                  type="text"
                  dir="ltr"
                  spellCheck={false}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  maxLength={8}
                  autoComplete="off"
                  autoCapitalize="off"
                  inputMode="numeric"
                  required
                  pattern="[0-9]{8}"
                  placeholder="00000000"
                  aria-describedby="pair-source"
                />
              </div>
              <p id="pair-source">
                {t(
                  '在目标设备上启动 DN7 Agent 的配对流程，将设备显示的 8 位数字输入这里。',
                  'Start pairing in DN7 Agent on the target device. Enter the eight digits shown there.',
                )}
              </p>
            </>
          )}
          {existing && !unavailable && !uncertain && <CurrentBinding item={existing} />}
        </fieldset>
        {Boolean(error) && !uncertain && !unavailable && <Problem>{message(error, t)}</Problem>}
        <footer>
          {uncertain ? (
            <button type="button" className="primary" onClick={() => complete()}>
              {t('刷新列表', 'Refresh list')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="secondary"
                disabled={pending}
                onClick={preview && !unavailable ? reset : dismiss}
              >
                {preview && !unavailable ? t('重新输入', 'Start over') : t('取消', 'Cancel')}
              </button>
              <button type="submit" className={revoking ? 'danger' : 'primary'} disabled={!ready}>
                {pending && <Busy />}
                {wait
                  ? wait + t(' 秒后重试', ' s to retry')
                  : preview || revoking
                    ? confirm
                    : t('核对设备', 'Review device')}
              </button>
            </>
          )}
        </footer>
      </form>
    </Dialog>
  )
}
