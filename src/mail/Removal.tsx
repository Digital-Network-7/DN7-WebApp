import { useState } from 'react'
import { ApiProblem } from '../api/client'
import { useLocale } from '../ui/locale'
import type { Approval } from './api'
import { Proof, credentials } from './Protection'
import type { Removal as Decision, Summary } from './schema'
import type { Run } from './task'

interface Props {
  item: Summary
  run: Run
  busy: boolean
  cancel: () => void
  done: () => void
}
export function Removal({ item, run, busy, cancel, done }: Props) {
  const { lang, t } = useLocale()
  const [status, setStatus] = useState<Decision>()
  const [pending, setPending] = useState<Approval>()
  function received(result: Decision) {
    setPending(undefined)
    if (result.state === 'committed') done()
    else setStatus(result)
  }
  const expired = status?.state === 'expired'
  return (
    <div className="mail-remove">
      <h3>{t('从回收站永久移除', 'Remove from trash permanently')}</h3>
      <p>
        {t(
          '确认后无法在收件箱中找回。按当前保留策略，服务端保留的数据仍占用容量。',
          'Once confirmed, the message cannot be restored in your inbox. Retained data still counts towards storage.',
        )}
      </p>
      {pending ? (
        <div>
          <p role="status">
            {t(
              '请求结果未确认。请查询同一笔操作，避免重复提交。',
              'The outcome is unclear. Check the same operation before continuing.',
            )}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => run((api) => api.reconcile(pending), received)}
          >
            {t('查询处理结果', 'Check result')}
          </button>
        </div>
      ) : status ? (
        <div>
          {expired ? (
            <p role="status">
              {t('确认已失效，未执行移除。', 'Approval expired. The message was not removed.')}
            </p>
          ) : (
            <>
              <p>
                {t('请在以下时间之前确认', 'Confirm before')}{' '}
                {new Date(status.expires_at * 1000).toLocaleTimeString(lang)}
              </p>
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => {
                  run(
                    (api) => api.commit(status),
                    received,
                    () => setPending(status),
                  )
                }}
              >
                {t('确认永久移除', 'Confirm permanent removal')}
              </button>
            </>
          )}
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
              (api) => api.prepare(op, { current_password, code }),
              received,
              (error) => {
                if (
                  !(error instanceof ApiProblem) ||
                  !error.status ||
                  error.status >= 500 ||
                  error.code === 'invalid_response'
                )
                  setPending(op)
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
