import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, History as HistoryIcon } from 'lucide-react'
import { ApiProblem, usageHistory } from '../api/client'
import type { Session } from '../api/models'
import { describe } from '../api/problems'
import { Busy, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import { Bytes } from './Usage'
import { utc, type Membership } from './membership'
import {
  peakTraffic,
  traffic,
  type HistoricalUsage,
  type MonthlyReading,
  type WindowSize,
} from './history'
import './history.css'

function MonthDetails({ reading }: { reading: MonthlyReading }) {
  const { t } = useLocale()
  const data = [
    [t('已确认上传', 'Confirmed upload'), reading.uploaded_bytes],
    [t('已确认下载', 'Confirmed download'), reading.downloaded_bytes],
    [t('已确认高速流量', 'Confirmed high-speed'), reading.high_speed_bytes],
    [t('预留与待核实', 'Reserved and pending'), reading.reserved_bytes],
    [t('其中冻结', 'Of which frozen'), reading.frozen_bytes],
  ]
  return (
    <div className="history-facts">
      <dl>
        {data.map(([label, count]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{count} B</dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        {t(
          '冻结流量已包含在预留中，等待进一步核实。两者均未计入已确认用量。',
          'Frozen bytes are part of reservations awaiting verification. Neither is counted as confirmed usage.',
        )}
      </p>
    </div>
  )
}

function Months({ report }: { report: HistoricalUsage }) {
  const { t } = useLocale()
  const peak = peakTraffic(report)
  return (
    <>
      {!report.metering_enabled && (
        <p className="history-note">
          {t(
            '当前已停用计量。仍可查阅已有记录。',
            'Metering is currently off. Existing records remain available.',
          )}
        </p>
      )}
      {report.as_of === null ? (
        <p className="hint">
          {t(
            '暂时无法确认统计月份，请稍后刷新。',
            'The reporting month is unavailable. Refresh later.',
          )}
        </p>
      ) : (
        <>
          <p className="hint">
            {t(
              '按 UTC 自然月统计。横条按已确认的上传和下载总量对比，最长一条表示所选月份中的最高值。',
              'UTC calendar months. Bars compare confirmed upload plus download. The longest bar marks the highest total shown.',
            )}
          </p>
          <ol className="history-list">
            {report.periods.map(({ starts_at, usage }) => {
              const month = utc(starts_at).slice(0, 7)
              if (!usage)
                return (
                  <li key={month} className="history-missing">
                    <time dateTime={month}>{month}</time>
                    <span>{t('暂无记录', 'No records')}</span>
                  </li>
                )
              const total = traffic(usage)
              const fraction = peak === 0n ? 0 : Number((total * 100000n) / peak) / 1000
              return (
                <li key={month}>
                  <details>
                    <summary>
                      <time dateTime={month}>{month}</time>
                      <svg
                        className="history-bar"
                        aria-hidden="true"
                        viewBox="0 0 100 8"
                        preserveAspectRatio="none"
                      >
                        <rect width={fraction} height="8" fill="currentColor" />
                      </svg>
                      <Bytes amount={total.toString()} />
                      <ChevronDown size={14} aria-hidden="true" />
                    </summary>
                    <MonthDetails reading={usage} />
                  </details>
                </li>
              )
            })}
          </ol>
          <p className="hint">
            {t('历史快照 ', 'History as of ')}
            {utc(report.as_of)}
          </p>
        </>
      )}
    </>
  )
}

interface Props {
  session: Session
  snapshot: Membership
  signOut: (expired: boolean) => void
  recheck: () => void
}

function matchesPeriod(snapshot: Membership, report: HistoricalUsage) {
  const first = report.periods[0]
  return !snapshot.period || !first || snapshot.period.starts_at === first.starts_at
}

function Report({ session, snapshot, signOut, recheck }: Props) {
  const { t } = useLocale()
  const checked = useRef(false)
  const [limit, setLimit] = useState<WindowSize>(6)
  const [report, setReport] = useState<HistoricalUsage>()
  const [failed, setFailed] = useState<unknown>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    setFailed(undefined)
    usageHistory(session, limit, request.signal)
      .then((data) => {
        if (request.signal.aborted) return
        if (!matchesPeriod(snapshot, data)) {
          // The history request can cross midnight independently of the
          // account panel. Recheck a newer month once, even on a skewed clock.
          if (!checked.current && data.periods[0]!.starts_at > snapshot.period!.starts_at) {
            checked.current = true
            setReport(undefined)
            recheck()
            return
          }
          throw new ApiProblem('period_mismatch')
        }
        checked.current = false
        setReport(data)
      })
      .catch((error) => {
        if (request.signal.aborted) return
        setReport(undefined)
        if (error instanceof ApiProblem && error.isExpired) signOut(true)
        else setFailed(error)
      })
    return () => request.abort()
  }, [session, snapshot, signOut, limit, attempt, recheck])
  const failedRequest = Boolean(failed)
  return (
    <>
      <div className="history-periods" role="group" aria-label={t('历史范围', 'History range')}>
        {([6, 12] as const).map((n) => (
          <button
            key={n}
            aria-pressed={limit === n}
            onClick={() => {
              if (n !== limit) {
                setReport(undefined)
                setLimit(n)
              }
            }}
          >
            {t('近 ' + n + ' 个月', 'Last ' + n + ' months')}
          </button>
        ))}
      </div>
      {failedRequest ? (
        <Problem>
          {failed instanceof ApiProblem && failed.status === 404
            ? t('此服务暂未提供用量历史。', 'This server does not offer usage history.')
            : failed instanceof ApiProblem && failed.code === 'period_mismatch'
              ? t('统计月份不一致，请稍后重试。', 'The reporting months differ. Try again later.')
              : describe(failed, t)}
          <button
            className="history-retry"
            onClick={() => {
              checked.current = false
              setAttempt((n) => n + 1)
            }}
          >
            {t('重试查询', 'Retry history')}
          </button>
        </Problem>
      ) : report && matchesPeriod(snapshot, report) ? (
        <Months report={report} />
      ) : (
        <p className="hint" role="status">
          <Busy />
          {t('正在读取用量…', 'Loading usage…')}
        </p>
      )}
    </>
  )
}

export function History(props: Props) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const id = useId()
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) setOpen(false)
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])
  return (
    <section className="account-history">
      <h3>
        <button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <HistoryIcon size={16} aria-hidden="true" />
          {t('历史用量', 'Usage history')}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </h3>
      <div className="history-body" hidden={!open} id={id}>
        {open && <Report {...props} />}
      </div>
    </section>
  )
}
