import { expect, it } from 'vitest'
import corpus from '../../tests/host-keys-v1.json'
import { decodeSnapshot, ProtocolFault } from '../api/wire'
import { decision, limit, record } from './model'

// Parse every raw input as both messages. A valid decision must still be
// rejected at the read boundary, and vice versa.
it.each(corpus.cases)('Core host keys V1 $kind $name', ({ kind, role, raw }) => {
  const review = () => decodeSnapshot(raw, record, limit)
  const write = () => decodeSnapshot(raw, decision, limit)
  if (kind === 'valid' && role === 'review') expect(review).not.toThrow()
  else expect(review).toThrow(ProtocolFault)
  if (kind === 'valid' && role === 'decision') expect(write).not.toThrow()
  else expect(write).toThrow(ProtocolFault)
})
