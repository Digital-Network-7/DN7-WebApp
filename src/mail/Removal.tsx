import { ApiProblem, unconfirmedWrite } from '../api/client'
import { useLocale } from '../ui/locale'
import type { Approval } from './api'
import { Proof, credentials } from './Protection'
import type { Detail, Removal as Decision, Summary } from './schema'
import type { Run } from './task'

// Only the operation reference lives in this login's workspace. A reader can
// disappear on close, backgrounding, lease expiry or during an in-flight POST.
export type PendingRemoval = Approval & { submitted: boolean }
export interface RemovalState {
  pending?: PendingRemoval
  remember: (pending?: PendingRemoval) => void
}
interface Task {
  run: Run
  busy: boolean
  received: (result: Decision, detail?: Detail) => void
}
interface Check extends Task {
  pending: PendingRemoval
  discard: () => void
}
export function RemovalCheck({ pending, run, busy, received, discard }: Check) {
  const { t } = useLocale()
  function check() {
    run(
      async (api) => {
        const result = await api.reconcile(pending)
        if (result.state !== 'prepared') return { result }
        // The lookup can reach Server ahead of a submitted confirmation.
        if (pending.submitted) throw new ApiProblem('removal_pending')
        // A delayed verification can survive navigation. Always re-read the
        // matching trash entry before offering a deliberate confirmation.
        const detail = await api.open(result.message_id)
        if (detail.message.folder !== 'trash' || detail.message.revision !== result.revision)
          throw new ApiProblem('version_conflict', 412)
        return { result, detail }
      },
      ({ result, detail }) => received(result, detail),
    )
  }
  return (
    <div className="mail-notice">
      <span role="status">
        {t(
          '永久移除结果待核对。请先查询同一笔操作。',
          'Permanent removal is unconfirmed. Check the original operation first.',
        )}
      </span>{' '}
      <button type="button" className="link" disabled={busy} onClick={check}>
        {t('查询处理结果', 'Check result')}
      </button>{' '}
      {!pending.submitted && (
        <button type="button" className="link" disabled={busy} onClick={discard}>
          {t('放弃本次验证，不移除邮件', 'Discard verification and keep message')}
        </button>
      )}
    </div>
  )
}
interface Props extends Task {
  item: Summary
  status?: Decision
  remember: RemovalState['remember']
  cancel: () => void
}
export function Removal({ item, run, busy, cancel, status, remember, received }: Props) {
  const { lang, t } = useLocale()
  return (
    <div className="mail-remove">
      <h3>{t('从回收站永久移除', 'Remove from trash permanently')}</h3>
      <p>
        {t(
          '确认后无法在收件箱中找回。按当前保留策略，服务端保留的数据仍占用容量。',
          'Once confirmed, the message cannot be restored in your inbox. Retained data still counts towards storage.',
        )}
      </p>
      {status ? (
        <div>
          <p>
            {t('请在以下时间之前确认', 'Confirm before')}{' '}
            {new Date(status.expires_at * 1000).toLocaleTimeString(lang)}
          </p>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() =>
              run((api) => {
                const { operation_id, message_id, revision } = status
                remember({ operation_id, message_id, revision, submitted: true })
                return api.commit(status)
              }, received)
            }
          >
            {t('确认永久移除', 'Confirm permanent removal')}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            const { current_password, code } = credentials(e)
            const op = {
              operation_id: crypto.randomUUID(),
              revision: item.revision,
              message_id: item.id,
            }
            run(
              (api) => {
                remember({ ...op, submitted: false })
                return api.prepare(op, { current_password, code })
              },
              received,
              (error) => {
                if (!unconfirmedWrite(error)) remember(undefined)
              },
            )
          }}
        >
          <fieldset disabled={busy}>
            <Proof />
            <button className="secondary">{t('验证移除请求', 'Verify removal request')}</button>
          </fieldset>
        </form>
      )}
      <button type="button" className="link" disabled={busy} onClick={cancel}>
        {t('返回邮件', 'Back to message')}
      </button>
    </div>
  )
}
