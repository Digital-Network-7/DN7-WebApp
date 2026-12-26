import { useId, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useLocale } from '../../ui/locale'
import { bytes } from '../values'
import { formatTime, metrics, network, reading, series, type Metric } from './series'
import type { History } from './model'

function coverage(seconds: number, lang: string) {
  const parts = [
    [3600, 'h', '小时'],
    [60, 'min', '分钟'],
    [1, 's', '秒'],
  ] as const
  const labels = []
  for (const [step, en, zh] of parts) {
    const amount = Math.floor(seconds / step)
    if (amount > 0) labels.push(String(amount) + ' ' + (lang === 'en' ? en : zh))
    seconds %= step
  }
  return labels.join(' ') || '—'
}

function Traffic({ history }: { history: History }) {
  const { t, lang } = useLocale()
  const { received, sent, seconds } = history.traffic
  return (
    <div className="trend-traffic">
      <div>
        <span>
          <ArrowDown size={14} aria-hidden />
          {t('入站流量', 'Received')}
        </span>
        <strong>{received === null ? '—' : bytes(received)}</strong>
      </div>
      <div>
        <span>
          <ArrowUp size={14} aria-hidden />
          {t('出站流量', 'Sent')}
        </span>
        <strong>{sent === null ? '—' : bytes(sent)}</strong>
      </div>
      <div>
        <span>{t('有效覆盖', 'Measured time')}</span>
        <strong>{coverage(seconds, lang)}</strong>
      </div>
    </div>
  )
}

export function Trend({ history }: { history: History }) {
  const { t, lang } = useLocale()
  const id = useId()
  const [metric, setMetric] = useState<Metric>('cpu_bp')
  const [highlight, setHighlight] = useState<number>()
  const { points, start, step } = history
  const labels = {
    cpu_bp: 'CPU',
    memory_bp: t('内存', 'Memory'),
    disk_bp: t('磁盘', 'Disk'),
    receive_bps: t('接收速率', 'Receive rate'),
    send_bps: t('发送速率', 'Send rate'),
  }
  const { runs, maximum, values } = series(history, metric)
  const end = start + points.length * step - 1
  const index = Math.min(highlight ?? points.length - 1, points.length - 1)
  const position = ((index + 0.5) * 600) / points.length
  const moment = (i: number) => formatTime(start + i * step, lang)
  const noData = t('暂无数据', 'No data')
  const title = t('区间均值', 'Interval mean') + ' · ' + labels[metric]
  const value = values[index] == null ? noData : reading(values[index])
  return (
    <>
      <Traffic history={history} />
      <p className="monitor-caption">
        {t(
          '仅统计可连续核对的主机流量，与套餐用量分开计算。',
          'Host traffic covers verified intervals only. Plan usage is tracked separately.',
        )}
      </p>
      <div className="trend-selector" role="group" aria-label={t('选择指标', 'Select metric')}>
        {metrics.map((m) => (
          <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}>
            {labels[m]}
          </button>
        ))}
      </div>
      {runs.length === 0 ? (
        <p className="trend-empty">{noData}</p>
      ) : (
        <>
          <div className="trend-readout">
            <span>{moment(index)}</span>
            <strong>{value}</strong>
          </div>
          <div className={'trend-plot' + (network(metric) ? ' network' : '')}>
            <span>{maximum}</span>
            <svg
              viewBox="0 0 600 124"
              role="img"
              preserveAspectRatio="none"
              aria-label={title}
              aria-describedby={id}
            >
              {[12, 62, 112].map((y) => (
                <line key={y} x1="0" x2="600" y1={y} y2={y} className="gridline" />
              ))}
              {runs.map((run) =>
                run.length === 1 ? (
                  <circle key={run[0]?.x} cx={run[0]?.x} cy={run[0]?.y} r="4" />
                ) : (
                  <polyline
                    key={run[0]?.x}
                    points={run.map((p) => String(p.x) + ',' + String(p.y)).join(' ')}
                  />
                ),
              )}
              <line x1={position} x2={position} y1="6" y2="118" className="guide" />
            </svg>
            <span>{network(metric) ? '0 bit/s' : '0%'}</span>
          </div>
          <input
            className="trend-scrubber"
            aria-label={t('查看时间段', 'Inspect interval')}
            type="range"
            min={0}
            max={points.length - 1}
            step={1}
            value={index}
            aria-valuetext={moment(index) + ' · ' + labels[metric] + ' ' + value}
            onChange={(event) => setHighlight(event.currentTarget.valueAsNumber)}
          />
          <div className="trend-bounds">
            <span>{formatTime(start, lang)}</span>
            <span>{formatTime(end, lang)}</span>
          </div>
        </>
      )}
      <p className="monitor-caption" id={id}>
        {t(
          '每段取有效样本均值，空白表示未采集。',
          'Intervals show sample means. Gaps indicate missing readings.',
        )}
      </p>
      {points.some((p) => p !== null) && (
        <details className="trend-observations">
          <summary>{t('查看各时段读数', 'View readings by interval')}</summary>
          <div role="region" tabIndex={0} aria-label={t('历史读数', 'Recorded readings')}>
            <table>
              <caption className="sr-only">{t('各时段平均值', 'Interval means')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('开始时间', 'From')}</th>
                  <th scope="col">{t('样本', 'Samples')}</th>
                  {metrics.map((m) => (
                    <th key={m} scope="col">
                      {labels[m]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {points.map((p, i) => (
                  <tr key={start + i * step}>
                    <th scope="row">{moment(i)}</th>
                    <td>{p?.samples ?? '—'}</td>
                    {metrics.map((m) => (
                      <td key={m}>{reading(p?.[m])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  )
}
