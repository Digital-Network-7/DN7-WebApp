import { useId, useState } from 'react'
import { Check, Copy, Fingerprint, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Busy, Dialog, IconButton, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { endpoint } from '../workspace/util'
import type { HostKey, Target } from './model'
import type { HostReview } from './useHostKey'
import './policy.css'

function stateName(state: HostKey['state'], t: Translate) {
  switch (state) {
    case 'changed':
      return t('配置已变更', 'Configuration changed')
    case 'pending':
      return t('待核对', 'Review required')
    case 'trusted':
      return t('已信任', 'Trusted')
    case 'revoked':
      return t('已撤回', 'Trust revoked')
  }
}

function Digest({ value, label }: { value: string; label: string }) {
  const { t } = useLocale()
  const [copied, setCopied] = useState<boolean>()
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="key-digest">
      <code dir="ltr">{value}</code>
      <IconButton label={t('复制指纹 · ', 'Copy fingerprint · ') + label} action={copy}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
      {copied !== undefined && (
        <span role="status" className={copied ? 'sr-only' : 'invalid'}>
          {copied
            ? t('已复制指纹', 'Fingerprint copied')
            : t('请选择完整指纹手动复制。', 'Select the entire fingerprint to copy it manually.')}
        </span>
      )}
    </div>
  )
}

function Details({
  target,
  label,
  showBinding,
}: {
  target: Target
  label: string
  showBinding: boolean
}) {
  const { t } = useLocale()
  return (
    <div className="key-material">
      <div className="key-label">
        <strong>{label}</strong>
        <code>{target.algorithm}</code>
      </div>
      <code className="key-host" dir="ltr">
        {endpoint(target)}
      </code>
      <Digest key={target.fingerprint} label={label} value={target.fingerprint} />
      {showBinding && (
        <div className="key-versions">
          <span>
            {t('设备版本 ', 'Device v')}
            {target.device_version} · {t('身份版本 ', 'Identity v')}
            {target.identity_version}
          </span>
          <span className="key-id">
            {t('身份 ID', 'Identity ID')}
            <code dir="ltr">{target.identity_id}</code>
          </span>
        </div>
      )}
    </div>
  )
}

function Compare({ record, full = false }: { record: HostKey; full?: boolean }) {
  const { t } = useLocale()
  const previous = record.previous
  return (
    <div className="key-pair">
      {previous && (
        <Details target={previous} label={t('上次信任', 'Previously trusted')} showBinding />
      )}
      <Details
        target={record.target}
        label={t('当前预配置', 'Current configuration')}
        showBinding={full || !!previous}
      />
    </div>
  )
}

function Instructions({ record }: { record: HostKey }) {
  const { t } = useLocale()
  return (
    <>
      {record.state === 'changed' && (
        <p className="key-warning">
          <ShieldAlert size={18} />
          {t(
            '上次信任的配置已失效。请与管理员确认变更原因，逐项核对后再决定。',
            'Your earlier approval no longer applies. Ask the administrator why the configuration changed and compare both entries.',
          )}
        </p>
      )}
      <p>
        {t(
          '指纹由运维人员预先配置，未实时探测主机。',
          'An operator supplied this fingerprint in advance. DN7 has not probed the host for this review.',
        )}
      </p>
    </>
  )
}

