import { afterEach, describe, expect, it, vi } from 'vitest'
import contract from '../../tests/contract-v1.json'
import { confirmOnce } from '../snippets/model'
import { issueText } from './messages'
import { Stream, type Phase } from './stream'
import {
  decode,
  createSchema,
  issuedSchema,
  FRAME_BYTES,
  INPUT_BYTES,
  OUTPUT_BYTES,
  policy,
  type Issued,
} from './wire'
const request = decode(contract.cases.find((c) => c.name === 'create.json')!.raw, createSchema)
const grant = decode(contract.cases.find((c) => c.name === 'issued.json')!.raw, issuedSchema)
const endpoint = grant.relay_url
const renew = (): Issued => ({ ...grant, expires_at: new Date(Date.now() + 30_000).toISOString() })
class Socket {
  readyState = 1
  bufferedAmount = 0
  url = endpoint
  frames: (string | Uint8Array)[] = []
  send = (value: string | Uint8Array) => this.frames.push(value)
  close = vi.fn()
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  receive(data: unknown) {
    this.onmessage?.({ data })
  }
  text(message: unknown) {
    this.receive(JSON.stringify(message))
  }
  ready() {
    const attached = JSON.parse(String(this.frames[0]))
    return {
      v: 1,
      type: 'session.ready',
      request_id: attached.request_id,
      payload: {
        session_id: grant.session_id,
        ...request.terminal,
        output_window_bytes: OUTPUT_BYTES,
      },
    }
  }
}
function make(data: Issued = renew()) {
  const socket = new Socket()
  const dial = vi.fn(() => socket as unknown as WebSocket)
  const authority = { authorize: vi.fn(async () => data), revoke: vi.fn(async () => {}) }
  const pending: { data: Uint8Array; done: () => void }[] = []
  const phases: Phase[] = []
  const stream = new Stream({
    authority,
    request,
    endpoint,
    permits: policy(endpoint, 'localhost'),
    socket: dial,
    write: (data, done) => pending.push({ data, done }),
    notify: (p) => phases.push(p),
  })
  return { stream, phases, pending, socket, dial, authority }
}
async function active() {
  const owner = make()
  await owner.stream.start()
  owner.socket.onopen!()
  owner.socket.text(owner.socket.ready())
  return owner
}

