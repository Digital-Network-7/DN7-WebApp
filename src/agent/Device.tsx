import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderOpen,
  HardDrive,
  MemoryStick,
  Monitor,
  Radio,
  RefreshCw,
  Unlink,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useLocale } from '../ui/locale'
import { IconButton } from '../ui/common'
import { basisPoints, bytes, rate } from './values'
import { standbyStatus, type StandbyList, type Metrics } from './wire'
import type { ListedAgent } from './useAgents'
import type { AgentAction } from './Pair'
import type { Session, SignOut } from '../api/models'
import { Monitoring } from './monitor/Monitoring'
import './agent.css'

function Presence({
  item,
  stale,
  compact = false,
}: {
  item: ListedAgent
  stale: boolean
  compact?: boolean
}) {
  const { t } = useLocale()
  const state = stale
    ? t('状态未知', 'Unknown')
    : item.verifying
      ? t('核对中', 'Checking')
      : item.online
        ? t('在线', 'Online')
        : t('离线', 'Offline')
  return (
    <span className={'presence' + (item.online && !stale ? ' online' : '')}>
      <i aria-hidden="true" />
      <span className={compact ? 'sr-only' : undefined}>{state}</span>
      {compact && 'Agent'}
    </span>
  )
}

export function AgentRows({
  items,
  active,
  filtering,
  open,
  stale,
}: {
  items: ListedAgent[]
  active?: string
  filtering: boolean
  open: (id: string) => void
  stale: boolean
}) {
  const { t } = useLocale()
  const [collapsed, setCollapsed] = useState(false)
  const expanded = filtering || !collapsed
  if (!items.length) return null
  return (
    <div className="device-group">
      <button
        className="branch"
        disabled={filtering}
        aria-expanded={expanded}
        onClick={() => setCollapsed(!collapsed)}
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <FolderOpen size={16} />
        <span className="node-label">{t('Agent 设备', 'Agent devices')}</span>
        <small>{items.length}</small>
      </button>
      {expanded &&
        items.map((item) => (
          <button
            className="node"
            key={item.device_id}
            onClick={() => open(item.device_id)}
            aria-current={active === item.device_id ? 'true' : undefined}
            title={item.device_id}
          >
            <Monitor size={16} />
            <bdi className="node-label">{item.device_name}</bdi>
            <Presence item={item} stale={stale} compact />
          </button>
        ))}
    </div>
  )
}

function Resource({
  icon,
  name,
  value,
  details,
}: {
  icon: ReactNode
  name: string
  value?: number
  details?: string
}) {
  const { t } = useLocale()
  return (
    <div className="resource">
      <div>
        {icon}
        {name}
        <b>{value === undefined ? t('暂无数据', 'Unavailable') : String(value / 100) + '%'}</b>
      </div>
      {value !== undefined && (
        <meter
          min={0}
          max={10000}
          value={value}
          aria-label={name}
          aria-valuetext={String(value / 100) + '%'}
        />
      )}
      {details && <small>{details}</small>}
    </div>
  )
}

function Resources({ data }: { data: Metrics }) {
  const { t } = useLocale()
  const { memory, network, root_filesystem: disk } = data
  const used = BigInt(memory.total_bytes) - BigInt(memory.available_bytes)
  return (
    <>
      <div className="resource-grid">
        <Resource name="CPU" icon={<Cpu size={16} />} value={data.cpu_busy_bp} />
        <Resource
          name={t('内存', 'Memory')}
          icon={<MemoryStick size={16} />}
          value={basisPoints(used, memory.total_bytes)}
          details={bytes(used) + ' / ' + bytes(memory.total_bytes)}
        />
        <Resource
          name={t('根目录', 'Root filesystem')}
          icon={<HardDrive size={16} />}
          value={basisPoints(BigInt(disk.used_bytes), disk.total_bytes)}
          details={bytes(disk.used_bytes) + ' / ' + bytes(disk.total_bytes)}
        />
        <div className="resource network">
          <div>
            <Radio size={16} />
            {t('网络', 'Network')}
          </div>
          <small>
            {t('接收', 'In')}
            <b>{rate(network.receive_bps)}</b>
          </small>
          <small>
            {t('发送', 'Out')}
            <b>{rate(network.send_bps)}</b>
          </small>
        </div>
      </div>
      <p className="hint">
        {t('采样间隔 ', 'Sample interval ')}
        {data.elapsed_ms / 1000}
        {t(' 秒。网络速率只反映设备活动。', ' s. Network rates reflect device activity only.')}
      </p>
    </>
  )
}

