import { Bell, CircleCheck } from 'lucide-react'
import { useLocale } from '../../ui/locale'
import { reading, formatTime } from './series'
import type { Episode, Report } from './model'

function Entry({ item }: { item: Episode }) {
  const { t, lang } = useLocale()
  const kind = {
    offline: t('心跳中断', 'Heartbeat missing'),
    no_data: t('采样中断', 'Metrics missing'),
    cpu: t('CPU 使用率过高', 'High CPU use'),
    memory: t('内存使用率过高', 'High memory use'),
    disk: t('根磁盘使用率过高', 'High root disk use'),
  }[item.kind]
  const outcome =
    item.outcome &&
    {
      recovered: t('已恢复', 'Recovered'),
      rules_changed: t('规则已变更', 'Rules changed'),
      disabled: t('已停止记录', 'Recording stopped'),
      offline: t('设备离线', 'Offline'),
      revoked: t('已撤销', 'Revoked'),
    }[item.outcome]
  return (
    <li>
      <div>
        <strong>{kind}</strong>
        {item.threshold_percent !== null && (
          <span>
            {t('触发时 ', 'At trigger ')}
            {reading(item.observed_bp)} · {t('阈值 ', 'Limit ')}
            {item.threshold_percent}%
          </span>
        )}
      </div>
      <div>
        <span>
          {formatTime(item.started_at, lang, true)}
          {item.ended_at !== null ? ' – ' + formatTime(item.ended_at, lang, true) : ''}
        </span>
        {outcome && <b>{outcome}</b>}
      </div>
    </li>
  )
}

export function Alerts({
  report,
  latestCpu,
  busy,
  older,
  first,
  paged,
}: {
  report: Report
  latestCpu?: number
  busy: boolean
  older: (before: string) => void
  first: () => void
  paged: boolean
}) {
  const { t } = useLocale()
  const { active, recent, next } = report.alerts
  const recording = report.policy.enabled
  const interrupted = active.some((a) => a.kind === 'offline' || a.kind === 'no_data')
  return (
    <div className="monitor-alerts">
      <div aria-live="polite" aria-atomic="true">
        {recording && (
          <h3>
            {active.length > 0 ? (
              <Bell aria-hidden size={15} />
            ) : (
              <CircleCheck aria-hidden size={15} />
            )}
            {active.length > 0
              ? t('当前告警', 'Active alerts') + ' · ' + active.length
              : t('暂无触发的告警', 'No active alerts')}
          </h3>
        )}
        {active.length > 0 && (
          <ul className="active">
            {active.map((a) => (
              <Entry key={a.id} item={a} />
            ))}
          </ul>
        )}
        {!interrupted && active.some((a) => a.kind === 'cpu') && (
          <p className="monitor-caption">
            {latestCpu === undefined
              ? t(
                  '暂无 CPU 读数。等待新的 CPU 采样确认告警是否恢复。',
                  'No CPU reading available. Waiting for new CPU samples to confirm recovery.',
                )
              : t('设备最近上报的 CPU 使用率 ', 'Latest reported CPU use ') + reading(latestCpu)}
          </p>
        )}
        {interrupted && (
          <p className="monitor-caption">
            {t(
              '数据已中断。此前的资源告警将等待新采样确认恢复。',
              'Readings are interrupted. Earlier resource alerts need new samples to confirm recovery.',
            )}
          </p>
        )}
      </div>
      <details open={paged || undefined}>
        <summary>{t('近七天已结束的告警', 'Closed alerts · 7 days')}</summary>
        {recent.length ? (
          <ul>
            {recent.map((a) => (
              <Entry key={a.id} item={a} />
            ))}
          </ul>
        ) : (
          <p className="monitor-caption">{t('暂无记录', 'No records')}</p>
        )}
        <div className="inline">
          {paged && (
            <button type="button" disabled={busy} className="secondary" onClick={first}>
              {t('返回最新记录', 'Back to latest')}
            </button>
          )}
          {next && (
            <button type="button" disabled={busy} className="secondary" onClick={() => older(next)}>
              {t('更早记录', 'Older alerts')}
            </button>
          )}
        </div>
      </details>
    </div>
  )
}
