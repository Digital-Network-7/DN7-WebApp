import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  AtSign,
  Smartphone,
  ChevronRight,
  LockKeyhole,
  Mail,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { ApiProblem, logout, membership, type RefreshAddress } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { describe } from '../api/problems'
import { Busy, Dialog, IconButton, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { Security } from './Security'
import { History } from './UsageHistory'
import { Bytes, Usage } from './Usage'
import { display, order, price, utc, type Membership, type Tier } from './membership'
import './account.css'

function bandwidth(plan: Tier['plan'], t: Translate) {
  return plan === 'free' ? t('高速', 'High speed') : t('极速', 'Ultra speed')
}
function scheduling(plan: Tier['plan'], t: Translate) {
  return plan === 'free' ? t('常规', 'Standard') : t('优先', 'Priority')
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
          {row(t('带宽', 'Bandwidth'), (tier) => bandwidth(tier.plan, t))}
          {row(t('调度', 'Scheduling'), (tier) => scheduling(tier.plan, t))}
          {row(
            t('私有网络', 'Private networks'),
            (tier) => ({ free: '1', pro: '2', ultra: '5' })[tier.plan],
          )}
          {row(t('建网区域', 'Regions'), (tier) =>
            tier.plan === 'free'
              ? t('中国大陆', 'Mainland China')
              : t('大陆或境外', 'Mainland or overseas'),
          )}
          {limited &&
            row(t('月高速流量', 'Monthly data'), (tier) =>
              tier.monthly_high_speed_bytes === null ? (
                '—'
              ) : (
                <Bytes amount={tier.monthly_high_speed_bytes} />
              ),
            )}
          {overage &&
            row(t('超额后', 'After limit'), (tier) =>
              tier.overage_kbps === null ? '—' : t('限速', 'Speed limited'),
            )}
        </tbody>
      </table>
      <p className="hint">
        {t(
          '私网不限设备数，同一网络限同一区域。线路由系统分配，实际速度受节点负载影响。当前未开放在线订阅。',
          'Private networks have no device limit and stay in one region. Routing is automatic. Speeds vary with load. Online subscriptions are unavailable.',
        )}
      </p>
    </section>
  )
}

function Summary({ data, children }: { data: Membership; children: ReactNode }) {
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
            {bandwidth(tier.plan, t)} <i /> {scheduling(tier.plan, t)}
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
      {children}
      <PlanGrid data={data} />
    </>
  )
}

interface Props {
  session: Session
  refreshAddress?: RefreshAddress
  inUse: boolean
  manageName?: () => void
  linkMini?: () => void
  auxiliary?: () => void
  openInbox?: () => void
  dismiss: () => void
  verified: (data: Membership) => void
  signOut: SignOut
}
export function Account({
  session,
  refreshAddress,
  inUse,
  dismiss,
  verified,
  signOut,
  manageName,
  linkMini,
  auxiliary,
  openInbox,
}: Props) {
  const { t } = useLocale()
  const [data, setData] = useState<Membership>()
  const [error, setError] = useState<unknown>()
  const [exitError, setExitError] = useState<unknown>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const revision = useRef(0)
  const reviewedDeadline = useRef<number | undefined>(undefined)
  const [security, setSecurity] = useState(false)
  const entry = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  useLayoutEffect(() => {
    if (!security && returning.current) {
      entry.current?.focus()
      returning.current = false
    }
  }, [security])

  const refresh = useCallback(async () => {
    request.current?.abort()
    const active = new AbortController()
    request.current = active
    setLoading(true)
    setError(undefined)
    try {
      const snapshot = await membership(session, active.signal, refreshAddress)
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
      if (request.current === active) request.current = undefined
      if (!active.signal.aborted) setLoading(false)
    }
  }, [session, verified, signOut, refreshAddress])
  const recheck = useCallback(() => {
    if (!request.current) void refresh()
  }, [refresh])
  useEffect(() => {
    if (security) return
    void refresh()
    return () => request.current?.abort()
  }, [refresh, security])
  useEffect(() => {
    if (security || busy || loading || !data) return
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    const deadline = Math.min(data.ends_at ?? Infinity, data.period?.ends_at ?? Infinity) * 1000
    const remaining = deadline - Date.now()
    // A frozen local clock can return the same sub-second interval on every
    // read. Allow only one shortened timeout for a given deadline.
    const early = remaining > 0 && remaining + 500 < 60000 && reviewedDeadline.current !== deadline
    const timer = setTimeout(
      () => {
        if (early) reviewedDeadline.current = deadline
        visible()
      },
      early ? remaining + 500 : 60000,
    )
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [security, data, busy, loading, refresh])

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
  if (security)
    return (
      <Security
        session={session}
        signOut={signOut}
        dismiss={dismiss}
        back={() => {
          returning.current = true
          setSecurity(false)
        }}
      />
    )
  function enterSecurity() {
    request.current?.abort()
    setData(undefined)
    setError(undefined)
    setExitError(undefined)
    setLoading(true)
    setSecurity(true)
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
          {openInbox && (
            <button
              type="button"
              className="account-security link"
              onClick={openInbox}
              disabled={busy}
            >
              <Mail size={14} />
              {t('个人收件箱', 'Personal inbox')}
              <ChevronRight size={14} />
            </button>
          )}
          {manageName && (
            <button
              type="button"
              className="account-security link"
              onClick={manageName}
              disabled={busy}
            >
              <AtSign size={14} />
              {t('管理用户名', 'Manage username')}
              <ChevronRight size={14} />
            </button>
          )}
          {auxiliary && (
            <button
              type="button"
              className="account-security link"
              disabled={busy}
              onClick={auxiliary}
            >
              <Mail size={14} />
              {t('更换辅助邮箱', 'Change auxiliary email')}
              <ChevronRight size={14} />
            </button>
          )}
          {linkMini && (
            <button
              type="button"
              className="account-security link"
              disabled={busy}
              onClick={linkMini}
            >
              <Smartphone size={14} />
              {t('小程序绑定', 'MiniApp connection')}
              <ChevronRight size={14} />
            </button>
          )}
          <button
            ref={entry}
            className="account-security link"
            onClick={enterSecurity}
            disabled={busy}
          >
            <LockKeyhole size={14} />
            {t('账户安全', 'Account security')}
            <ChevronRight size={14} />
          </button>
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
          <Summary data={data}>
            {!busy && (
              <History session={session} snapshot={data} signOut={signOut} recheck={recheck} />
            )}
          </Summary>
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
