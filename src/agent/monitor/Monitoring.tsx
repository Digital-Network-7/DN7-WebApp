import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ChartNoAxesCombined, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { ApiProblem } from '../../api/client'
import type { Session, SignOut } from '../../api/models'
import { useLocale } from '../../ui/locale'
import type { AgentDevice } from '../wire'
import { monitoring, type Query, type Save } from './api'
import { windows, type Period, type Report } from './model'
import { formatTime } from './series'
import { Alerts } from './Alerts'
import { PolicyEditor, type Edit } from './Policy'
import { Trend } from './Trend'
import './monitoring.css'

type Props = { session: Session; signOut: SignOut; binding: AgentDevice }
type Failure = 'unavailable' | 'conflict' | 'missing' | 'uncertain'
const first: Query = { period: 'hour' }

function useReport({ session, signOut, binding: { agent_id, device_id } }: Props) {
  const [view, setView] = useState<{ report: Report; query: Query }>()
  const [edit, setEdit] = useState<Edit>()
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState<{ kind: Failure; retry: Query }>()
  const active = useRef<AbortController | undefined>(undefined)
  const refresh = useCallback(
    async (query: Query | Save) => {
      if (active.current) return
      const controller = new AbortController()
      active.current = controller
      setBusy(true)
      setProblem(undefined)
      try {
        const report = await monitoring(session, { agent_id, device_id }, query, controller.signal)
        if (!controller.signal.aborted) {
          setView({ report, query: 'previous' in query ? first : query })
          setEdit(undefined)
        }
      } catch (e) {
        if (controller.signal.aborted) return
        setView(undefined)
        setEdit(undefined)
        // Retry only a read, retaining its window and closed-alert cursor.
        const retry = 'previous' in query ? first : query
        if (e instanceof ApiProblem && e.isExpired) signOut(true)
        else if (e instanceof ApiProblem && e.code === 'not_found')
          setProblem({ kind: 'missing', retry })
        else if (e instanceof ApiProblem && [409, 412].includes(e.status))
          setProblem({ kind: 'conflict', retry })
        else setProblem({ kind: 'previous' in query ? 'uncertain' : 'unavailable', retry })
      } finally {
        if (!controller.signal.aborted) {
          active.current = undefined
          setBusy(false)
        }
      }
    },
    [agent_id, device_id, session, signOut],
  )
  useEffect(() => {
    void refresh(first)
    return () => {
      active.current?.abort()
      active.current = undefined
    }
  }, [refresh])
  useEffect(() => {
    // Server applies "before" only to closed episodes. A single read can
    // refresh every active alert while keeping this exact history page.
    if (!view?.report.policy.enabled || busy || edit) return
    const timer = window.setTimeout(() => {
      if (!document.hidden) void refresh(view.query)
    }, 30_000)
    return () => window.clearTimeout(timer)
  }, [view, busy, edit, refresh])
  return { view, refresh, busy, edit, setEdit, problem }
}

