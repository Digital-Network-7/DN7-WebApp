import { expect, it } from 'vitest'
import { account, host, oldHost, pair, sample } from '../../tests/hostkeys'
import { decodeSnapshot } from '../api/wire'
import {
  bound,
  canonicalHost,
  follows,
  limit,
  record,
  sameReview,
  sameTarget,
  target,
} from './model'

it('accepts canonical bare hosts including dotted IPv4-mapped IPv6 and DNS A-labels', () => {
  for (const address of [
    'server',
    'ab--cd.example.invalid',
    'ssh.example.invalid',
    'xn--fsqu00a.example.invalid',
    '192.0.2.10',
    '::',
    '::1',
    '::ffff:1',
    '::ffff:0:1:2',
    '::ffff:192.0.2.1',
    '2001:db8::1',
  ]) {
    expect(canonicalHost(address), address).toBe(true)
  }
  for (const address of [
    '',
    'SSH.EXAMPLE',
    '[::1]',
    '::ffff:c000:201',
    '2001:0db8::1',
    '::ffff:192.00.2.1',
    '::192.0.2.1',
    'example.invalid:22',
    'host.',
    'host_name',
    '%65xample.invalid',
    'host/',
    'xn--a.example',
    '-bad.example',
    'bad-.example',
    'good..example',
    '192.0.2.01',
    '127.1',
    '10.1',
    'host.0xff',
    'host.0x',
    'a'.repeat(64) + '.com',
    'ssh\u202e.example',
  ]) {
    expect(canonicalHost(address), address).toBe(false)
  }
})
it('accepts all legal states and only a changed record can include a distinct previous target', () => {
  for (const state of ['trusted', 'pending', 'revoked', 'changed'] as const) {
    const valid = sample(state)
    expect(decodeSnapshot(JSON.stringify(valid), record, limit)).toEqual(valid)
    expect(
      record.safeParse({ ...valid, previous: state === 'changed' ? null : oldHost }).success,
    ).toBe(false)
  }
  const changed = sample('changed')
  for (const previous of [
    host,
    { ...oldHost, device_id: account.user.id },
    { ...oldHost, extra: true },
  ])
    expect(record.safeParse({ ...changed, previous }).success).toBe(false)
  expect(record.safeParse({ ...changed, previous: { ...host, identity_version: 2 } }).success).toBe(
    true,
  )
  const pending = sample()
  for (const mutation of [
    { previous: undefined },
    { source: 'live' },
    { state: 'available' },
    { version: 0 },
    { version: 1.1 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { extra: 1 },
  ])
    expect(record.safeParse({ ...pending, ...mutation }).success).toBe(false)
})
it('requires a 32-byte standard Base64 digest with canonical pad bits and the exact SSH algorithm', () => {
  const valid = 'SHA256:' + '+/'.repeat(21) + '8'
  expect(target.safeParse({ ...host, fingerprint: valid }).success).toBe(true)
  for (const fingerprint of [
    valid + '=',
    valid.slice(0, -1),
    valid.slice(0, -1) + '9',
    valid.slice(0, -1) + '/',
    valid.replace('+', '-'),
    valid.replace('/', '_'),
    valid.toLowerCase(),
    valid + '\n',
  ]) {
    expect(target.safeParse({ ...host, fingerprint }).success).toBe(false)
  }
  for (const mutation of [
    { port: 0 },
    { port: 65536 },
    { device_id: host.device_id.toUpperCase() },
    { identity_id: host.identity_id.replace('-4', '-1') },
    { identity_version: 1.2 },
    { device_version: 0 },
    { algorithm: 'ssh-rsa' },
    { username: 'test' },
  ])
    expect(target.safeParse({ ...host, ...mutation }).success).toBe(false)
})
it('rejects older revisions and substitutions at a previously seen revision', () => {
  const known = sample('changed')
  expect(follows(known, sample('changed'))).toBe(true)
  expect(follows(known, sample('trusted', 8))).toBe(true)
  expect(follows(known, sample('trusted', 6))).toBe(false)
  expect(follows(known, sample('trusted'))).toBe(false)
  expect(follows(known, { ...known, target: { ...host, port: 2222 } })).toBe(false)
  expect(follows(known, { ...known, previous: { ...oldHost, identity_version: 8 } })).toBe(false)
  expect(
    follows(known, { ...sample('trusted', 8), target: { ...host, device_id: account.user.id } }),
  ).toBe(false)
})

it('binds the exact device, identity, revisions, host and port', () => {
  expect(bound(pair, host)).toBe(true)
  expect(bound({ ...pair, device: { ...pair.device, identity_id: null } }, host)).toBe(false)
  expect(sameTarget(host, oldHost)).toBe(false)
  for (const delta of [
    { device_id: account.user.id },
    { identity_id: account.user.id },
    { identity_version: 2 },
    { device_version: 2 },
    { host: 'other.example' },
    { port: 2222 },
  ]) {
    const substituted = { ...host, ...delta }
    expect(bound(pair, substituted)).toBe(false)
    expect(sameTarget(host, substituted)).toBe(false)
  }
})

it('does not reattach old tabs to missing, substituted or newly granted trust', () => {
  const known = sample('trusted')
  expect(sameReview(null, null)).toBe(true)
  expect(sameReview(known, sample('trusted'))).toBe(true)
  for (const other of [
    undefined,
    null,
    sample('revoked'),
    sample('pending'),
    sample('trusted', 9),
    { ...known, target: oldHost },
  ]) {
    expect(sameReview(known, other)).toBe(false)
    expect(sameReview(other, known)).toBe(false)
  }
  expect(sameReview(null, undefined)).toBe(false)
  expect(sameReview(undefined, undefined)).toBe(false)
})
