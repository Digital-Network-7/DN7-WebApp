import { expect, it } from 'vitest'
import corpus from '../../tests/transfer-v1.json'
import { catalog, grant, id, ids, origin, report, target } from '../../tests/file-helpers'
import { decode, ProtocolFault } from '../api/wire'
import {
  allowedOrigins,
  appendPath,
  capabilities,
  checkStatus,
  create,
  destination,
  decodeListing,
  issued,
  status,
  targets,
  validPath,
  validFileHost,
} from './wire'

it.each(corpus.cases)('Core V1 $kind $name', ({ kind, role, raw }) => {
  const read = () => {
    switch (role) {
      case 'create':
        return decode(raw, create)
      case 'issued':
        return decode(raw, issued)
      case 'listing':
        return decodeListing(raw)
      case 'status':
        return decode(raw, status)
      default:
        throw Error('unknown role')
    }
  }
  if (kind === 'valid') expect(read).not.toThrow()
  else expect(read).toThrow(ProtocolFault)
})
it('retains literal names and bounds by UTF-8 bytes, never by locale', () => {
  expect(appendPath('项目', ' .%2F%2E ')).toBe('项目/ .%2F%2E ')
  expect(appendPath('', 'e\u0301')).toBe('e\u0301')
  expect(appendPath('项目', '目录/子目录')).toBeNull()
  expect(appendPath('', '文'.repeat(86))).toBeNull()
  expect(appendPath('', '\ud800')).toBeNull()
  expect(appendPath('', '\u2066')).toBeNull()
  expect(validPath(Array(32).fill('x').join('/'))).toBe(true)
  expect(validPath(Array(33).fill('x').join('/'))).toBe(false)
  expect(validPath(Array(5).fill('x'.repeat(205)).join('/'))).toBe(false)
  expect(validPath('.dn7-upload-scratch')).toBe(false)
})
it('rejects duplicate keys even inside a directory entry', () => {
  const raw =
    '{"transfer_id":"' + id + '","entries":[{"kind":"directory","name":"a","n\\u0061me":"b"}]}'
  expect(() => decodeListing(raw)).toThrow(ProtocolFault)
})
it.each([
  '',
  'http://files.example.invalid',
  'https://app.example.invalid:4433',
  'https://files.example.invalid/',
  'https://example.invalid#',
  'https://a@files.example.invalid',
  'https://files.example.invalid:443',
  'https://FILES.example.invalid',
  'https://[::ffff:7f00:1]',
  'https://127.0.0.1:0',
])('rejects malformed or shared-host policy %j', (raw) => {
  expect(() => allowedOrigins(raw, 'app.example.invalid')).toThrow(ProtocolFault)
})
it('requires an independent exact origin, operation, identity and unexpired grant', () => {
  const permits = allowedOrigins(origin + ',https://[::1]:444', 'app.example.invalid')
  expect(permits(origin)).toBe(true)
  expect(permits(origin + '/')).toBe(false)
  expect(permits('https://[::1]:444')).toBe(true)
  const request = { ...ids, operation: 'upload' as const, path: '1', upload_bytes: '3' }
  const ticket = grant('upload')
  destination(target, request, ticket)
  for (const invalid of [
    grant('download'),
    { ...ticket, expires_at: new Date(0).toISOString() },
    { ...ticket, relay_url: ticket.relay_url.replace(origin, 'https://[::1]:444') },
  ]) {
    expect(() => destination({ ...target, permits }, request, invalid)).toThrow(ProtocolFault)
  }
  expect(() => destination({ ...target, operations: ['list'] }, request, ticket)).toThrow()
  expect(() => destination({ ...target, max_bytes: '2' }, request, ticket)).toThrow()
  expect(() => destination({ ...target, identity_id: id }, request, ticket)).toThrow()
})
it('filters stale bindings while allowing a single authorized operation', () => {
  const { permits, name, ...base } = target
  const items = capabilities.parse({ items: [{ ...base, operations: ['download'] }] }).items
  expect(targets(items, catalog, permits).get(ids.device_id)?.name).toBe(name)
  expect(targets(items, catalog, () => false).size).toBe(0)
  for (const changes of [{ identity_id: id }, { device_version: 2 }, { identity_version: 2 }]) {
    expect(targets([{ ...base, ...changes }], catalog, permits).size).toBe(0)
  }
  expect(capabilities.safeParse({ items: [base, base] }).success).toBe(false)
})
it('rejects a stale, mismatched or conflicting update and accepts authority interruption', () => {
  const op = { ...ids, operation: 'upload' as const, path: 'new', upload_bytes: '3' }
  const prev = report('upload', 'committing', 3, 4)
  const next = (status: typeof prev) => checkStatus(status, op, id, 3n, prev)
  for (const record of [
    report('upload', 'succeeded', 3, 4),
    report('upload', 'succeeded', 3, 3),
    report('upload', 'streaming'),
    report('upload', 'cancelled'),
    report('upload', 'succeeded', 2),
    report('upload', 'succeeded', 4),
    report('download'),
    { ...report('upload'), transfer_id: ids.device_id },
  ]) {
    expect(() => next(record)).toThrow(ProtocolFault)
  }
  expect(next({ ...prev, phase: 'uncertain', cleanup_pending: true }).phase).toBe('uncertain')
  expect(next(report('upload')).phase).toBe('succeeded')
})
it('enforces IDNA before trusting any native URL implementation', () => {
  expect(validFileHost('xn--a.example.invalid')).toBe(false)
  expect(validFileHost('xn--bcher-kva.example.invalid')).toBe(true)
  expect(validFileHost('ab--cd.example.invalid')).toBe(false)
  expect(validFileHost('host.0x7fff')).toBe(false)
  expect(validFileHost('host.123')).toBe(false)
  expect(validFileHost('[::ffff:0:1:2]')).toBe(true)
  expect(validFileHost('[::ffff:c000:201]')).toBe(false)
})

it('bounds raw directory objects separately from the complete UTF-8 listing', () => {
  const entry = JSON.stringify({ name: '目录{中}"', kind: 'directory' })
  const pad = ' '.repeat(16384 - new TextEncoder().encode(entry).length)
  const prefix = '{"entries":[ {"name":"other","kind":"link"}, '
  const suffix = ' ],"transfer_id":"' + id + '"}'
  const raw = prefix + entry.slice(0, -1) + pad + '}' + suffix
  const whole = raw + ' '.repeat(262144 - new TextEncoder().encode(raw).length)
  expect(decodeListing(whole).entries).toHaveLength(2)
  expect(() => decodeListing(whole + ' ')).toThrow(ProtocolFault)
  expect(() => decodeListing(prefix + entry.slice(0, -1) + pad + ' }' + suffix)).toThrow(
    ProtocolFault,
  )
})
