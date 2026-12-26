import { ApiProblem } from '../api/client'
import type { Authority } from './gateway'
import {
  type ClientMessage,
  type Create,
  type Dimensions,
  type Issued,
  type Reason,
  type RelayCode,
  decode,
  dimensions,
  encodeClient,
  FRAME_BYTES,
  INPUT_BYTES,
  OUTPUT_BYTES,
  ProtocolFault,
  relaySchema,
  U64_MAX,
} from './wire'

export type Issue =
  | RelayCode
  | 'invalid'
  | 'unapproved'
  | 'expired'
  | 'uncertain'
  | 'unavailable'
  | 'denied'
  | 'overload'
  | 'interrupted'
export type Phase =
  | { kind: 'authorizing' | 'connecting' | 'closing' }
  | { kind: 'active'; warning?: RelayCode; inputPaused?: true }
  | { kind: 'failed'; issue: Issue }
  | { kind: 'closed'; reason: Reason; exitCode?: number }

interface Options {
  authority: Authority
  request: Create
  endpoint: string
  permits: (raw: string) => boolean
  socket?: (url: string) => WebSocket
  notify: (phase: Phase) => void
  write: (data: Uint8Array, consumed: () => void) => void
}
type Timer = ReturnType<typeof setTimeout>
const INPUT_HOLD_MS = 1000
const sizeChanged = (a: Dimensions, b: Dimensions) => a.cols !== b.cols || a.rows !== b.rows

// One owner per PTY. A stopped owner is never reused, even when the user
// reconnects to the same device from the same browser tab.
export class Stream {
  private readonly options: Options
  private readonly id = crypto.randomUUID()
  private readonly stop = new AbortController()
  private setupEnd = 0
  private socket?: WebSocket
  private phase: Phase = { kind: 'authorizing' }
  private started = false
  private stopped = false
  private timer?: Timer
  private grant?: Issued
  private sessionId?: string
  private desired: Dimensions
  private sentSize: Dimensions
  private received = 0n
  private consumed = 0n
  private reported = 0n
  private ackTimer?: Timer
  private inputTimer?: Timer
  private recentInput = 0
  private revoking = false

  constructor(options: Options) {
    this.options = options
    this.desired = options.request.terminal
    this.sentSize = this.desired
  }
  private change(next: Phase) {
    if (next.kind !== 'active') clearTimeout(this.inputTimer)
    this.phase = next
    this.options.notify(next)
  }
  private cancelGrant() {
    if (!this.sessionId || this.revoking) return
    this.revoking = true
    void this.options.authority.revoke(this.sessionId).catch(() => {})
  }
  private finish(result: Phase, abortGrant = false) {
    if (this.stopped) return
    this.stopped = true
    this.stop.abort()
    this.grant = undefined
    clearTimeout(this.timer)
    clearTimeout(this.ackTimer)
    const ws = this.socket
    if (ws) {
      ws.onmessage = null
      ws.onopen = null
      ws.onclose = null
      ws.onerror = null
      ws.close()
      this.socket = undefined
    }
    if (abortGrant) this.cancelGrant()
    this.change(result)
  }
  private fail(issue: Issue) {
    this.finish({ kind: 'failed', issue }, true)
  }
  private validDestination(endpoint: string) {
    return this.options.endpoint === endpoint && this.options.permits(endpoint)
  }
  async start() {
    if (this.started || this.stopped) return
    this.started = true
    if (!this.validDestination(this.options.endpoint)) {
      this.fail('unapproved')
      return
    }
    try {
      const grant = await this.options.authority.authorize(this.options.request, this.stop.signal)
      this.sessionId = grant.session_id
      if (this.stopped) {
        this.cancelGrant()
        return
      }
      if (!this.validDestination(grant.relay_url)) {
        this.fail('unapproved')
        return
      }
      if (Date.parse(grant.expires_at) <= Date.now()) {
        this.fail('expired')
        return
      }
      this.setupEnd = performance.now() + 25_000
      this.grant = grant
      this.change({ kind: 'connecting' })
      const ws = (this.options.socket ?? ((url) => new WebSocket(url)))(grant.relay_url)
      this.socket = ws
      ws.binaryType = 'arraybuffer'
      this.timer = setTimeout(() => this.fail('interrupted'), 25_000)
      ws.onopen = () => this.attach()
      ws.onmessage = (event) => this.receive(event.data)
      ws.onerror = ws.onclose = () => this.fail('interrupted')
    } catch (e) {
      if (e instanceof ApiProblem && e.code === 'uncertain') this.fail('uncertain')
      else if (e instanceof ApiProblem && e.status === 403) this.fail('denied')
      else this.fail(e instanceof ProtocolFault ? 'invalid' : 'unavailable')
    }
  }
  private attach() {
    if (this.stopped) return
    if (performance.now() >= this.setupEnd) {
      this.fail('interrupted')
      return
    }
    const grant = this.grant
    this.grant = undefined
    if (
      !grant ||
      !this.validDestination(grant.relay_url) ||
      this.socket?.url !== new URL(grant.relay_url).href
    ) {
      this.fail('unapproved')
      return
    }
    if (Date.parse(grant.expires_at) <= Date.now()) {
      this.fail('expired')
      return
    }
    this.send({
      v: 1,
      type: 'session.attach',
      request_id: this.id,
      payload: { session_id: grant.session_id, ticket: grant.ticket },
    })
  }
  private send(message: ClientMessage) {
    if (this.stopped) return
    const ws = this.socket
    if (!ws || ws.readyState !== 1) {
      this.fail('interrupted')
      return
    }
    try {
      ws.send(encodeClient(message))
    } catch {
      this.fail('interrupted')
    }
  }
  private receive(data: unknown) {
    if (this.stopped) return
    if (this.phase.kind === 'connecting' && performance.now() >= this.setupEnd) {
      this.fail('interrupted')
      return
    }
    try {
      if (data instanceof ArrayBuffer) {
        if (this.phase.kind === 'closing') return
        if (this.phase.kind !== 'active' || data.byteLength > FRAME_BYTES) throw new ProtocolFault()
        if (!data.byteLength) return
        const length = BigInt(data.byteLength)
        const before = this.received
        this.received += length
        if (this.received > U64_MAX || this.received - this.reported > BigInt(OUTPUT_BYTES))
          throw new ProtocolFault()
        this.options.write(new Uint8Array(data), () => this.didConsume(before, length))
        return
      }
      if (typeof data !== 'string') throw new ProtocolFault()
      const message = decode(data, relaySchema)
      if (message.type === 'session.closed') {
        this.finish({
          kind: 'closed',
          reason: message.payload.reason,
          exitCode: message.payload.exit_code,
        })
      } else if (message.type === 'error') {
        if (message.request_id !== undefined && message.request_id !== this.id)
          throw new ProtocolFault()
        if (message.payload.fatal) this.fail(message.payload.code)
        else if (this.phase.kind === 'active')
          this.change({ ...this.phase, warning: message.payload.code })
      } else {
        const payload = message.payload
        if (
          this.phase.kind !== 'connecting' ||
          this.grant ||
          message.request_id !== this.id ||
          payload.session_id !== this.sessionId ||
          sizeChanged(payload, this.options.request.terminal)
        )
          throw new ProtocolFault()
        clearTimeout(this.timer)
        this.change({ kind: 'active' })
        this.resize(this.desired)
      }
    } catch {
      this.fail('invalid')
    }
  }
  private didConsume(before: bigint, bytes: bigint) {
    if (this.stopped || this.phase.kind !== 'active') return
    if (before !== this.consumed) {
      this.fail('invalid')
      return
    }
    this.consumed += bytes
    if (this.consumed - this.reported >= 65536n) this.ack()
    else this.ackTimer ??= setTimeout(() => this.ack(), 100)
  }
  private ack() {
    clearTimeout(this.ackTimer)
    this.ackTimer = undefined
    if (this.stopped || this.phase.kind !== 'active' || this.reported === this.consumed) return
    this.reported = this.consumed
    this.send({ v: 1, type: 'terminal.ack', payload: { consumed_bytes: this.reported.toString() } })
  }

