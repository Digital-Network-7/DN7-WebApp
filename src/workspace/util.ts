import type { Device, Identity, NewDevice, NewIdentity } from '../api/models'
import type { Translate } from '../ui/locale'

export type Category = 'devices' | 'identities'

export type Selection = { kind: 'devices'; item: Device } | { kind: 'identities'; item: Identity }

export type DialogState =
  | { action: 'save-device'; item?: Device }
  | { action: 'save-identity'; item?: Identity }
  | { action: 'delete'; target: Selection }
  | { action: 'account' }

export function kindLabel(kind: Identity['kind'], t: Translate) {
  return kind === 'private_key' ? t('SSH 私钥', 'SSH key') : t('密码', 'Password')
}

export function endpoint({ host, port }: Pick<Device, 'host' | 'port'>) {
  return (host.includes(':') ? '[' + host + ']' : host) + ':' + port
}

export function matchesQuery(texts: string[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/u)
  return terms.every((term) => texts.some((value) => value.toLowerCase().includes(term)))
}

export function groupDevices(devices: Device[]) {
  const grouped = new Map<string, Device[]>()
  for (const d of devices) {
    const group = grouped.get(d.group) ?? []
    group.push(d)
    grouped.set(d.group, group)
  }
  return Array.from(grouped).sort(([a], [b]) => a.localeCompare(b))
}

function characters(value: string) {
  return Array.from(value).length
}

export function readTags(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，]/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ]
}

export function validate(data: NewDevice | NewIdentity, t: Translate): string | null {
  if (!data.name || characters(data.name) > 80)
    return t('名称需要 1–80 个字符。', 'Use 1–80 characters for the name.')
  if ('username' in data) {
    if (!data.username || characters(data.username) > 64 || /\s|\p{Cc}/u.test(data.username))
      return t(
        'SSH 用户名需要 1–64 个字符，不能包含空格。',
        'Use 1–64 characters without spaces for the SSH username.',
      )
    return null
  }
  if (!data.host || /[\s/@#?%[\]\\]/u.test(data.host))
    return t(
      '仅输入域名或 IP 地址，IPv6 地址不加方括号。',
      'Enter a hostname or IP address. Omit IPv6 brackets.',
    )
  if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535)
    return t('端口必须在 1–65535 之间。', 'Use a port between 1 and 65535.')
  if (characters(data.group) > 64)
    return t('分组名称最多 64 个字符。', 'Group names can contain up to 64 characters.')
  if (data.tags.length > 16 || data.tags.some((tag) => !tag || characters(tag) > 32))
    return t('最多 16 个标签，每项 1–32 个字符。', 'Use up to 16 tags of 1–32 characters each.')
  return null
}
