import type { Translate } from '../ui/locale'
import type { Issue, Phase } from './stream'

export function issueText(issue: Issue, t: Translate) {
  switch (issue) {
    case 'invalid':
    case 'protocol.unknown_type':
    case 'protocol.unsupported_version':
    case 'protocol.invalid_state':
      return t('终端协议校验失败，连接已停止。', 'Session stopped after a protocol check failed.')
    case 'auth.invalid_grant':
    case 'expired':
      return t('会话授权已失效。', 'The session grant is no longer valid.')
    case 'unapproved':
      return t('中继地址未经批准，已阻止连接。', 'Connection blocked. This relay is not approved.')
    case 'denied':
      return t('当前账户或设备未获连接许可。', 'Connection denied for this account or device.')
    case 'ssh.host_key_unknown':
      return t('需要先核实主机指纹。', 'Verify the host key before connecting.')
    case 'ssh.host_key_changed':
      return t(
        '主机指纹已改变。请先核对远程主机身份。',
        'The host key changed. Verify the remote host before reconnecting.',
      )
    case 'ssh.authentication_failed':
      return t('SSH 身份验证失败。', 'SSH authentication failed.')
    case 'agent.route_changed':
    case 'agent.route_pending':
    case 'agent.offline':
      return t('Agent 路由暂不可用。', 'Agent route unavailable.')
    case 'terminal.slow_consumer':
      return t(
        '终端数据积压或处理超时。请先核对远端状态。',
        'The terminal has a backlog or timed out. Check the remote session before continuing.',
      )
    case 'uncertain':
      return t(
        '申请状态待确认，未自动重连。',
        'Session status unknown. No automatic reconnect was attempted.',
      )
    case 'overload':
      return t(
        '输入已暂停。本次输入过多或过快，未发送。请先核对远端已有内容。',
        'Input paused. This entry exceeded the limit and was not sent. Check the remote terminal before resuming.',
      )
    case 'interrupted':
      return t('终端连接已中断，未重发按键。', 'The terminal disconnected. No input was replayed.')
    default:
      return t('终端服务暂不可用。', 'Terminal service unavailable.')
  }
}

export function phaseText(phase: Phase, t: Translate) {
  switch (phase.kind) {
    case 'authorizing':
      return t('申请授权', 'Authorizing')
    case 'connecting':
      return t('正在连接', 'Connecting')
    case 'active':
      return t('SSH 已连接', 'SSH connected')
    case 'closing':
      return t('正在关闭', 'Closing')
    case 'failed':
      return t('连接失败', 'Connection failed')
    case 'closed': {
      if (phase.reason === 'revoked') return t('已撤销授权', 'Access revoked')
      if (phase.reason === 'timeout') return t('会话超时', 'Session timed out')
      if (phase.reason === 'disconnected') return t('连接中断', 'Disconnected')
      if (phase.reason === 'error') return t('异常关闭', 'Session error')
      return (
        t('会话已结束', 'Session ended') +
        (phase.exitCode === undefined ? '' : ' · ' + t('退出码 ', 'Exit code ') + phase.exitCode)
      )
    }
  }
}
