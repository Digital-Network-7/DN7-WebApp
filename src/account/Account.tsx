import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Clock3,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { ApiProblem, logout, membership } from '../api/client'
import type { Session } from '../api/models'
import { describe } from '../api/problems'
import { Busy, Dialog, IconButton, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { size } from '../ui/units'
import { consumed, display, order, price, utc, type Membership } from './membership'
import './account.css'

type Tier = Membership['plans'][number]

function rank(priority: number, t: Translate) {
  switch (priority) {
    case 1:
      return t('第一顺位', 'First')
    case 2:
      return t('第二顺位', 'Second')
    case 3:
      return t('第三顺位', 'Third')
  }
}
function Bytes({ amount }: { amount: string }) {
  const bytes = BigInt(amount)
  return (
    <data value={amount} title={amount + ' B'}>
      {size(bytes)}
    </data>
  )
}
function PlanGrid({ data }: { data: Membership }) {
  const { t } = useLocale()
  const tiers = order.map((id) => data.plans.find((p) => p.plan === id)!)
  function row(name: string, cell: (tier: Tier) => ReactNode) {
    return (
      <tr>
        <th scope="row">{name}</th>
        {tiers.map((tier) => (
          <td key={tier.plan} className={tier.plan === data.plan ? 'current-plan' : undefined}>
            {cell(tier)}
          </td>
        ))}
      </tr>
    )
  }
  const limited = tiers.some((tier) => tier.monthly_high_speed_bytes !== null)
  const overage = tiers.some((tier) => tier.overage_kbps !== null)
  return (
    <section>
      <table className="plan-table">
        <caption>
          {t('个人方案', 'Personal plans')} <small>{t('人民币', 'CNY')}</small>
        </caption>
        <thead>
          <tr>
            <th scope="col">{t('方案', 'Plan')}</th>
            {tiers.map((tier) => (
              <th
                scope="col"
                key={tier.plan}
                className={tier.plan === data.plan ? 'current-plan' : undefined}
              >
                {display[tier.plan]}
                {tier.plan === data.plan && (
                  <span className="sr-only">{t('（当前）', ' (current)')}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {row(t('月费', 'Monthly'), (tier) => price(tier.monthly_fen))}
          {row(t('年费', 'Annual'), (tier) => price(tier.yearly_fen))}
          {row(t('高速带宽', 'High speed'), (tier) => (
            <>
              {tier.speed_mbps} <span>Mbps</span>
            </>
          ))}
          {row(t('调度顺位', 'Priority'), (tier) => rank(tier.priority, t))}
          {limited &&
            row(t('月高速流量', 'Monthly data'), (tier) =>
              tier.monthly_high_speed_bytes === null ? (
                '—'
              ) : (
                <Bytes amount={tier.monthly_high_speed_bytes} />
              ),
            )}
          {overage &&
            row(t('超额带宽', 'After limit'), (tier) =>
              tier.overage_kbps === null ? (
                '—'
              ) : (
                <>
                  {tier.overage_kbps} <span>kbps</span>
                </>
              ),
            )}
        </tbody>
      </table>
      <p className="hint">
        {t(
          '线路由系统自动分配。当前未开放在线订阅。',
          'Routes are assigned automatically. Online subscriptions are unavailable.',
        )}
      </p>
    </section>
  )
}

function Usage({ data, tier }: { data: Membership; tier: Tier }) {
  const { t } = useLocale()
  const { usage, period } = data
  const limit = tier.monthly_high_speed_bytes
  const value = usage ? consumed(usage.high_speed_bytes, limit) : undefined
  const month = period ? utc(period.starts_at).slice(0, 7) + ' UTC' : null
  return (
    <section className="account-usage">
      <div className="account-heading">
        <h3>{t('本期流量', 'Data usage')}</h3>
        {month && (
          <span>
            <CalendarDays size={14} />
            {month}
          </span>
        )}
      </div>
      {usage ? (
        <div className="usage-data">
          <div className="usage-total">
            <span>{t('已用高速流量', 'High-speed data used')}</span>
            <strong>
              <Bytes amount={usage.high_speed_bytes} />
              {limit !== null && limit !== '0' && (
                <>
                  {' '}
                  / <Bytes amount={limit} />
                </>
              )}
            </strong>
          </div>
          {limit === '0' && (
            <p className="hint">
              {t('本期不含高速流量。', 'No high-speed data is included for this period.')}
            </p>
          )}
          {value !== undefined && (
            <meter
              min={0}
              max={100}
              value={value}
              aria-label={t('高速流量使用占比', 'High-speed data usage')}
              aria-valuetext={value + '%'}
            />
          )}
          <dl>
            <div>
              <dt>
                <ArrowUp size={15} />
                {t('上传', 'Uploaded')}
              </dt>
              <dd>
                <Bytes amount={usage.uploaded_bytes} />
              </dd>
            </div>
            <div>
              <dt>
                <ArrowDown size={15} />
                {t('下载', 'Downloaded')}
              </dt>
              <dd>
                <Bytes amount={usage.downloaded_bytes} />
              </dd>
            </div>
            <div>
              <dt>
                <Clock3 size={15} />
                {t('已预留', 'Reserved')}
              </dt>
              <dd>
                <Bytes amount={usage.reserved_bytes} />
              </dd>
            </div>
          </dl>
          <p className="hint">
            {t(
              '节点预留的高速流量尚未计入已使用量。',
              'Reserved high-speed data is excluded from confirmed usage.',
            )}
          </p>
          <p className="hint">
            {t('统计截至 ', 'As of ')}
            {utc(usage.as_of)}
          </p>
        </div>
      ) : (
        <p className="usage-empty">
          <ArrowUpDown size={16} />
          {t('暂无已确认的用量数据。', 'No confirmed usage is available.')}
        </p>
      )}
    </section>
  )
}

function Summary({ data }: { data: Membership }) {
  const { t } = useLocale()
  const tier = data.plans.find((p) => p.plan === data.plan)!
  return (
    <>
      <section className="account-benefits">
        <div className="account-heading">
          <h3>
            <ShieldCheck size={16} />
            {t('当前权益', 'Current benefits')}
          </h3>
          <span>
            {tier.speed_mbps} Mbps <i /> {rank(tier.priority, t)}
          </span>
        </div>
        <p>
          {t('生效时间 ', 'Active from ')}
          <time>{utc(data.starts_at)}</time>
        </p>
        {data.ends_at !== null && (
          <p>
            {t('到期时间 ', 'Expires ')}
            <time>{utc(data.ends_at)}</time>
          </p>
        )}
      </section>
      <Usage data={data} tier={tier} />
      <PlanGrid data={data} />
    </>
  )
}

interface Props {
  session: Session
  inUse: boolean
  dismiss: () => void
  verified: (data: Membership) => void
  signOut: (expired: boolean) => void
}
export function Account({ session, inUse, dismiss, verified, signOut }: Props) {
  const { t } = useLocale()
  const [data, setData] = useState<Membership>()
  const [error, setError] = useState<unknown>()
  const [exitError, setExitError] = useState<unknown>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const revision = useRef(0)

  const refresh = useCallback(async () => {
    request.current?.abort()
    const active = new AbortController()
    request.current = active
    setLoading(true)
    setError(undefined)
    try {
      const snapshot = await membership(session, active.signal)
      if (active.signal.aborted) return
      if (snapshot.revision < revision.current) throw new ApiProblem('invalid_response')
      revision.current = snapshot.revision
      verified(snapshot)
      setData(snapshot)
    } catch (problem) {
      if (active.signal.aborted) return
      setData(undefined)
      if (problem instanceof ApiProblem && problem.isExpired) signOut(true)
      else setError(problem)
    } finally {
      if (!active.signal.aborted) setLoading(false)
    }
  }, [session, verified, signOut])
  useEffect(() => {
    void refresh()
    return () => request.current?.abort()
  }, [refresh])
  useEffect(() => {
    if (busy || loading || !data) return
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    const deadline = Math.min(data.ends_at ?? Infinity, data.period?.ends_at ?? Infinity) * 1000
    const remaining = deadline - Date.now()
    const timeout = remaining > 0 ? Math.min(60000, remaining + 500) : 60000
    const timer = setTimeout(visible, timeout)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [data, busy, loading, refresh])

  async function exit() {
    if (busy) return
    request.current?.abort()
    setLoading(false)
    setExitError(undefined)
    setBusy(true)
    try {
      await logout(session)
      signOut(false)
    } catch (problem) {
      if (problem instanceof ApiProblem && problem.isExpired) signOut(true)
      else setExitError(problem)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('账户', 'Account')} dismiss={dismiss} locked={busy} className="account-dialog">
      <div className="account-summary">
        <span className="account-initials" aria-hidden="true">
          {session.user.email.slice(0, 2).toUpperCase()}
        </span>
        <div>
          <strong>{session.user.email}</strong>
          {data && <span>{display[data.plan]}</span>}
        </div>
        <IconButton
          label={t('刷新会员资料', 'Refresh membership')}
          disabled={loading || busy}
          action={() => void refresh()}
        >
          {loading ? <Busy /> : <RefreshCw size={16} />}
        </IconButton>
      </div>
      <div
        className="account-content"
        aria-busy={loading}
        tabIndex={0}
        role="region"
        aria-label={t('个人权益与用量', 'Personal benefits and usage')}
      >
        {data ? (
          <Summary data={data} />
        ) : loading ? (
          <p className="hint" role="status">
            {t('正在核对个人方案…', 'Checking membership…')}
          </p>
        ) : null}
        {Boolean(error) && (
          <Problem>
            {error instanceof ApiProblem && error.status === 404
              ? t('此服务暂未提供会员资料。', 'Membership details are unavailable on this server.')
              : describe(error, t)}
          </Problem>
        )}
        {inUse && (
          <p className="account-caution">
            {t(
              '退出会关闭连接并清除本页的文件任务和暂存下载。请先保存需要的内容。',
              'Signing out closes sessions and clears tasks and staged downloads. Save any files you need first.',
            )}
          </p>
        )}
      </div>
      {Boolean(exitError) && <Problem>{describe(exitError, t)}</Problem>}
      <footer>
        <button className="secondary" onClick={dismiss} disabled={busy}>
          {t('返回工作台', 'Back to workspace')}
        </button>
        <button className="danger" onClick={() => void exit()} disabled={busy}>
          {busy ? <Busy /> : <LogOut size={15} />}
          {t('退出登录', 'Sign out')}
        </button>
      </footer>
    </Dialog>
  )
}
