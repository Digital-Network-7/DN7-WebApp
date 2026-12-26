import { useState } from 'react'
import { useLocale } from '../../ui/locale'
import { ruleSchema, sameRule, type Report, type Rule } from './model'

export type Edit = 'enable' | 'thresholds' | 'disable'

export function PolicyEditor({
  mode,
  report,
  busy,
  onSave,
  cancel,
}: {
  mode: Edit
  report: Report
  busy: boolean
  onSave: (rule: Rule) => void
  cancel: () => void
}) {
  const { t } = useLocale()
  const { policy } = report
  const stop = mode === 'disable'
  const [consent, setConsent] = useState(false)
  const [draft, setDraft] = useState({
    cpu_percent: String(policy.cpu_percent),
    memory_percent: String(policy.memory_percent),
    disk_percent: String(policy.disk_percent),
  })
  const next = ruleSchema.safeParse({
    enabled: !stop,
    cpu_percent: Number(draft.cpu_percent),
    memory_percent: Number(draft.memory_percent),
    disk_percent: Number(draft.disk_percent),
  })
  const valid =
    consent && next.success && !sameRule(next.data, policy) && (mode !== 'enable' || report.capable)
  const title = {
    enable: t('开启历史与告警', 'Enable history and alerts'),
    thresholds: t('调整告警阈值', 'Edit alert thresholds'),
    disable: t('停止记录', 'Stop recording'),
  }[mode]
  const inputs = [
    ['cpu_percent', 'CPU'],
    ['memory_percent', t('内存', 'Memory')],
    ['disk_percent', t('磁盘', 'Disk')],
  ] as const
  return (
    <form
      className="monitor-editor"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && valid) onSave(next.data)
      }}
    >
      <h3>{title}</h3>
      {stop ? (
        <p>
          {t(
            '停止新增历史并结束当前告警。已记录的数据将在各自满七天后到期，实时采样仍由设备控制。',
            'Stop new records and close active alerts. Existing data expires after seven days. The Agent still controls live sampling.',
          )}
        </p>
      ) : (
        <>
          <p>
            {mode === 'enable'
              ? t(
                  '此安装的 CPU、内存、根磁盘及网络统计将保存在 DN7 Server。样本和已结束的告警保留七天。',
                  'DN7 Server will store CPU, memory, root disk and network statistics for this installation. Samples and closed alerts expire after seven days.',
                )
              : t(
                  '更新规则会结束当前资源告警，并按新阈值重新判断。',
                  'Changing rules closes active resource alerts. New thresholds apply to subsequent readings.',
                )}
          </p>
          <div className="monitor-limits">
            {inputs.map(([key, label]) => (
              <label key={key}>
                {label} (%)
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  required
                  value={draft[key]}
                  inputMode="numeric"
                  disabled={busy}
                  onChange={(e) => setDraft({ ...draft, [key]: e.currentTarget.value })}
                />
              </label>
            ))}
          </div>
          <p>
            {t(
              '连续三次达到阈值告警，连续两次低于阈值恢复。90 秒无心跳或无采样将单独告警。',
              'Alerts open after three readings at or above the threshold and resolve after two below it. Missing heartbeats or samples trigger separate alerts after 90 seconds.',
            )}
          </p>
        </>
      )}
      <label className="monitor-consent">
        <input
          type="checkbox"
          required
          checked={consent}
          disabled={busy}
          onChange={(e) => setConsent(e.currentTarget.checked)}
        />
        {mode === 'enable'
          ? t('同意为此安装保存历史并启用告警', 'Allow history and alerts for this installation')
          : stop
            ? t('确认停止记录并结束告警', 'Confirm stopping records and closing alerts')
            : t('确认应用新阈值', 'Confirm the new thresholds')}
      </label>
      <div className="inline">
        <button className="primary" type="submit" disabled={busy || !valid}>
          {stop ? t('确认停止', 'Confirm stop') : t('保存设置', 'Save settings')}
        </button>
        <button className="secondary" type="button" disabled={busy} onClick={cancel}>
          {t('取消', 'Cancel')}
        </button>
      </div>
    </form>
  )
}