function Decision({ control }: { control: HostReview }) {
  const { t } = useLocale()
  const [checked, setChecked] = useState(false)
  const current = control.snapshot
  if (!current?.key) return null
  const { owner, key } = current
  const revoke = key.state === 'trusted'
  const busy = current.phase === 'writing'
  const dismiss = () => control.review(false)
  const title = revoke
    ? t('撤回主机信任', 'Revoke host trust')
    : t('核对 SSH 主机密钥', 'Review SSH host key')
  return (
    <Dialog
      title={title}
      className={'key-dialog' + (key.previous ? ' compare' : '')}
      focusInput={false}
      dismiss={dismiss}
      locked={busy}
    >
      <div className="key-body">
        <div className="key-intro">
          <strong>
            <bdi>{owner.device.name}</bdi>
          </strong>
          <span>
            <bdi>{owner.identity.name}</bdi> · <bdi>{owner.identity.username}</bdi>
          </span>
          <small className="key-id">
            {t('设备 ID', 'Device ID')} <code dir="ltr">{key.target.device_id}</code>
          </small>
        </div>
        <Instructions record={key} />
        <Compare record={key} full />
        {revoke ? (
          <p className="key-warning">
            <ShieldAlert size={18} />
            {t(
              '撤回将使这台设备的现有终端和文件任务失效。上传可能已提交，如结果不确定，请先检查远端文件再决定是否重试。',
              'Revoking trust ends this device’s terminals and file transfers. An upload may have committed. Check the remote file before retrying an uncertain transfer.',
            )}
          </p>
        ) : (
          <p>
            {t(
              '请通过独立可信渠道（如已核实的管理员电话）核对主机地址、身份与完整指纹。任何一项不符，请取消。确认后仍需另行发起 SSH 或 SFTP 操作。',
              'Check the host, identity and full fingerprint through an independent trusted channel, such as a verified administrator phone number. Cancel if anything differs. Start SSH or SFTP separately after approval.',
            )}
          </p>
        )}
        <label className="key-consent">
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(e) => setChecked(e.target.checked)}
          />
          {revoke
            ? t(
                '我确认撤回此设备的主机信任，并了解对现有任务的影响。',
                'I understand the impact on existing tasks and want to revoke trust.',
              )
            : t(
                '我已通过独立可信渠道核对，完整指纹和目标均相符。',
                'I used an independent trusted channel and verified the entire fingerprint and target.',
              )}
        </label>
      </div>
      <footer>
        <button className="secondary" disabled={busy} onClick={dismiss}>
          {t('取消', 'Cancel')}
        </button>
        <button
          type="button"
          className={revoke ? 'danger' : 'primary'}
          disabled={busy || !checked}
          onClick={() => {
            if (checked && !busy) void control.submit()
          }}
        >
          {busy && <Busy />}
          {revoke ? t('撤回信任', 'Revoke trust') : t('信任此配置', 'Trust configuration')}
        </button>
      </footer>
    </Dialog>
  )
}

export function HostKeyPanel({ control }: { control: HostReview }) {
  const { t } = useLocale()
  const heading = useId()
  const current = control.snapshot
  if (!current) return null
  const { phase, key } = current
  if (!key) {
    if (phase === 'ready') return null
    const text =
      phase === 'conflict'
        ? t(
            '设备、身份或主机密钥已变化。请刷新后重新核对。',
            'The device, identity or host key changed. Refresh and review the current values.',
          )
        : phase === 'unknown'
          ? t(
              '主机信任提交结果不确定。未自动重试，请先刷新核对。上传如已开始，请检查远端文件。',
              'The host trust decision is unconfirmed. DN7 did not retry. Refresh before deciding again and check any uploads on the remote host.',
            )
          : t(
              '无法核实 SSH 主机密钥策略。请刷新后再连接。',
              'SSH host key policy is unavailable. Refresh before connecting.',
            )
    return (
      <div className="key-error">
        <Problem>{text}</Problem>
        <button className="secondary" onClick={control.refresh}>
          {t('刷新设备', 'Refresh device')}
        </button>
      </div>
    )
  }
  const trusted = key.state === 'trusted'
  const exhausted = key.version === Number.MAX_SAFE_INTEGER
  return (
    <section className={'host-review ' + key.state} aria-labelledby={heading}>
      <header>
        <h2 id={heading}>
          <Fingerprint size={17} />
          {t('SSH 主机密钥', 'SSH host key')}
        </h2>
        <span role="status">
          {trusted && <ShieldCheck size={15} />}
          {stateName(key.state, t)}
        </span>
      </header>
      <Instructions record={key} />
      <Compare record={key} />
      <div className="key-action">
        <p>
          {exhausted
            ? t(
                '复核版本已达到上限，请联系管理员。',
                'The review version has reached its limit. Contact an administrator.',
              )
            : trusted
              ? t(
                  '信任只适用于此配置。终端与文件权限单独核验。',
                  'Trust applies to this configuration only. Terminal and file permissions are checked separately.',
                )
              : t(
                  '请通过独立可信渠道核对完整指纹，再使用 SSH 或 SFTP。',
                  'Verify the full fingerprint through an independent trusted channel before using SSH or SFTP.',
                )}
        </p>
        {!exhausted && (
          <button
            className={trusted ? 'secondary' : 'primary'}
            disabled={phase === 'refresh'}
            onClick={() => control.review(true)}
          >
            {trusted ? t('撤回信任', 'Revoke trust') : t('核对指纹', 'Review fingerprint')}
          </button>
        )}
      </div>
      {control.dialog && <Decision control={control} />}
    </section>
  )
}
