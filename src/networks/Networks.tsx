import { useState } from 'react'
import { Requests } from './DeviceRequests'
import { RefreshCw } from 'lucide-react'
import { type Session, type SignOut } from '../api/models'
import { ApiProblem } from '../api/client'
import { describe } from '../api/problems'
import { Busy, IconButton, Dialog, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { Content } from './Content'
import { useNetworks } from './useNetworks'
import './networks.css'

function explain(error: unknown, t: Translate) {
  if (error instanceof ApiProblem) {
    if (error.status === 412)
      return t(
        '私网或会员信息已变化。请刷新后重新核对。',
        'Networks or membership have changed. Refresh to review.',
      )
    if (error.code === 'network_region')
      return t(
        '当前方案不支持这个分区。请刷新。',
        'This region is unavailable on your plan. Refresh to review.',
      )
    if (error.code === 'network_limit')
      return t('私网名额已满。请刷新后核对。', 'No slots remain. Refresh to review.')
    if (error.code === 'network_name_taken')
      return t('已存在同名私网，请更换名称。', 'A network already has that name.')
  }
  return describe(error, t)
}

type Props = {
  session: Session
  dismiss: () => void
  signOut: SignOut
}
export default function Networks(props: Props) {
  const [selected, select] = useState<string>()
  return selected ? (
    <Requests {...props} id={selected} back={() => select(undefined)} />
  ) : (
    <Overview {...props} devices={select} />
  )
}
function Overview({
  session,
  dismiss,
  signOut,
  devices,
}: Props & { devices: (id: string) => void }) {
  const { t } = useLocale()
  const { busy, data, error, saved, run } = useNetworks(session, signOut)
  return (
    <Dialog
      title={t('私有网络', 'Private networks')}
      className="net-dialog"
      dismiss={dismiss}
      locked={busy === 'write'}
      focusInput={false}
    >
      <div className="net-content">
        <div className="net-toolbar">
          <span role="status">
            {busy ? (
              <>
                <Busy />
                {busy === 'read'
                  ? t('正在获取配置', 'Loading configurations')
                  : t('正在保存', 'Saving')}
              </>
            ) : saved ? (
              {
                create: t('已创建私网配置', 'Network created'),
                order: t('已更新保留顺序', 'Retention order saved'),
                remove: t('已删除私网配置', 'Network deleted'),
              }[saved]
            ) : (
              t('Agent · 私网配置', 'Agent · Network settings')
            )}
          </span>
          <IconButton
            label={t('刷新私网', 'Refresh networks')}
            action={() => run()}
            disabled={!!busy}
          >
            <RefreshCw size={16} />
          </IconButton>
        </div>
        {error !== undefined && <Problem>{explain(error, t)}</Problem>}
        {data ? (
          <fieldset disabled={!!busy} key={data.revision} className="net-editor">
            <Content
              data={data}
              devices={devices}
              save={(change) => run({ before: data, change })}
            />
          </fieldset>
        ) : (
          !busy && (
            <button className="secondary" onClick={() => run()}>
              {t('重新获取配置', 'Reload configurations')}
            </button>
          )
        )}
      </div>
    </Dialog>
  )
}
