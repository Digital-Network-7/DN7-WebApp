import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  Copy,
  FolderOpen,
  KeyRound,
  Pencil,
  Server,
  SquareTerminal,
  Trash2,
} from 'lucide-react'
import type { Catalog } from '../api/models'
import { IconButton } from '../ui/common'
import { useLocale } from '../ui/locale'
import { endpoint, kindLabel, type DialogState, type Selection } from './util'

function CopyValue({ value }: { value: string }) {
  const { t } = useLocale()
  const [status, setStatus] = useState<'ok' | 'denied' | null>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('ok')
    } catch {
      setStatus('denied')
    }
  }
  return (
    <div className="inline">
      <code>{value}</code>
      <IconButton label={t('复制地址', 'Copy address')} action={copy}>
        {status === 'ok' ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
      {status && (
        <span role="status" className={status === 'ok' ? 'sr-only' : 'invalid'}>
          {status === 'ok' ? t('已复制', 'Copied') : t('请手动复制', 'Copy manually')}
        </span>
      )}
    </div>
  )
}
function Entry({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

interface Props {
  hostKey?: ReactNode
  openTerminal?: () => void
  openFiles?: () => void
  target: Selection
  catalog: Catalog
  show: (state: DialogState) => void
  navigate: (selection: Selection) => void
}
export function Details({
  target,
  catalog,
  show,
  navigate,
  openTerminal,
  openFiles,
  hostKey,
}: Props) {
  const { t } = useLocale()
  const device = target.kind === 'devices' ? target.item : null
  const selected = target.kind === 'identities' ? target.item : null
  const identity = catalog.identities.find((i) => i.id === device?.identity_id)
  const linked = selected ? catalog.devices.filter((d) => d.identity_id === selected.id) : []
  return (
    <div className="detail-scroll">
      <div className="detail">
        <div className="entity-header">
          <div className={'entity-icon ' + (selected ? 'identity' : '')}>
            {device ? <Server size={23} /> : <KeyRound size={23} />}
          </div>
          <div className="entity-heading">
            <h1>{target.item.name}</h1>
            {device ? (
              <div className="muted inline">
                <FolderOpen size={14} />
                {device.group || t('未分组', 'Ungrouped')}
              </div>
            ) : (
              <span className="muted">{t('SSH 身份', 'SSH identity')}</span>
            )}
          </div>
          {device && openTerminal && (
            <button className="primary" onClick={openTerminal}>
              <SquareTerminal size={16} />
              {t('连接', 'Connect')}
            </button>
          )}
          {device && openFiles && (
            <button className="secondary" onClick={openFiles}>
              <FolderOpen size={15} />
              SFTP
            </button>
          )}
          <button
            className="secondary"
            onClick={() => {
              if (device) show({ action: 'save-device', item: device })
              if (selected) show({ action: 'save-identity', item: selected })
            }}
          >
            <Pencil size={15} />
            {t('编辑', 'Edit')}
          </button>
          <IconButton
            label={device ? t('删除设备', 'Delete device') : t('删除身份', 'Delete identity')}
            action={() => show({ action: 'delete', target })}
            className="delete"
          >
            <Trash2 size={17} />
          </IconButton>
        </div>

        {device && hostKey}
        {device ? (
          <section className="detail-block">
            <h2>
              <SquareTerminal size={16} />
              {t('连接信息', 'Connection')}
            </h2>
            <dl>
              <Entry label={t('协议', 'Protocol')}>
                <span className="badge">SSH</span>
              </Entry>
              <Entry label={t('主机与端口', 'Host and port')}>
                <CopyValue key={endpoint(device)} value={endpoint(device)} />
              </Entry>
              <Entry label={t('SSH 身份', 'SSH identity')}>
                {identity ? (
                  <button
                    className="link"
                    onClick={() => navigate({ kind: 'identities', item: identity })}
                  >
                    {identity.name}
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    className="link"
                    onClick={() => show({ action: 'save-device', item: device })}
                  >
                    {t('关联身份', 'Link an identity')}
                    <ArrowRight size={15} />
                  </button>
                )}
              </Entry>
              {identity && (
                <>
                  <Entry label={t('用户名', 'Username')}>
                    <code>{identity.username}</code>
                  </Entry>
                  <Entry label={t('认证方式', 'Authentication')}>
                    {kindLabel(identity.kind, t)}
                  </Entry>
                </>
              )}
              <Entry label={t('标签', 'Tags')}>
                {device.tags.length ? (
                  <span className="chips">
                    {device.tags.map((tag) => (
                      <span key={tag} className="chip">
                        {tag}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="muted">{t('无标签', 'No tags')}</span>
                )}
              </Entry>
            </dl>
          </section>
        ) : (
          selected && (
            <>
              <section className="detail-block">
                <h2>
                  <KeyRound size={16} />
                  {t('身份信息', 'Identity')}
                </h2>
                <dl>
                  <Entry label={t('用户名', 'Username')}>
                    <code>{selected.username}</code>
                  </Entry>
                  <Entry label={t('认证方式', 'Authentication')}>
                    {kindLabel(selected.kind, t)}
                  </Entry>
                </dl>
                <p className="hint">
                  {t(
                    '身份记录仅包含登录信息描述，未保存密码或私钥。',
                    'This profile contains metadata only. No password or private key is stored.',
                  )}
                </p>
              </section>
              <section className="detail-block">
                <h2>
                  <Server size={16} />
                  {t('关联设备', 'Linked devices')} <span className="count">{linked.length}</span>
                </h2>
                {linked.length === 0 ? (
                  <p className="hint">
                    {t(
                      '编辑设备即可将它与此身份关联。',
                      'Edit a device to link it to this identity.',
                    )}
                  </p>
                ) : (
                  linked.map((item) => (
                    <button
                      className="row-link"
                      key={item.id}
                      onClick={() => navigate({ kind: 'devices', item })}
                    >
                      <span>{item.name}</span>
                      <code>{endpoint(item)}</code>
                      <ArrowRight size={15} />
                    </button>
                  ))
                )}
              </section>
            </>
          )
        )}
      </div>
    </div>
  )
}