export function AgentDetails({
  session,
  signOut,
  item,
  show,
  stale: unavailable,
  enabled,
  standby,
}: {
  session: Session
  signOut: SignOut
  standby?: StandbyList
  item: ListedAgent
  show: (action: AgentAction) => void
  stale: boolean
  enabled: boolean
}) {
  const { t } = useLocale()
  const stale = unavailable || !!item.verifying
  const ready = stale || !enabled ? undefined : standbyStatus(item, standby)
  return (
    <div className="detail-scroll">
      <div className="detail">
        <div className="entity-header">
          <div className="entity-icon identity">
            <Monitor size={23} />
          </div>
          <div className="entity-heading">
            <h1>
              <bdi>{item.device_name}</bdi>
            </h1>
            <Presence item={item} stale={unavailable} />
          </div>
          {enabled && (
            <button
              className="secondary"
              disabled={stale}
              onClick={() => show({ kind: 'replace', item })}
            >
              <RefreshCw size={14} />
              {t('更换安装', 'Replace')}
            </button>
          )}
          <IconButton
            label={t('撤销绑定', 'Revoke binding')}
            disabled={stale}
            className="delete"
            action={() => show({ kind: 'revoke', item })}
          >
            <Unlink size={17} />
          </IconButton>
        </div>
        <div className="agent-state">
          <span>{t('已绑定', 'Paired')}</span>
          <span role="status" className={'agent-standby' + (ready ? ' ready' : '')}>
            <Radio size={15} aria-hidden="true" />
            {ready === undefined
              ? t('待命状态不可用', 'Standby unavailable')
              : ready
                ? t('待命已确认', 'Standby confirmed')
                : t('未待命', 'Not on standby')}
          </span>
        </div>
        <section className="detail-block">
          <h2>
            <Activity size={16} />
            {t('资源监控', 'Resource usage')}
          </h2>
          {!stale && item.online && item.metrics ? (
            <Resources data={item.metrics} />
          ) : (
            <p className="hint">
              {unavailable
                ? t('无法确认最新状态，请刷新列表。', 'Refresh to check the latest status.')
                : item.verifying
                  ? t('正在核对新安装的状态…', 'Checking the new installation…')
                  : item.online
                    ? t('未收到资源指标。', 'No metrics reported.')
                    : t(
                        '设备离线，等待 Agent 重新连接。',
                        'Offline. Waiting for the Agent to reconnect.',
                      )}
            </p>
          )}
        </section>
        <Monitoring
          key={item.agent_id}
          binding={item}
          session={session}
          signOut={signOut}
          stale={stale}
        />
        <section className="detail-block">
          <h2>
            <Radio size={16} />
            DN7 Agent
          </h2>
          <dl>
            <div>
              <dt>{t('设备 ID', 'Device ID')}</dt>
              <dd>
                <code>{item.device_id}</code>
              </dd>
            </div>
            <div>
              <dt>{t('安装 ID', 'Agent ID')}</dt>
              <dd>
                <code>{item.agent_id}</code>
              </dd>
            </div>
          </dl>
          <p className="hint">
            {t(
              'Agent 待命仅表示通道已准备好。SSH 和文件访问需要另行授权。',
              'Standby confirms a channel is ready. SSH and files require separate authorization.',
            )}
          </p>
        </section>
      </div>
    </div>
  )
}
