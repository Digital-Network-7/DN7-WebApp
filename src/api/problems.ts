import { ApiProblem } from './client'
import type { Translate } from '../ui/locale'

export function describe(error: unknown, t: Translate) {
  switch (error instanceof ApiProblem ? error.code : '') {
    case 'invalid_credentials':
      return t('邮箱或密码不正确。', 'Incorrect email or password.')
    case 'invalid_input':
      return t('请检查输入的格式和长度。', 'Check the format and length of each field.')
    case 'email_taken':
      return t('此邮箱已注册，请直接登录。', 'This email is registered. Sign in instead.')
    case 'unauthorized':
    case 'session_changed':
    case 'csrf_invalid':
      return t('登录状态已变更，请重新登录。', 'Your session changed. Sign in again.')
    case 'invalid_identity':
      return t(
        '该身份已不可用，请刷新后重新选择。',
        'This identity is unavailable. Refresh to choose another.',
      )
    case 'snippet_limit':
      return t('个人快捷指令最多保存 500 条。', 'Your library can contain up to 500 snippets.')
    case 'identity_in_use':
      return t(
        '有设备正在使用此身份，请先解除关联。',
        'Unlink the devices using this identity before deleting it.',
      )
    case 'not_found':
      return t('此条目已被移除，请刷新列表。', 'The item was removed. Refresh the list.')
    case 'version_conflict':
      return t(
        '此条目已在其他页面更新。请刷新列表，再编辑最新版本。',
        'The item changed elsewhere. Refresh before editing the new version.',
      )
    case 'origin_denied':
      return t('当前站点未获服务器授权。', 'The server does not allow this origin.')
    case 'rate_limited':
      return t(
        '操作过于频繁，请稍后再试。',
        'Too many requests. Wait a moment before trying again.',
      )
    case 'payload_too_large':
      return t('提交内容过长。', 'This request is too large.')
    case 'invalid_response':
      return t(
        '服务返回了无法验证的数据。请刷新确认。',
        'The server returned unexpected data. Refresh to verify.',
      )
    case 'timeout':
      return t('请求超时，请刷新确认结果。', 'The request timed out. Refresh to verify the result.')
    case 'network':
      return t(
        '连接中断，请检查网络并刷新确认结果。',
        'Connection interrupted. Check your network and refresh to verify.',
      )
    default:
      return t('服务暂时不可用，请稍后重试。', 'Service unavailable. Try again shortly.')
  }
}
