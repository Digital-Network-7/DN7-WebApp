import type { Translate } from '../ui/locale'
import type { Task } from './task'

export { size } from '../ui/units'

export function statusText(job: Task, t: Translate) {
  switch (job.phase) {
    case 'authorizing':
      return t('申请授权', 'Authorizing')
    case 'streaming':
      return job.operation === 'list'
        ? t('读取目录', 'Reading folder')
        : t('传输中', 'Transferring')
    case 'committing':
      return t('正在提交', 'Committing')
    case 'confirming':
      return t('正在核对下载', 'Verifying download')
    case 'saving':
      return t('正在保存', 'Saving')
    case 'checking':
      return t('核对状态', 'Checking')
    case 'cancelling':
      return t('正在取消', 'Cancelling')
    case 'succeeded':
      return t('已完成', 'Completed')
    case 'failed':
      return t('未完成', 'Incomplete')
    case 'cancelled':
      return t('已取消', 'Cancelled')
    case 'review':
      return t('需要核对', 'Check status')
    case 'uncertain':
      return t('提交待确认', 'Commit unconfirmed')
    case 'staged':
      return t('等待保存', 'Ready to save')
  }
}

export function detailText(job: Task, t: Translate) {
  if (
    job.phase === 'uncertain' &&
    job.record?.phase === 'uncertain' &&
    job.target.operations.includes('download')
  )
    return t(
      '文件可能已发布。可单独下载同一路径核对内容。下载不会确认上传结果，请勿重复上传。',
      'The file may have been published. Download the same path separately to inspect it. This cannot confirm the upload. Do not upload again.',
    )
  if (job.phase === 'uncertain')
    return t(
      '文件可能已发布。请先核对远端文件，避免重复上传。',
      'The file may have been published. Check the remote folder before another upload.',
    )
  if (job.phase === 'staged')
    return t(
      '文件已核验，保存在本页内存中。请在关闭本页前保存。',
      'Verified and held in memory. Save your copy before leaving this page.',
    )
  if (job.canResolveCreation)
    return t(
      '暂未查到任务。查询状态只读。选择核对后，服务器会返回已有任务的状态，或阻止原请求稍后创建任务。未确认前请勿重试。',
      'No task found yet. Verify status is read-only. The second action checks for an existing task and blocks the original request if it has not arrived. Wait for confirmation before retrying.',
    )
  if (job.canRetryCancel)
    return t(
      '远端任务仍可取消。选择再次取消只会请求停止该任务，不会重传文件。',
      'The remote task is still cancellable. Retrying cancellation requests a stop without repeating the transfer.',
    )
  if (job.phase === 'review' && job.operation === 'download')
    return t(
      '未保存文件。请查询状态，等任务结束后重新下载。',
      'No copy was saved. Check the status and download again after the task ends.',
    )
  if (job.phase === 'review')
    return t(
      '结果尚未确认。查询状态不会重新传输。',
      'The result is unknown. Checking status will not repeat the transfer.',
    )
  switch (job.issue) {
    case 'not-created':
      return t(
        '任务未创建。可以移除记录并重新操作。',
        'No task was created. You can dismiss this entry and try again.',
      )
    case 'denied':
      return t('无操作权限，请刷新设备列表。', 'Permission denied. Refresh the device list.')
    case 'grant':
      return t(
        '未取得授权，请检查路径及访问权限。',
        'Authorization failed. Check the path and permissions.',
      )
    case 'invalid':
      return t('响应校验未通过。', 'The response failed validation.')
    case 'lost':
      return t('连接已中断。', 'Connection interrupted.')
    case 'limit':
      return t(
        '文件超过设备上限或本页可用暂存空间，未保存。',
        'The file exceeds the device limit or available staging space. No copy was saved.',
      )
    case 'changed':
      return t(
        '文件大小已变化，未保存。请刷新目录后重新下载。',
        'The file size changed. No copy was saved. Refresh the folder before downloading again.',
      )
    case 'save':
      return t(
        '未能保存完整文件，请检查本地权限和剩余空间。',
        'Could not save the full file. Check local permissions and free space.',
      )
    case 'incomplete':
      return job.operation === 'list'
        ? t('目录读取未完成，请检查授权或路径。', 'Folder unavailable. Check the path and access.')
        : job.operation === 'upload'
          ? t(
              '上传未完成，请检查是否存在同名文件。',
              'Upload incomplete. Check for an existing file with this name.',
            )
          : t('未能核实完整下载。', 'The full download could not be verified.')
  }
}
