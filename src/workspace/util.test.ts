import { describe, expect, it } from 'vitest'
import { endpoint, groupDevices, matchesQuery, readTags, validate } from './util'
const target = {
  name: 'test',
  host: 'host.example.invalid',
  port: 22,
  group: '',
  tags: [],
  identity_id: null,
}
const t = (zh: string) => zh

describe('device input', () => {
  it.each([0, 65536, -1, NaN, 2.2])('rejects invalid port %s', (port) =>
    expect(validate({ ...target, port }, t)).toBeTruthy(),
  )
  it.each(['user@host', 'https://host', 'host/path', '[::1]', 'bad host'])(
    'rejects credentials or URL syntax in host',
    (host) => expect(validate({ ...target, host }, t)).toBeTruthy(),
  )
  it('preserves bare IPv6 on the wire and brackets it only for display', () => {
    const item = { ...target, host: '2001:db8::1' }
    expect(validate(item, t)).toBeNull()
    expect(endpoint(item)).toBe('[2001:db8::1]:22')
  })
  it('respects Unicode character counts and tab-separated usernames', () => {
    expect(validate({ ...target, name: '🚀'.repeat(80) }, t)).toBeNull()
    expect(validate({ ...target, name: '🚀'.repeat(81) }, t)).toBeTruthy()
    expect(validate({ name: 'user', kind: 'private_key', username: 'a\tb' }, t)).toBeTruthy()
  })
  it('validates SSH logins as entered, counting Unicode scalars and excluding whitespace and controls', () => {
    const check = (username: string) => validate({ name: 'ops', kind: 'password', username }, t)
    for (const value of ['漢'.repeat(22), '𠮷'.repeat(64), 'e\u0301'.repeat(32), '\ufeffa\ufeff'])
      expect(check(value)).toBeNull()
    for (const value of [
      '',
      ' x',
      'a\u3000b',
      'x\u0085',
      'x\u202e',
      '\u2069',
      '\ud800',
      '𠮷'.repeat(65),
    ])
      expect(check(value)).toContain('SSH')
  })
  it('normalizes tags without discarding labels beyond the limit', () => {
    expect(readTags(' qa,qa，亚洲, ,Linux ')).toEqual(['qa', '亚洲', 'Linux'])
    expect(
      validate({ ...target, tags: Array.from({ length: 17 }, (_, i) => String(i)) }, t),
    ).toBeTruthy()
  })
  it('groups arbitrary names safely and searches across multiple fields', () => {
    const item = { ...target, id: 'one', version: 1, group: '__proto__' }
    expect(groupDevices([item])).toEqual([['__proto__', [item]]])
    expect(matchesQuery(['研发', 'Dev.Example.com', 'linux'], 'dev .com 研 linux')).toBe(true)
    expect(matchesQuery(['Dev'], 'dev prod')).toBe(false)
  })
})
