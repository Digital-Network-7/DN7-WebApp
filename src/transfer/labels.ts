import type { Translate } from '../ui/locale'
import type { Task } from './task'

export function size(value: bigint) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  let base = 1n
  let index = 0
  while (value >= base * 1024n && index < units.length - 1) {
    base *= 1024n
    index++
  }
  const part = ((value * 10n) / base) % 10n
  return String(value / base) + (part ? '.' + part : '') + ' ' + units[index]
}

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
  if (job.phase === 'review')
    return t(
      '结果尚未确认。查询状态不会重新传输。',
      'The result is unknown. Checking status will not repeat the transfer.',
    )
  switch (job.issue) {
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
      return t('文件超过可用大小限制。', 'The file exceeds the available size limit.')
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
