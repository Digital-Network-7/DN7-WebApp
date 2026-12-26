import { useEffect, useRef } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, TriangleAlert, X } from 'lucide-react'
import { IconButton } from '../ui/common'
import { useLocale } from '../ui/locale'
import { detailText, size, statusText } from './labels'
import type { Task } from './task'
import type { FileQueue } from './queue'

// A download attribute is used only after explicit user action. The browser
// provides no reliable completion event for this fallback, so keep it staged.
function Save({ blob, name }: { blob: Blob; name: string }) {
  const { t } = useLocale()
  const url = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current)
    },
    [],
  )
  function save() {
    const link = document.createElement('a')
    url.current ??= URL.createObjectURL(blob)
    link.href = url.current
    link.download = name
    link.click()
  }
  return (
    <button className="primary" onClick={save}>
      <ArrowDownToLine size={15} />
      {t('保存到本机', 'Save a copy')}
    </button>
  )
}

export function TaskActions({ job }: { job: Task }) {
  const { t } = useLocale()
  return (
    <>
      {job.canCheck && (
        <button className="secondary" onClick={() => void job.verify()}>
          {t('查询状态', 'Verify status')}
        </button>
      )}
      {job.canResolveCreation && (
        <button className="secondary" onClick={() => void job.resolveCreation()}>
          {t('核对并阻止迟到创建', 'Check and block late creation')}
        </button>
      )}
      {job.canCancel && (
        <button className="secondary" onClick={() => job.cancel()}>
          {job.canRetryCancel ? t('再次取消', 'Retry cancellation') : t('取消任务', 'Cancel task')}
        </button>
      )}
    </>
  )
}

function Progress({ job }: { job: Task }) {
  const { t } = useLocale()
  const done = job.transferred
  const total = job.total
  const percentage = total ? Number((done * 1000n) / total) / 10 : undefined
  const label =
    job.operation === 'upload' ? t('远端已确认', 'Confirmed remotely') : t('已接收', 'Received')
  return (
    <div className="file-progress">
      {job.active && <progress aria-label={label} max={100} value={percentage} />}
      <div>
        <span>{label}</span>
        <span className="space" />
        <span title={done + ' B'}>{size(done)}</span>
        {total !== undefined && <span title={total + ' B'}>/ {size(total)}</span>}
      </div>
    </div>
  )
}

export function Jobs({ queue, jobs }: { queue: FileQueue; jobs: Task[] }) {
  const { t } = useLocale()
  if (!jobs.length) return <p className="file-blank">{t('暂无文件任务', 'No file tasks yet')}</p>
  return (
    <div className="file-jobs">
      {jobs.map((job) => {
        const upload = job.operation === 'upload'
        const name = job.path.split('/').at(-1)!
        const detail = detailText(job, t)
        const tone =
          job.phase === 'succeeded' ? 'done' : job.phase === 'failed' || job.canCheck ? 'warn' : ''
        return (
          <article className="file-task" key={job.key} aria-label={job.path}>
            <div className="job-heading">
              {upload ? <ArrowUpFromLine size={17} /> : <ArrowDownToLine size={17} />}
              <span>{upload ? t('上传', 'Upload') : t('下载', 'Download')}</span>
              <span className="space" />
              <strong role="status" className={tone}>
                {tone === 'done' ? (
                  <CheckCircle2 size={15} />
                ) : tone === 'warn' ? (
                  <TriangleAlert size={15} />
                ) : null}
                {statusText(job, t)}
              </strong>
              {!job.active && !job.canCheck && (
                <IconButton
                  label={t('移除任务 ', 'Dismiss task ') + name}
                  action={() => queue.dismiss(job)}
                >
                  <X size={15} />
                </IconButton>
              )}
            </div>
            <h3>
              <bdi>{job.target.name}</bdi> <span>/</span>{' '}
              <bdi className="file-name">{job.path}</bdi>
            </h3>
            <Progress job={job} />
            {detail && <p className="hint">{detail}</p>}
            {job.record?.cleanup_pending && (
              <p className="file-attention">
                {t(
                  '远端可能仍有待清理的临时文件。',
                  'A remote temporary file may still need cleanup.',
                )}
              </p>
            )}
            {job.remoteId && (job.canCheck || job.record?.cleanup_pending) && (
              <p className="hint">
                {t('任务 ID', 'Task ID')} <code>{job.remoteId}</code>
              </p>
            )}
            {(job.blob || job.canCheck || job.canCancel) && (
              <div className="job-actions">
                {job.blob && <Save name={name} blob={job.blob} />}
                <TaskActions job={job} />
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}
