import type { Login, Logins } from '../src/account/logins'

export function login(index: number, issued = 1_800_000_000 - index * 600): Login {
  return {
    id: (0xa1100200 + index).toString(16) + '-897f-4abd-bd5e-3a2a3262bc13',
    browser: (['chrome', 'safari', 'firefox', 'edge', 'other'] as const)[index % 5]!,
    platform: (['macos', 'ios', 'linux', 'windows', 'android', 'other'] as const)[index % 6]!,
    issued_at: issued,
    expires_at: issued + 86400,
  }
}
export function logins(count = 3, from = 1, more = false): Logins {
  const others = Array.from({ length: count }, (_, i) => login(from + i))
  return { current: login(0), others, next_cursor: more ? others.at(-1)!.id : null }
}
