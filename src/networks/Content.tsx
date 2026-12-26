import {
  ArrowDown,
  ArrowUp,
  Globe2,
  MapPin,
  Network as Nodes,
  Plus,
  Trash2,
  ListOrdered,
} from 'lucide-react'
import { useState } from 'react'
import { IconButton } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import {
  labelValid,
  ordered,
  preferences,
  preview,
  type Network,
  type Status,
  type Inventory,
  type Region,
  type Change,
} from './model'

type Mode =
  | { kind: 'home' }
  | { kind: 'new' }
  | { kind: 'order'; ids: string[] }
  | { kind: 'remove'; target: Network }
function state(s: Status, t: Translate) {
  switch (s) {
    case 'eligible':
      return t('已保留', 'Retained')
    case 'frozen_region':
      return t('分区冻结', 'Frozen by region')
    case 'frozen_limit':
      return t('超额冻结', 'Frozen by limit')
  }
}
const regionName = (r: Region, t: Translate) =>
  r === 'mainland' ? t('中国大陆', 'Mainland China') : t('境外', 'Overseas')
function NewNetwork({
  free,
  back,
  save,
}: {
  free: boolean
  back: () => void
  save: (change: Change) => void
}) {
  const { t } = useLocale()
  const [region, setRegion] = useState<Region>('mainland')
  const [name, setName] = useState('')
  return (
    <form
      className="net-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (labelValid(name)) save({ kind: 'create', name, region })
      }}
    >
      <label>
        {t('私网名称', 'Network name')}
        <input
          value={name}
          placeholder={t('例如，办公室', 'For example, Office')}
          autoComplete="off"
          required
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {name && !labelValid(name) && (
        <small role="alert" className="invalid">
          {t('请输入 1 至 48 个有效字符。', 'Enter 1–48 valid characters.')}
        </small>
      )}
      <fieldset className="net-regions">
        <legend>{t('选择分区', 'Choose a region')}</legend>
        {(['mainland', 'overseas'] as const).map((r) => {
          const Icon = r === 'mainland' ? MapPin : Globe2
          const disabled = r === 'overseas' && free
          return (
            <label key={r} data-checked={region === r}>
              <input
                type="radio"
                checked={region === r}
                onChange={() => setRegion(r)}
                disabled={disabled}
                name="region"
              />
              <Icon size={17} />
              <span>
                {regionName(r, t)}
                <small>
                  {disabled
                    ? t('需升级至 Pro 或 Ultra', 'Requires Pro or Ultra')
                    : r === 'overseas'
                      ? t('含港澳台', 'Including Hong Kong, Macao and Taiwan')
                      : t('仅限大陆出口', 'Mainland egress only')}
                </small>
              </span>
            </label>
          )
        })}
      </fieldset>
      <p className="hint">
        {t(
          '创建后分区固定。只有经核验、与私网同区的 Agent 设备才能加入。',
          'The region is permanent. Only verified Agent devices in this region can join.',
        )}
      </p>
      <div className="net-actions">
        <button className="secondary" type="button" onClick={back}>
          {t('取消', 'Cancel')}
        </button>
        <button type="submit" className="primary" disabled={!labelValid(name)}>
          {t('确认创建', 'Create network')}
        </button>
      </div>
    </form>
  )
}