afterEach(() => {
  vi.useRealTimers()
})
describe('destination and authorization boundaries', () => {
  it.each([
    endpoint + '?secret',
    endpoint.replace('relay.', 'foreign.'),
    endpoint.replace('/ws/', ':100/ws/'),
  ])('never dials a substituted destination', async (url) => {
    const { stream, dial, authority, phases } = make({ ...renew(), relay_url: url })
    await stream.start()
    expect(dial).not.toHaveBeenCalled()
    expect(authority.revoke).toHaveBeenCalledWith(grant.session_id)
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'unapproved' })
  })
  it('never sends a ticket over an unexpectedly redirected socket', async () => {
    const { stream, socket } = make()
    await stream.start()
    socket.url = 'wss://another.invalid/ws/v1/terminal'
    socket.onopen!()
    expect(socket.frames).toHaveLength(0)
    expect(socket.close).toHaveBeenCalledOnce()
  })
  it('checks expiration again before attach', async () => {
    vi.useFakeTimers()
    const { stream, socket, phases } = make({
      ...renew(),
      expires_at: new Date(Date.now() + 1500).toISOString(),
    })
    await stream.start()
    vi.advanceTimersByTime(1500)
    socket.onopen!()
    expect(socket.frames).toHaveLength(0)
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'expired' })
  })
  it('cancels a late grant once and never dials after dispose', async () => {
    const { stream, dial, authority } = make()
    const starting = stream.start()
    stream.dispose()
    await starting
    stream.dispose()
    await stream.start()
    expect(authority.authorize).toHaveBeenCalledOnce()
    expect(authority.revoke).toHaveBeenCalledOnce()
    expect(dial).not.toHaveBeenCalled()
  })
  it('does not forward input or resize until a matching ready is received', async () => {
    const { stream, socket } = make()
    await stream.start()
    socket.onopen!()
    stream.input(new Uint8Array([3]))
    stream.resize({ cols: 91, rows: 27 })
    expect(socket.frames).toHaveLength(1)
    const first = JSON.parse(String(socket.frames[0]))
    expect(first).toMatchObject({
      type: 'session.attach',
      payload: { ticket: grant.ticket, session_id: grant.session_id },
    })
    expect(first).not.toHaveProperty('csrf_token')
    socket.text(socket.ready())
    expect(JSON.parse(String(socket.frames[1]))).toMatchObject({
      type: 'terminal.resize',
      payload: { cols: 91, rows: 27 },
    })
    stream.dispose()
  })
  it.each(['id', 'size', 'session', 'early-data', 'repeated-ready'])(
    'terminates on invalid %s',
    async (mode) => {
      const { stream, socket, phases, pending } = make()
      await stream.start()
      socket.onopen!()
      const ready = socket.ready()
      if (mode === 'id') ready.request_id = crypto.randomUUID()
      if (mode === 'size') ready.payload.cols = 90
      if (mode === 'session') ready.payload.session_id = crypto.randomUUID()
      if (mode === 'early-data') socket.receive(new ArrayBuffer(1))
      if (mode === 'repeated-ready') socket.text(ready)
      socket.text(ready)
      expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'invalid' })
      expect(pending).toHaveLength(0)
      expect(socket.close).toHaveBeenCalledOnce()
    },
  )
  it('enforces an absolute setup timeout', async () => {
    vi.useFakeTimers()
    const { stream, socket, phases } = make()
    await stream.start()
    socket.onopen!()
    vi.advanceTimersByTime(25_000)
    socket.text(socket.ready())
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'interrupted' })
  })
})
describe('terminal bytes, flow control and termination', () => {
  it('preserves raw bytes and ACKs only after xterm consumption', async () => {
    vi.useFakeTimers()
    const { stream, socket, pending } = await active()
    for (const part of contract.vectors.relay)
      socket.receive(Uint8Array.from(Buffer.from(part, 'hex')).buffer)
    expect(pending.map((row) => Buffer.from(row.data).toString('hex'))).toEqual(
      contract.vectors.relay,
    )
    vi.advanceTimersByTime(150)
    expect(socket.frames).toHaveLength(1)
    for (const row of pending) row.done()
    vi.advanceTimersByTime(99)
    expect(socket.frames).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(JSON.parse(String(socket.frames.at(-1)))).toEqual({
      v: 1,
      type: 'terminal.ack',
      payload: { consumed_bytes: String(pending.reduce((n, row) => n + row.data.length, 0)) },
    })
    const index = socket.frames.length
    for (const part of contract.vectors.client) stream.input(Buffer.from(part, 'hex'))
    expect(socket.frames.slice(index).map((data) => Buffer.from(data).toString('hex'))).toEqual(
      contract.vectors.client,
    )
    stream.dispose()
  })
  it('reports cumulative bytes immediately at 64 KiB', async () => {
    vi.useFakeTimers()
    const { stream, socket, pending } = await active()
    for (let i = 0; i < 4; i++) {
      socket.receive(new ArrayBuffer(FRAME_BYTES))
      pending.at(-1)!.done()
    }
    vi.advanceTimersByTime(200)
    expect(socket.frames.slice(1).map((s) => JSON.parse(String(s)).payload.consumed_bytes)).toEqual(
      ['65536', '131072'],
    )
    stream.dispose()
  })
  it('does not accept data beyond the unacknowledged window', async () => {
    const { socket, phases, pending } = await active()
    for (let i = 0; i < OUTPUT_BYTES / FRAME_BYTES; i++)
      socket.receive(new ArrayBuffer(FRAME_BYTES))
    expect(phases.at(-1)).toEqual({ kind: 'active' })
    socket.receive(new ArrayBuffer(1))
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'invalid' })
    pending[0]!.done()
    expect(socket.frames).toHaveLength(1)
  })
  it('does not consume a frame larger than 32 KiB', async () => {
    const { socket, phases, pending } = await active()
    socket.receive(new ArrayBuffer(FRAME_BYTES + 1))
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'invalid' })
    expect(pending).toHaveLength(0)
  })
  it('splits a paste without truncating and rejects an oversized paste as a unit', async () => {
    vi.useFakeTimers()
    const { stream, socket, phases } = await active()
    expect(stream.input(new Uint8Array(INPUT_BYTES))).toBe(true)
    expect(socket.frames.slice(1).map((chunk) => (chunk as Uint8Array).length)).toEqual([
      FRAME_BYTES,
      FRAME_BYTES,
    ])
    vi.advanceTimersByTime(3000)
    socket.bufferedAmount = 2
    expect(stream.input(new Uint8Array(INPUT_BYTES - 1))).toBe(false)
    expect(socket.frames).toHaveLength(3)
    expect(phases.at(-1)).toEqual({ kind: 'active', inputPaused: true })
    stream.dispose()
  })
  it('rejects oversized wrapped input before sending any part and never appends Return', async () => {
    const { stream, socket } = await active()
    expect(stream.input(new Uint8Array(INPUT_BYTES + 1))).toBe(false)
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(socket.frames).toHaveLength(1)
    stream.resumeInput()
    expect(socket.frames).toHaveLength(1)
    stream.dispose()
  })
  it('stops after a transport failure mid-paste and never retries the prefix or suffix', async () => {
    const { stream, socket, phases } = await active()
    const send = socket.send
    socket.send = (frame) => {
      if (socket.frames.length === 2) throw new Error('transport lost')
      return send(frame)
    }
    expect(stream.input(new Uint8Array(INPUT_BYTES))).toBe(false)
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'interrupted' })
    stream.resumeInput()
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(socket.frames).toHaveLength(2)
    expect(socket.close).toHaveBeenCalledOnce()
  })
  it('counts recently dispatched bytes even with an empty socket and output receipts', async () => {
    vi.useFakeTimers()
    const { stream, socket, pending, phases } = await active()
    const first = new TextEncoder().encode('\x1b[200~' + 'x'.repeat(INPUT_BYTES - 12) + '\x1b[201~')
    expect(stream.input(first)).toBe(true)
    socket.receive(new ArrayBuffer(1))
    pending[0]!.done()
    vi.advanceTimersByTime(100)
    expect(JSON.parse(String(socket.frames.at(-1))).type).toBe('terminal.ack')
    expect(socket.bufferedAmount).toBe(0)
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(phases.at(-1)).toMatchObject({ kind: 'active', inputPaused: true })
    stream.resumeInput()
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    stream.resize({ cols: 93, rows: 33 })
    expect(JSON.parse(String(socket.frames.at(-1))).type).toBe('terminal.resize')
    vi.advanceTimersByTime(3000)
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(socket.frames.filter((f) => typeof f !== 'string')).toHaveLength(2)
    stream.resumeInput()
    expect(phases.at(-1)).toEqual({ kind: 'active' })
    expect(stream.input(Uint8Array.of(3))).toBe(true)
    expect(socket.frames.at(-1)).toEqual(Uint8Array.of(3))
    stream.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects a whole second paste and blocks Return even when a small key would fit', async () => {
    vi.useFakeTimers()
    const { stream, socket, phases } = await active()
    expect(stream.input(new Uint8Array(FRAME_BYTES))).toBe(true)
    vi.advanceTimersByTime(990)
    expect(stream.input(new Uint8Array(FRAME_BYTES - 1))).toBe(true)
    vi.advanceTimersByTime(20)
    vi.setSystemTime(Date.now() + 86400000)
    expect(stream.input(new Uint8Array(FRAME_BYTES + 2))).toBe(false)
    socket.text({
      v: 1,
      type: 'error',
      payload: { code: 'relay.unavailable', fatal: false, retryable: false },
    })
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(socket.frames.filter((f) => typeof f !== 'string')).toHaveLength(2)
    stream.resumeInput()
    expect(phases.at(-1)).toEqual({ kind: 'active', warning: 'relay.unavailable' })
    stream.close()
    stream.resumeInput()
    expect(stream.input(Uint8Array.of(13))).toBe(false)
    expect(JSON.parse(String(socket.frames.at(-1))).type).toBe('session.close')
    stream.dispose()
  })
  it('consumes a rejected snippet confirmation once without queuing it or leaking across tabs', async () => {
    vi.useFakeTimers()
    const { stream, socket } = await active()
    const other = await active()
    expect(stream.input(new Uint8Array(INPUT_BYTES - 2047))).toBe(true)
    const text = 'z'.repeat(2048)
    const confirm = confirmOnce(
      {
        signal: new AbortController().signal,
        title: 'A',
        subtitle: 'B',
        tab: '1',
        paste: (value) =>
          stream.input(new TextEncoder().encode(value)) || (stream.inputPaused ? 'paused' : false),
      },
      text,
    )
    expect(confirm()).toBe('paused')
    expect(other.stream.input(Uint8Array.of(3))).toBe(true)
    vi.advanceTimersByTime(3000)
    stream.resumeInput()
    expect(confirm()).toBe(false)
    expect(socket.frames.filter((f) => typeof f !== 'string')).toHaveLength(2)
    stream.dispose()
    other.stream.dispose()
  })
  it('reports terminal backlog and timeouts without assuming a transfer direction', () => {
    expect(issueText('terminal.slow_consumer', (zh) => zh)).toMatch(/积压.*超时/)
    expect(issueText('terminal.slow_consumer', (_, en) => en)).toMatch(/backlog.*timed out/i)
  })
  it('drops late callbacks and never reconnects or replays after a socket failure', async () => {
    const { stream, socket, phases, dial, pending } = await active()
    socket.receive(new ArrayBuffer(1))
    socket.onclose!()
    pending[0]!.done()
    stream.input(new Uint8Array([3]))
    await stream.start()
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'interrupted' })
    expect(dial).toHaveBeenCalledOnce()
    expect(socket.frames).toHaveLength(1)
  })
  it('honors the fatal flag and strips unknown error codes', async () => {
    const { stream, socket, phases } = await active()
    const failure = {
      v: 1,
      type: 'error',
      payload: { code: 'future.example', retryable: true, fatal: false },
    }
    socket.text(failure)
    expect(phases.at(-1)).toEqual({ kind: 'active', warning: 'unknown' })
    failure.payload.fatal = true
    socket.text(failure)
    expect(phases.at(-1)).toEqual({ kind: 'failed', issue: 'unknown' })
    stream.dispose()
    expect(socket.close).toHaveBeenCalledOnce()
  })
  it('holds input and ignores late consumption while permission is revoked', async () => {
    const { stream, socket, pending, authority, phases } = await active()
    socket.receive(new ArrayBuffer(6))
    await stream.revoke()
    pending[0]!.done()
    stream.input(new Uint8Array([3]))
    socket.text({ v: 1, type: 'session.closed', payload: { reason: 'revoked' } })
    stream.dispose()
    expect(authority.revoke).toHaveBeenCalledOnce()
    expect(socket.frames).toHaveLength(1)
    expect(phases.at(-1)).toEqual({ kind: 'closed', reason: 'revoked' })
  })
  it('closes once and does not accept a keyboard event after disconnect', async () => {
    const { stream, socket, phases } = await active()
    stream.close()
    stream.close()
    stream.input(new Uint8Array([3]))
    expect(socket.frames).toHaveLength(2)
    expect(JSON.parse(String(socket.frames[1]))).toEqual({
      v: 1,
      type: 'session.close',
      payload: { reason: 'user' },
    })
    socket.text({ v: 1, type: 'session.closed', payload: { reason: 'user' } })
    expect(phases.at(-1)).toEqual({ kind: 'closed', reason: 'user' })
  })
  it('shows the exit code and releases the socket, never revoking a completed session', async () => {
    const { stream, socket, phases, authority } = await active()
    socket.text({ v: 1, type: 'session.closed', payload: { reason: 'exit', exit_code: 7 } })
    stream.dispose()
    expect(phases.at(-1)).toEqual({ kind: 'closed', reason: 'exit', exitCode: 7 })
    expect(authority.revoke).not.toHaveBeenCalled()
  })
})