function Contents(props: Props) {
  const { t, lang } = useLocale()
  const { view, busy, refresh, edit, setEdit, problem } = useReport(props)
  const errors = {
    unavailable: t(
      '无法核对监控数据，请刷新重试。',
      'Could not verify monitoring data. Please refresh.',
    ),
    missing: t(
      '此安装的监控不可用，请刷新设备列表。',
      'Monitoring is unavailable for this installation. Refresh the device list.',
    ),
    conflict: t(
      '设备状态或设置已变化，请重新读取后再确认。',
      'The device or settings changed. Reload before confirming.',
    ),
    uncertain: t(
      '无法确认是否已保存，请重新读取设置。',
      'The save result is unknown. Reload to verify the settings.',
    ),
  }
  if (problem)
    return (
      <div className="monitor-error">
        <p role="alert" className="problem">
          {errors[problem.kind]}
        </p>
        <button className="secondary" onClick={() => void refresh(problem.retry)}>
          {t('重新读取', 'Reload')}
        </button>
      </div>
    )
  if (!view)
    return (
      <p role="status" className="hint">
        {t('正在读取监控设置…', 'Checking monitoring settings…')}
      </p>
    )
  const { query, report } = view
  const enabled = report.policy.enabled
  const periods: Record<Period, string> = {
    hour: t('1 小时', '1 hour'),
    day: t('24 小时', '24 hours'),
    week: t('7 天', '7 days'),
  }
  const limit = report.policy
  return (
    <div className="monitor-panel" aria-busy={busy}>
      <div className="monitor-head">
        <div>
          <strong>
            {enabled
              ? t('历史记录已开启', 'Recording enabled')
              : t('历史记录已关闭', 'History off')}
          </strong>
          <span>
            {t('最近采样', 'Last sample')} ·{' '}
            {report.last_sample_at === null
              ? t('暂无记录', 'None recorded')
              : formatTime(report.last_sample_at, lang, true)}
          </span>
          {enabled && (
            <span>
              {t('最近心跳', 'Last heartbeat')} · {formatTime(report.last_heartbeat_at, lang, true)}
            </span>
          )}
        </div>
        <button
          type="button"
          className="secondary"
          disabled={busy || !!edit}
          onClick={() => void refresh(query)}
        >
          <RefreshCw size={14} aria-hidden />
          {t('刷新监控', 'Refresh data')}
        </button>
      </div>
      {!enabled && !report.capable && (
        <p className="monitor-caption">
          {report.online
            ? t(
                '请先在设备上的 Agent 开启本地采样，再重新连接。',
                'Enable local metrics on the Agent, then reconnect.',
              )
            : t(
                '请先连接已开启本地采样的 Agent。',
                'Connect an Agent with local metrics enabled first.',
              )}
        </p>
      )}
      {enabled && (
        <p className="monitor-caption">
          {t('阈值', 'Thresholds')} · CPU {limit.cpu_percent}% · {t('内存', 'Memory')}{' '}
          {limit.memory_percent}% · {t('磁盘', 'Disk')} {limit.disk_percent}%
        </p>
      )}
      {edit ? (
        <PolicyEditor
          report={report}
          mode={edit}
          busy={busy}
          onSave={(rule) => void refresh({ previous: report, rule, confirm: true })}
          cancel={() => setEdit(undefined)}
        />
      ) : (
        <div className="inline">
          {enabled ? (
            <>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setEdit('thresholds')}
              >
                {t('调整阈值', 'Edit thresholds')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setEdit('disable')}
              >
                {t('停止记录', 'Stop recording')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={busy || !report.capable}
              onClick={() => setEdit('enable')}
            >
              {t('开启历史与告警', 'Enable history and alerts')}
            </button>
          )}
        </div>
      )}
      {(enabled || report.revision > 1) && !edit && (
        <>
          <Alerts
            report={report}
            latestCpu={
              report.online && props.binding.online ? props.binding.metrics?.cpu_busy_bp : undefined
            }
            busy={busy}
            paged={!!query.before}
            older={(before) => void refresh({ period: query.period, before })}
            first={() => void refresh({ period: query.period })}
          />
          <div className="monitor-window">
            <h3>{t('性能与流量', 'Performance and traffic')}</h3>
            <div role="group" aria-label={t('时间范围', 'Time range')}>
              {(Object.keys(windows) as Period[]).map((p) => (
                <button
                  type="button"
                  disabled={busy}
                  key={p}
                  aria-pressed={p === query.period}
                  onClick={() => void refresh({ ...query, period: p })}
                >
                  {periods[p]}
                </button>
              ))}
            </div>
          </div>
          <Trend key={query.period} history={report.history} />
        </>
      )}
    </div>
  )
}

export function Monitoring(props: Props & { stale: boolean }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const panel = useId()
  return (
    <section className="detail-block agent-monitor">
      <h2>
        <button
          type="button"
          aria-controls={panel}
          aria-expanded={open}
          disabled={props.stale}
          onClick={() => setOpen(!open)}
        >
          <ChartNoAxesCombined size={16} aria-hidden />
          {t('历史与告警', 'History and alerts')}
          {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
        </button>
      </h2>
      <div id={panel} hidden={!open}>
        {open && !props.stale && <Contents {...props} />}
      </div>
    </section>
  )
}