function Rows({
  data,
  mode,
  setMode,
  devices,
}: {
  data: Inventory
  devices: (id: string) => void
  mode: Mode
  setMode: (mode: Mode) => void
}) {
  const { t } = useLocale()
  const ids = mode.kind === 'order' ? mode.ids : preferences(data.items)
  const rows = ordered(data.items, ids)
  const next = preview(rows, ids, data.plan)
  const later = preview(rows, ids, 'free')
  function move(index: number, to: number) {
    const order = rows.map((n) => n.id)
    order.splice(to, 0, order.splice(index, 1)[0]!)
    setMode({ kind: 'order', ids: order })
  }
  if (!rows.length)
    return (
      <div className="net-blank">
        <Nodes size={31} />
        <strong>{t('还没有私网', 'No private networks yet')}</strong>
        <span>
          {t(
            '从一个固定分区开始，每个私网的设备数不限。',
            'Choose a region to get started. Each network can have unlimited devices.',
          )}
        </span>
      </div>
    )
  return (
    <ol className="net-list" aria-live={mode.kind === 'order' ? 'polite' : undefined}>
      {rows.map((item, i) => {
        const current = next.get(item.id)!
        const future = later.get(item.id)!
        return (
          <li key={item.id}>
            <span className="net-rank">{i + 1}</span>
            <div className="net-name">
              <strong>
                <bdi>{item.name}</bdi>
              </strong>
              <span>
                {regionName(item.region, t)}
                <span className="net-dot">·</span>
                <span className={current === 'eligible' ? 'net-valid' : 'net-alert'}>
                  {state(current, t)}
                </span>
              </span>
              {current !== item.state && (
                <small className="net-alert">
                  {t('保存后立即变更', 'Changes immediately on save')}
                </small>
              )}
              {data.ends_at && (current === 'eligible' || future !== current) && (
                <small>
                  {t('到期后', 'At expiry')} ·{' '}
                  {future !== 'eligible'
                    ? state(future, t)
                    : current === 'eligible'
                      ? t('继续保留', 'Keep')
                      : t('解除冻结', 'Unfreeze')}
                </small>
              )}
            </div>
            {mode.kind === 'order' ? (
              <div className="net-movers">
                <IconButton
                  label={t('上移 ', 'Move up ') + item.name}
                  action={() => move(i, i - 1)}
                  disabled={!i}
                >
                  <ArrowUp size={16} />
                </IconButton>
                <IconButton
                  label={t('下移 ', 'Move down ') + item.name}
                  action={() => move(i, i + 1)}
                  disabled={i === rows.length - 1}
                >
                  <ArrowDown size={16} />
                </IconButton>
              </div>
            ) : (
              <div className="net-movers">
                <button
                  type="button"
                  className="link net-device-link"
                  aria-label={t('设备申请 ', 'Device requests for ') + item.name}
                  onClick={() => devices(item.id)}
                >
                  {t('设备申请', 'Requests')}
                </button>
                <IconButton
                  label={t('删除 ', 'Delete ') + item.name}
                  action={() => setMode({ kind: 'remove', target: item })}
                >
                  <Trash2 size={16} />
                </IconButton>
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function Content({
  data,
  save,
  devices,
}: {
  data: Inventory
  save: (change: Change) => void
  devices: (id: string) => void
}) {
  const { t, lang } = useLocale()
  const [mode, setMode] = useState<Mode>({ kind: 'home' })
  const back = () => setMode({ kind: 'home' })
  const used = data.limit - data.remaining
  const free = data.plan === 'free'
  const expires =
    data.ends_at &&
    new Date(data.ends_at * 1000).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <>
      <div className="net-balance">
        <div>
          <strong>{{ free: 'Free', pro: 'Pro', ultra: 'Ultra' }[data.plan]}</strong>
          <small>{t('每网设备数不限', 'Unlimited devices per network')}</small>
        </div>
        <div className="net-count">
          <span>{t('已用名额', 'Slots used')}</span>
          <b>
            {used} / {data.limit}
          </b>
        </div>
      </div>
      {mode.kind === 'home' && expires && (
        <p className={data.notice_days ? 'net-notice' : 'hint'}>
          {data.notice_days && (
            <strong>
              {t(
                '会员将在 ' + data.notice_days + ' 天内到期。',
                data.notice_days === 1
                  ? 'Plan expires within one day.'
                  : 'Plan expires within ' + data.notice_days + ' days.',
              )}
            </strong>
          )}
          {t('到期时间 ', 'Expiry ')}
          {expires}
          {data.notice_days && (
            <span>
              {t(
                '请核对到期后的状态变化，必要时调整保留顺序。',
                'Review changes at expiry and adjust the retention order if needed.',
              )}
            </span>
          )}
        </p>
      )}
      {mode.kind === 'home' && (
        <p className="hint">
          {t(
            '可保存配置和设备申请，尚未开放私网互通。',
            'Save configurations and device requests. Network traffic is not enabled yet.',
          )}
        </p>
      )}
      {mode.kind === 'new' ? (
        <NewNetwork free={free} save={save} back={back} />
      ) : mode.kind === 'remove' ? (
        <>
          <p className="net-confirm">
            {t('确定删除私网 ', 'Delete private network ')}
            <strong>
              <bdi>{mode.target.name}</bdi>
            </strong>
            {t(
              '？删除后配置无法恢复，空出的名额按保留顺序分配。',
              '? This permanently removes its configuration. Any released slot goes to the next eligible network.',
            )}
          </p>
          <div className="net-actions">
            <button className="secondary" onClick={back}>
              {t('取消', 'Cancel')}
            </button>
            <button className="danger" onClick={() => save({ kind: 'remove', id: mode.target.id })}>
              {t('确认删除', 'Confirm deletion')}
            </button>
          </div>
        </>
      ) : (
        <>
          {mode.kind === 'order' && (
            <p className="hint">
              {t(
                '先核验分区，再按从上到下的顺序保留。下方预览保存后的状态，冻结的配置仍会保留。',
                'Eligible regions come first, followed by the order below. This previews the saved state. Frozen configurations are retained.',
              )}
            </p>
          )}
          <Rows data={data} mode={mode} setMode={setMode} devices={devices} />
          {mode.kind === 'order' ? (
            <div className="net-actions">
              <button className="link" onClick={() => setMode({ kind: 'order', ids: [] })}>
                {t('恢复创建顺序', 'Use creation order')}
              </button>
              <span className="space" />
              <button className="secondary" onClick={back}>
                {t('取消', 'Cancel')}
              </button>
              <button
                className="primary"
                disabled={mode.ids.join() === preferences(data.items).join()}
                onClick={() => save({ kind: 'order', ids: mode.ids })}
              >
                {t('保存顺序', 'Save order')}
              </button>
            </div>
          ) : (
            <div className="net-actions">
              {data.items.length > 1 && (
                <button
                  className="secondary"
                  onClick={() => setMode({ kind: 'order', ids: preferences(data.items) })}
                >
                  <ListOrdered size={16} />
                  {t('调整保留顺序', 'Retention order')}
                </button>
              )}
              <button
                className="primary"
                disabled={!data.remaining}
                onClick={() => setMode({ kind: 'new' })}
              >
                <Plus size={16} />
                {t('新建私网', 'New network')}
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
}
