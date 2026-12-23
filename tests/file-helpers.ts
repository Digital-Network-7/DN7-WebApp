import type { Catalog } from '../src/api/models'
import type { Issued, Operation, Status, Target } from '../src/transfer/wire'

export const origin = 'https://files.example.invalid:17445'
export const id = '3b2c96cd-5d27-41bb-b47e-f91c146a0d09'
export const ids = {
  device_id: '9a3203a7-8420-4a98-a97b-812b41bd5d19',
  identity_id: '67be28c3-54e3-4967-b913-5a9741ff43a5',
}
export const target: Target = {
  ...ids,
  device_version: 1,
  identity_version: 1,
  relay_origin: origin,
  operations: ['list', 'upload', 'download'],
  max_bytes: '1073741824',
  name: 'Workspace',
  permits: (raw) => raw === origin,
}
export const catalog: Catalog = {
  devices: [
    {
      id: ids.device_id,
      identity_id: ids.identity_id,
      version: 1,
      name: target.name,
      host: 'example.invalid',
      port: 22,
      group: '',
      tags: [],
    },
  ],
  identities: [
    { id: ids.identity_id, name: 'OpenSSH', username: 'readonly', version: 1, kind: 'private_key' },
  ],
}
export function grant(operation: Operation, transfer_id = id): Issued {
  return {
    operation,
    transfer_id,
    relay_url: origin + '/transfer/v1/' + operation + '/' + transfer_id,
    ticket: 'dn7f1_' + 'A'.repeat(43),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  }
}
export function report(
  operation: Operation,
  phase: Status['phase'] = 'succeeded',
  bytes = 3,
  seq = 5,
): Status {
  return {
    transfer_id: id,
    operation,
    phase,
    confirmed_bytes: String(bytes),
    sequence: String(seq),
    cleanup_pending: false,
  }
}
export function download(data: BodyInit = new Uint8Array([42, 42, 42]), bytes = 3) {
  return new Response(data, {
    headers: {
      'X-DN7-Transfer-Id': id,
      'Content-Length': String(bytes),
      'Content-Type': 'application/octet-stream',
    },
  })
}