  resize(value: Dimensions) {
    if (this.stopped || !dimensions.safeParse(value).success) return
    this.desired = value
    if (this.phase.kind !== 'active' || !sizeChanged(value, this.sentSize)) return
    this.sentSize = value
    this.send({ v: 1, type: 'terminal.resize', payload: value })
  }

  // V1 acknowledges output only. Keep a short history of dispatched input
  // even after bufferedAmount drains. A single timer retires only the bytes
  // already present when armed. Later sends stay for the following interval.
  private holdInput(bytes: number) {
    this.recentInput += bytes
    if (this.inputTimer !== undefined) return
    const batch = this.recentInput
    this.inputTimer = setTimeout(() => {
      this.inputTimer = undefined
      if (this.stopped || this.phase.kind !== 'active') return
      this.recentInput -= batch
      if (this.recentInput) this.holdInput(0)
    }, INPUT_HOLD_MS)
  }
  get inputPaused() {
    return this.phase.kind === 'active' && !!this.phase.inputPaused
  }
  resumeInput() {
    if (this.stopped || this.phase.kind !== 'active' || !this.phase.inputPaused) return
    this.change({ kind: 'active', warning: this.phase.warning })
  }
  input(bytes: Uint8Array): boolean {
    if (this.stopped || this.phase.kind !== 'active' || this.phase.inputPaused || !bytes.length)
      return false
    const ws = this.socket
    if (!ws || ws.readyState !== 1) {
      this.fail('interrupted')
      return false
    }
    if (Math.max(ws.bufferedAmount, this.recentInput) + bytes.byteLength > INPUT_BYTES) {
      // Reject the entire event. A subsequent Return could execute an
      // incomplete line, so only an explicit user action can resume input.
      this.change({ ...this.phase, inputPaused: true })
      return false
    }
    try {
      for (let i = 0; i < bytes.length; i += FRAME_BYTES) ws.send(bytes.slice(i, i + FRAME_BYTES))
      this.holdInput(bytes.byteLength)
      return true
    } catch {
      this.fail('interrupted')
      return false
    }
  }

  async revoke() {
    if (this.stopped || !this.sessionId || this.revoking) return
    this.revoking = true
    this.change({ kind: 'closing' })
    clearTimeout(this.ackTimer)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail('interrupted'), 10000)
    try {
      await this.options.authority.revoke(this.sessionId)
    } catch (e) {
      this.fail('uncertain')
      throw e
    }
  }

  close() {
    if (this.stopped || this.phase.kind === 'closing') return
    if (this.phase.kind !== 'active') {
      this.finish({ kind: 'closed', reason: 'user' }, true)
      return
    }
    this.change({ kind: 'closing' })
    clearTimeout(this.ackTimer)
    this.timer = setTimeout(() => this.fail('interrupted'), 5000)
    this.send({ v: 1, type: 'session.close', payload: { reason: 'user' } })
  }

  dispose() {
    if (this.stopped) return
    this.close()
    this.finish({ kind: 'closed', reason: 'user' }, true)
  }
}
