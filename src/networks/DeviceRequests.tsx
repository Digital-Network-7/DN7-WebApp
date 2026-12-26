import { useCallback, useEffect, useRef, useState } from 'react'
import { MonitorSmartphone, RefreshCw } from 'lucide-react'
import { ApiProblem } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { describe } from '../api/problems'
import { Busy, IconButton, Dialog, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import {
  review,
  reviewLeft,
  available,
  changeRequest,
  type Intent,
  type Review,
  type Device,
} from './requests'

type Props = {
  id: string
  session: Session
  back: () => void
  dismiss: () => void
  signOut: SignOut
}
type Job =
  | { kind: 'next'; current: Review }
  | { kind: 'choose'; current: Review }
  | { kind: 'write'; current: Review; intent: Intent }

function explain(error: unknown, t: Translate) {
  if (error instanceof ApiProblem) {
    if (error.status === 412)
      return t(
        '私网清单已变化，请刷新后重新确认。',
        'The network list changed. Refresh before confirming again.',
      )
    if (error.status === 404)
      return t(
        '找不到对应私网或安装记录，请返回私网列表。',
        'Network or installation unavailable. Return to the list.',
      )
    if (error.code === 'network_region')
      return t('当前节点与私网分区不一致，无法申请。', 'The current node is in a different region.')
    if (error.code === 'relay_unavailable')
      return t(
        '需要同区待命连接，且节点需支持私网通知。',
        'A same-region standby with network notices is required.',
      )
    if (error.code === 'operation_conflict')
      return t('冻结期间无法提交新申请。', 'Frozen networks cannot accept new requests.')
  }
  return describe(error, t)
}

function Label({ item }: { item: Device }) {
  return (
    <div className="net-name">
      <strong>
        <bdi>{item.device_name}</bdi>
      </strong>
      <small>Agent · {item.agent_id.slice(0, 8)}</small>
    </div>
  )
}

export function Requests({ id, session, back, dismiss, signOut }: Props) {
  const { t } = useLocale()
  const active = useRef<{ controller: AbortController; choosing: boolean } | null>(null)
  const [current, setCurrent] = useState<Review>()
  const [choices, setChoices] = useState<Device[]>()
  const [intent, setIntent] = useState<Intent>()
  const [busy, setBusy] = useState<'read' | 'write'>()
  const [saved, setSaved] = useState<'added' | 'removed' | 'existing'>()
  const [failure, setFailure] = useState<{ error: unknown; write: boolean; choosing: boolean }>()
  const run = useCallback(
    (action?: Job) => {
      if (active.current) {
        // A refresh may replace a slow picker. Writes always settle on their
        // own and read a new review on success, never replay on failure.
        if (action || !active.current.choosing) return
        active.current.controller.abort()
      }
      const job = action && reviewLeft(action.current) ? action : undefined
      const pending = { controller: new AbortController(), choosing: job?.kind === 'choose' }
      active.current = pending
      const signal = pending.controller.signal
      const write = job?.kind === 'write'
      setFailure(undefined)
      setIntent(undefined)
      setSaved(undefined)
      setBusy(write ? 'write' : 'read')
      setChoices(undefined)
      async function perform() {
        if (job?.kind === 'choose') {
          const candidates = await available(session, job.current, signal)
          if (!signal.aborted) setChoices(candidates)
          return
        }
        let version: number | undefined
        let after = ''
        if (job?.kind === 'next') {
          if (!job.current.page.next) throw new ApiProblem('invalid_input')
          after = job.current.page.next
          version = job.current.page.revision
        } else if (job?.kind === 'write') {
          version = await changeRequest(session, job.current, job.intent, signal)
        }
        let view = await review(session, id, signal, after, version)
        // A slow session check can cross the server's expiry. Re-read once
        // and fail closed if the new observation is already stale too.
        if (!reviewLeft(view)) {
          view = await review(session, id, signal)
          if (!reviewLeft(view)) throw new ApiProblem('inventory_changed', 412)
        }
        if (signal.aborted) return
        setCurrent(view)
        if (job?.kind === 'write')
          setSaved(
            !job.intent.requested
              ? 'removed'
              : version === job.current.page.revision
                ? 'existing'
                : 'added',
          )
      }
      void perform()
        .catch((error) => {
          if (signal.aborted) return
          if (error instanceof ApiProblem && error.isExpired) {
            signOut(true)
            return
          }
          const choosing = job?.kind === 'choose'
          if (!choosing) setCurrent(undefined)
          setFailure({ error, write, choosing })
        })
        .finally(() => {
          if (active.current === pending) {
            active.current = null
            setBusy(undefined)
          }
        })
    },
    [session, id, signOut],
  )
  useEffect(() => {
    run()
    const refresh = () => {
      if (!document.hidden) run()
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('online', refresh)
    return () => {
      active.current?.controller.abort()
      active.current = null
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [run])
  useEffect(() => {
    if (!current) return
    const timer = setTimeout(
      () => {
        if (!document.hidden) run()
      },
      reviewLeft(current) + 150,
    )
    return () => clearTimeout(timer)
  }, [current, run])
  const title = t('设备申请', 'Device requests')
  const network = current?.network
  const frozen = network?.state !== 'eligible'
  const notice = {
    pending: t('等待节点回执', 'Waiting for receipt'),
    acknowledged: t('节点已确认通知', 'Notice acknowledged'),
    unassigned: t('等待同区节点', 'Waiting for a node'),
  }
  return (
    <Dialog
      title={title}
      className="net-dialog"
      dismiss={dismiss}
      focusInput={false}
      locked={busy === 'write'}
    >
      <div className="net-content net-requests">
        <div className="net-toolbar">
          <button type="button" className="link" onClick={back} disabled={busy === 'write'}>
            {t('返回私网', 'Back to networks')}
          </button>
          <span role="status">
            {busy ? (
              <>
                <Busy />
                {busy === 'write' ? t('正在保存', 'Saving') : t('正在获取', 'Loading')}
              </>
            ) : (
              saved &&
              {
                added: t('申请已记录', 'Request recorded'),
                removed: t('已撤回申请', 'Request withdrawn'),
                existing: t('该申请已存在', 'Already requested'),
              }[saved]
            )}
          </span>
          <IconButton
            label={t('刷新申请', 'Refresh requests')}
            disabled={!!busy}
            action={() => run()}
          >
            <RefreshCw size={16} />
          </IconButton>
        </div>
        {failure && (
          <Problem>
            {failure.choosing &&
            !(failure.error instanceof ApiProblem && failure.error.status === 412)
              ? t(
                  '暂时无法核对候选设备。请刷新申请后重试，已有申请仍可撤回。',
                  'Could not verify candidate devices. Refresh requests to try again. Existing requests can still be withdrawn.',
                )
              : explain(failure.error, t)}
            {failure.write && (
              <span className="net-help">
                {t(
                  '请先刷新核对申请，系统不会自动重试。',
                  'Refresh to check the result. Changes are never retried automatically.',
                )}
              </span>
            )}
          </Problem>
        )}
        {current && network && (
          <fieldset disabled={!!busy} className="net-editor">
            <div className="net-balance">
              <div>
                <strong>
                  <bdi>{network.name}</bdi>
                </strong>
                <small>
                  {network.region === 'mainland'
                    ? t('中国大陆', 'Mainland China')
                    : t('境外', 'Overseas')}{' '}
                  ·{' '}
                  {frozen
                    ? t('已冻结 · 可撤回申请', 'Frozen · Withdrawals allowed')
                    : t('已保留', 'Retained')}
                </small>
              </div>
              <MonitorSmartphone size={21} aria-hidden />
            </div>
            <p className="hint">
              {t(
                '申请只记录加入意向。节点回执表示已处理通知，设备仍不能通过私网互通。',
                'Requests record intent. A receipt confirms the notice was processed. Devices cannot exchange private network traffic yet.',
              )}
            </p>
            {intent ? (
              <>
                <div className="net-confirm">
                  <Label item={intent.item} />
                  <p>
                    {intent.requested
                      ? t(
                          '为这次安装提交申请？更换或撤销安装后，申请将自动移除。',
                          'Request this installation? Replacing or revoking it removes the request.',
                        )
                      : t(
                          '撤回这台设备的申请？其他私网和 Agent 管理不受影响。',
                          'Withdraw this request? Other networks and Agent management stay unchanged.',
                        )}
                  </p>
                </div>
                <div className="net-actions">
                  <button className="secondary" onClick={() => setIntent(undefined)}>
                    {t('取消', 'Cancel')}
                  </button>
                  <button
                    className={intent.requested ? 'primary' : 'danger'}
                    onClick={() => run({ kind: 'write', current, intent })}
                  >
                    {intent.requested
                      ? t('确认申请', 'Confirm request')
                      : t('确认撤回', 'Confirm withdrawal')}
                  </button>
                </div>
              </>
            ) : choices ? (
              <>
                <p className="hint">
                  {t(
                    '仅显示待命已确认的设备，提交时由 Server 复核分区和节点能力。',
                    'Only confirmed standby devices appear. Server checks the region and node capability on submission.',
                  )}
                </p>
                {choices.length ? (
                  <ul className="net-list">
                    {choices.map((item) => (
                      <li key={item.agent_id}>
                        <Label item={item} />
                        <button
                          className="secondary"
                          onClick={() => setIntent({ item, requested: true })}
                        >
                          {t('申请', 'Request')}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="net-blank">
                    {t('暂无可申请的待命设备', 'No standby devices available')}
                  </div>
                )}
                <div className="net-actions">
                  <button className="secondary" onClick={() => setChoices(undefined)}>
                    {t('返回申请', 'Back to requests')}
                  </button>
                </div>
              </>
            ) : (
              <>
                {current.page.items.length ? (
                  <ul className="net-list">
                    {current.page.items.map((item) => (
                      <li key={item.agent_id}>
                        <div className="net-name">
                          <Label item={item} />
                          <span>{notice[item.delivery]}</span>
                        </div>
                        <button
                          className="link"
                          onClick={() => setIntent({ item, requested: false })}
                        >
                          {t('撤回', 'Withdraw')}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="net-blank">{t('暂无设备申请', 'No device requests')}</div>
                )}
                <div className="net-actions">
                  {current.page.next && (
                    <button className="secondary" onClick={() => run({ kind: 'next', current })}>
                      {t('下一页', 'Next page')}
                    </button>
                  )}
                  {!frozen && (
                    <button className="primary" onClick={() => run({ kind: 'choose', current })}>
                      {t('选择待命设备', 'Choose standby device')}
                    </button>
                  )}
                </div>
              </>
            )}
          </fieldset>
        )}
      </div>
    </Dialog>
  )
}
