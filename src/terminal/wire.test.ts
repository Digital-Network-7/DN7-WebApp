import { describe, it, expect } from 'vitest'
import contract from '../../tests/contract-v1.json'
import {
  clientSchema,
  createSchema,
  issuedSchema,
  relaySchema,
  decode,
  encodeClient,
  ProtocolFault,
  policy,
  validRelayUrl,
} from './wire'
const schemas = {
  request: createSchema,
  issued: issuedSchema,
  client: clientSchema,
  relay: relaySchema,
}
describe('DN7 Core V1 browser vectors', () => {
  for (const fixture of contract.cases) {
    const { kind, direction, name, raw } = fixture
    it([kind, direction, name].join('/'), () => {
      const schema = schemas[direction as keyof typeof schemas]
      if (kind === 'invalid') {
        expect(() => decode<unknown>(raw, schema)).toThrow(ProtocolFault)
        return
      }
      if (kind === 'receive-only') {
        expect(decode(raw, relaySchema)).toMatchObject({
          type: 'error',
          payload: { code: 'unknown', fatal: JSON.parse(raw).payload.fatal, retryable: false },
        })
        return
      }
      const data = decode<unknown>(raw, schema)
      expect(data).toEqual(JSON.parse(raw))
      if (direction === 'client')
        expect(JSON.parse(encodeClient(decode(raw, clientSchema)))).toEqual(data)
    })
  }
})
describe('deployment policy', () => {
  const allowed = 'wss://relay.example.invalid/ws/v1/terminal'
  const permits = policy(allowed, 'web.example.invalid')
  it('checks the raw URL against an independent deployment list', () => {
    expect(permits(allowed)).toBe(true)
    expect(permits(allowed.replace('relay.', 'other.'))).toBe(false)
    expect(permits(allowed.replace('/ws/', ':443/ws/'))).toBe(false)
    expect(permits(allowed + '?ticket=bad')).toBe(false)
    expect(policy('', 'web.example.invalid')(allowed)).toBe(false)
  })
  it('rejects cookie-bearing host reuse and non-canonical authority syntax', () => {
    expect(() => policy(allowed, 'relay.example.invalid')).toThrow(ProtocolFault)
    expect(() => policy(allowed + '#', 'web.example.invalid')).toThrow(ProtocolFault)
    expect(validRelayUrl(allowed.replace('relay.', 'xn--a.'))).toBe(false)
  })
  it('rejects duplicate encoded names and exponent notation', () => {
    const raw = contract.cases.find((c) => c.name === 'ready.json')!.raw
    expect(() => decode(raw.replace('"v": 1', '"v": 1,"\\u0076": 1'), relaySchema)).toThrow(
      ProtocolFault,
    )
    expect(() => decode(raw.replace('"v": 1', '"v": 1e0'), relaySchema)).toThrow(ProtocolFault)
    expect(() => decode(' '.repeat(16384) + raw, relaySchema)).toThrow(ProtocolFault)
  })
})
