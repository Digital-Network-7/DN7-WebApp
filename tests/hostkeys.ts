import type { Session } from '../src/api/models'
import type { Binding, HostKey, Target } from '../src/hostkeys/model'
import { catalog } from './file-helpers'

export const account: Session = {
  user: {
    id: '9fefb181-8904-4817-a99b-bbc4db6f2222',
    email: 'review@example.invalid',
    plan: 'free',
  },
  csrf_token: 'synthetic-host-key-test',
}
export const pair: Binding = { device: catalog.devices[0]!, identity: catalog.identities[0]! }
const fingerprint = (salt: number) =>
  'SHA256:' +
  Buffer.from(Array.from({ length: 32 }, (_, index) => (index * 71 + salt) % 256))
    .toString('base64')
    .slice(0, -1)
export const host: Target = {
  device_id: pair.device.id,
  device_version: pair.device.version,
  identity_id: pair.identity.id,
  identity_version: pair.identity.version,
  host: pair.device.host,
  port: pair.device.port,
  algorithm: 'ssh-ed25519',
  fingerprint: fingerprint(37),
}
export const oldHost: Target = { ...host, fingerprint: fingerprint(176) }
export const sample = (state: HostKey['state'] = 'pending', version = 7): HostKey => ({
  version,
  state,
  source: 'operator',
  target: host,
  previous: state === 'changed' ? oldHost : null,
})
export const apiPath = '/api/v1/host-keys/' + host.device_id
export const missing = { error: { code: 'not_found' } }
