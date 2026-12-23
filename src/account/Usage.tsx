import { ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, Clock3 } from 'lucide-react'
import { useLocale } from '../ui/locale'
import { size } from '../ui/units'
import { consumed, utc, type Membership, type Tier } from './membership'

export function Bytes({ amount }: { amount: string }) {
  return (
    <data value={amount} title={amount + ' B'}>
      {size(BigInt(amount))}
    </data>
  )
}
type Reading = NonNullable<Membership['usage']>

function Ratio({ used, limit }: { used: string; limit: string | null }) {
  const { t } = useLocale()
  const value = consumed(used, limit)
  if (limit === '0')
    return (
      <p className="hint">
        {t(
          '当前方案本期不含高速流量。',
          'The current plan includes no high-speed data this month.',
        )}
      </p>
    )
  if (limit === null || value === undefined) return null
  // A downgrade can put confirmed usage above the current plan. Keep the
  // absolute amount intact even when the meter has reached its display cap.
  const exceeded = BigInt(used) > BigInt(limit)
  const label = exceeded
    ? t('超过当前额度', 'Above current allowance')
    : value === 0 && used !== '0'
      ? '<0.1%'
      : value + '%'
  return (
    <div className="usage-ratio">
      <meter
        min={0}
        max={100}
        value={value}
        aria-label={t('高速流量使用占比', 'High-speed data usage')}
        aria-valuetext={label}
      />
      <span>{label}</span>
    </div>
  )
}
function ExactCounts({ usage }: { usage: Reading }) {
  const { t } = useLocale()
  const row = (name: string, bytes: string) => (
    <li>
      <span>{name}</span>
      <code>{bytes} B</code>
    </li>
  )
  return (
    <details className="usage-exact">
      <summary>{t('精确字节数', 'Exact byte counts')}</summary>
      <ul>
        {row(t('已确认上传', 'Confirmed upload'), usage.uploaded_bytes)}
        {row(t('已确认下载', 'Confirmed download'), usage.downloaded_bytes)}
        {row(t('已确认高速流量', 'Confirmed high-speed'), usage.high_speed_bytes)}
        {row(t('预留与待核实', 'Reserved and pending'), usage.reserved_bytes)}
      </ul>
    </details>
  )
}
function Measured({ usage, limit }: { usage: Reading; limit: string | null }) {
  const { t } = useLocale()
  const held = usage.reserved_bytes !== '0'
  return (
    <div className="usage-data">
      <div className="usage-total">
        <span>{t('已确认高速流量', 'Confirmed high-speed data')}</span>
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
      <Ratio used={usage.high_speed_bytes} limit={limit} />
      <dl>
        <div>
          <dt>
            <ArrowUp size={15} />
            {t('已确认上传', 'Confirmed upload')}
          </dt>
          <dd>
            <Bytes amount={usage.uploaded_bytes} />
          </dd>
        </div>
        <div>
          <dt>
            <ArrowDown size={15} />
            {t('已确认下载', 'Confirmed download')}
          </dt>
          <dd>
            <Bytes amount={usage.downloaded_bytes} />
          </dd>
        </div>
        <div className={'usage-hold' + (held ? ' active' : '')}>
          <dt>
            <Clock3 size={15} />
            {t('预留与待核实', 'Reserved and pending')}
          </dt>
          <dd>
            <Bytes amount={usage.reserved_bytes} />
          </dd>
        </div>
      </dl>
      {held && (
        <p className="hint">
          {t(
            '中继预留可能包含已结束任务中尚未核实的流量。这部分不计入已用量。',
            'Reservations may include unsettled bytes from closed tasks. They are excluded from confirmed usage.',
          )}
        </p>
      )}
      <ExactCounts usage={usage} />
      <p className="hint">
        {t('数据快照 ', 'Snapshot at ')}
        {utc(usage.as_of)}
      </p>
    </div>
  )
}
export function Usage({ data, tier }: { data: Membership; tier: Tier }) {
  const { t } = useLocale()
  const { usage, period } = data
  return (
    <section className="account-usage">
      <div className="account-heading">
        <h3>{t('本期流量', 'Data usage')}</h3>
        {period && (
          <span>
            <CalendarDays size={14} />
            {utc(period.starts_at).slice(0, 7) + ' UTC'}
          </span>
        )}
      </div>
      {usage ? (
        <Measured usage={usage} limit={tier.monthly_high_speed_bytes} />
      ) : (
        <p className="usage-empty">
          <ArrowUpDown size={16} />
          <span>
            {period
              ? t(
                  '暂无已确认的用量数据。计量尚未启用，或本期还没有任务记录。',
                  'No confirmed usage is available. Metering is off or there are no records this month.',
                )
              : t(
                  '暂时无法确认统计月份，用量数据不可用。',
                  'The reporting period and usage are temporarily unavailable.',
                )}
          </span>
        </p>
      )}
    </section>
  )
}
