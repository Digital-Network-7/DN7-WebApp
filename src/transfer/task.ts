import { ApiProblem } from '../api/client'
import { decimal, ensure, ProtocolFault } from '../api/wire'
import { TransferApi, dataRequest, intent, type Intent } from './api'
import { LocalWriteFailure, memoryLimit, output, receive, type Sink } from './download'
import {
  checkStatus,
  destination,
  type Entry,
  type Operation,
  type Status,
  type Target,
} from './wire'

export type Phase =
  | 'authorizing'
  | 'streaming'
  | 'committing'
  | 'saving'
  | 'checking'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'review'
  | 'uncertain'
  | 'staged'
type Issue = 'grant' | 'denied' | 'invalid' | 'save' | 'incomplete' | 'limit' | 'lost'
export type Selection =
  | { operation: 'list'; path: string }
  | { operation: 'upload'; path: string; file: File }
  | {
      operation: 'download'
      path: string
      bytes?: string
      handle?: FileSystemFileHandle
      available?: bigint
    }
export type Control = Pick<TransferApi, 'issue' | 'status' | 'cancel' | 'recover'>

const pollEvery = 900
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export class Task {
  readonly key = crypto.randomUUID()
  readonly operation: Operation
  readonly path: string
  private size?: bigint
  readonly limit: bigint
  get total() {
    return this.size
  }
  get reserved() {
    return this.buffered && (this.active || this.blob) ? (this.size ?? this.limit) : 0n
  }
  readonly buffered: boolean
  phase: Phase = 'authorizing'
  issue?: Issue
  transferred = 0n
  remoteId?: string
  record?: Status
  entries?: Entry[]
  blob?: Blob
  private selection?: Selection
  private readonly intent: Intent
  private readonly stop = new AbortController()
  private checking = false
  private started = false
  private timer?: ReturnType<typeof setTimeout>
  private polling?: AbortController
  private sent = false
  private cancelled = false
  private cancellation?: Promise<Status | undefined>
  private uploadOutcome?: Status

  constructor(
    readonly target: Target,
    selection: Selection,
    private readonly api: Control,
    private readonly changed: (task: Task) => void,
  ) {
    this.operation = selection.operation
    this.path = selection.path
    this.selection = selection
    this.buffered = selection.operation === 'download' && !selection.handle
    const basic = {
      device_id: target.device_id,
      identity_id: target.identity_id,
      path: selection.path,
    }
    if (selection.operation === 'upload') ensure(Number.isSafeInteger(selection.file.size))
    this.limit = BigInt(target.max_bytes)
    if (selection.operation === 'download' && !selection.handle) {
      const available = selection.available ?? BigInt(memoryLimit)
      ensure(available >= 0n && available <= BigInt(memoryLimit))
      if (available < this.limit) this.limit = available
    }
    this.size =
      selection.operation === 'upload'
        ? BigInt(selection.file.size)
        : selection.operation === 'list'
          ? 0n
          : selection.bytes === undefined
            ? undefined
            : BigInt(decimal.parse(selection.bytes))
    if (this.size !== undefined) ensure(this.size >= 0n && this.size <= this.limit)
    this.intent = intent(
      target,
      selection.operation === 'upload'
        ? { ...basic, operation: 'upload', upload_bytes: String(selection.file.size) }
        : { ...basic, operation: selection.operation },
    )
  }
  get active() {
    return ['authorizing', 'streaming', 'committing', 'saving', 'checking', 'cancelling'].includes(
      this.phase,
    )
  }
  get canCheck() {
    return this.phase === 'review' || this.phase === 'uncertain'
  }
  get canCancel() {
    return (
      !this.cancelled && ['authorizing', 'streaming', 'committing', 'review'].includes(this.phase)
    )
  }
  private set(phase: Phase, issue?: Issue) {
    this.phase = phase
    this.issue = issue
    this.changed(this)
  }
  private apply(record: Status) {
    this.record = checkStatus(
      record,
      this.intent.request,
      this.remoteId,
      this.size ?? this.limit,
      this.record,
    )
    this.remoteId = record.transfer_id
    if (this.operation === 'upload') this.transferred = BigInt(record.confirmed_bytes)
  }
  private pollProgress() {
    const controller = new AbortController()
    this.polling = controller
    const tick = async () => {
      if (controller.signal.aborted || !this.remoteId) return
      try {
        const record = await this.api.status(this.remoteId, controller.signal)
        if (controller.signal.aborted) return
        this.apply(record)
        // A lost PUT response need not keep a confirmed upload open forever.
        // Only this upload poll can resolve a stalled data request.
        if (['succeeded', 'cancelled', 'failed', 'uncertain'].includes(record.phase)) {
          this.uploadOutcome = record
          this.stop.abort()
          return
        }
        if (record.phase === 'committing') this.set('committing')
        else this.changed(this)
      } catch {
        /* A transient read failure is not evidence that a write failed. */
      }
      if (!controller.signal.aborted) this.timer = setTimeout(() => void tick(), pollEvery)
    }
    this.timer = setTimeout(() => void tick(), pollEvery)
  }
  private stopPolling() {
    this.polling?.abort()
    clearTimeout(this.timer)
  }
  private resolve(record: Status) {
    this.apply(record)
    switch (record.phase) {
      case 'cancelled':
        this.set('cancelled')
        break
      case 'failed':
        this.set(
          'failed',
          this.issue === 'save' || this.issue === 'limit' ? this.issue : 'incomplete',
        )
        break
      case 'succeeded':
        // An authority can confirm publication of an upload. Remote delivery
        // alone cannot prove a complete local file or a verified directory.
        if (this.operation === 'upload' && this.sent) this.set('succeeded')
        else
          this.set(
            'failed',
            this.issue === 'save' || this.issue === 'limit' ? this.issue : 'incomplete',
          )
        break
      case 'uncertain':
        this.set('uncertain')
        break
      default:
        this.set('review', 'lost')
    }
  }
  private cancelRemote(id: string) {
    this.cancellation ??= this.api.cancel(id).catch(() => undefined)
    return this.cancellation
  }
  private async reconcile(cancel: boolean) {
    if (this.checking) return
    this.checking = true
    const issue = this.issue
    this.set(cancel ? 'cancelling' : 'checking', issue)
    try {
      if (!this.remoteId) {
        const found = await this.api.recover(this.intent)
        this.apply(found)
        if (!cancel || !['pending', 'streaming', 'committing'].includes(found.phase)) {
          this.resolve(found)
          return
        }
      }
      ensure(this.remoteId)
      const result = cancel
        ? await this.cancelRemote(this.remoteId)
        : await this.api.status(this.remoteId)
      ensure(result)
      this.resolve(result)
    } catch {
      // Only read-only verification can follow an indeterminate commit.
      this.set(this.record?.phase === 'uncertain' ? 'uncertain' : 'review', issue ?? 'lost')
    } finally {
      this.checking = false
    }
  }
  async verify() {
    if (this.canCheck) await this.reconcile(false)
  }
  cancel() {
    if (!this.canCancel) return
    this.cancelled = true
    // Do not wait on a blocked browser write to revoke the remote lease.
    if (this.remoteId) void this.cancelRemote(this.remoteId)
    this.stop.abort()
    this.stopPolling()
    if (this.phase === 'review') void this.reconcile(true)
    else this.set('cancelling')
  }
  private async confirmDownload() {
    const { signal } = this.stop
    ensure(this.remoteId)
    for (let i = 0; i < 5; i++) {
      signal.throwIfAborted()
      const result = await this.api.status(this.remoteId, signal)
      this.apply(result)
      if (result.phase === 'succeeded') {
        ensure(BigInt(result.confirmed_bytes) === this.total)
        return
      }
      ensure(result.phase === 'streaming')
      if (i < 4) await pause(200 * (i + 1), signal)
    }
    throw new ProtocolFault()
  }
  async start() {
    if (this.started) return
    this.started = true
    const input = this.selection!
    this.selection = undefined
    if (this.cancelled) {
      this.set('cancelled')
      return
    }
    const signal = this.stop.signal
    let sink: Sink | undefined
    let saving = false
    try {
      const grant = await this.api.issue(this.intent)
      destination(this.target, this.intent.request, grant)
      this.remoteId = grant.transfer_id
      signal.throwIfAborted()
      this.set('streaming')
      if (input.operation === 'upload') this.pollProgress()
      this.sent = true
      const result = await dataRequest(
        this.target,
        this.intent.request,
        grant,
        signal,
        input.operation === 'upload' ? input.file : undefined,
      )
      this.stopPolling()
      signal.throwIfAborted()
      if (result.kind === 'list') {
        this.entries = result.entries
        this.set('succeeded')
      } else if (result.kind === 'upload') {
        this.resolve(result.record)
      } else {
        ensure(input.operation === 'download')
        const length = decimal.safeParse(result.response.headers.get('Content-Length'))
        ensure(length.success)
        const actual = BigInt(length.data)
        if (actual > this.limit) {
          this.issue = 'limit'
          throw new ProtocolFault()
        }
        ensure(this.size === undefined || this.size === actual)
        this.size = actual
        saving = true
        sink = await output(input.handle, actual)
        saving = false
        await receive(result.response, actual, sink, signal, (bytes) => {
          this.transferred = bytes
          this.changed(this)
        })
        await this.confirmDownload()
        signal.throwIfAborted()
        this.set('saving')
        saving = true
        this.blob = await sink.finish()
        sink = undefined
        this.set(this.blob ? 'staged' : 'succeeded')
      }
    } catch (error) {
      this.stopPolling()
      this.stop.abort()
      if (this.uploadOutcome) {
        this.resolve(this.uploadOutcome)
        return
      }
      if (sink) await sink.abort().catch(() => {})
      if (
        !this.remoteId &&
        error instanceof ApiProblem &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        this.set('failed', error.status === 403 ? 'denied' : 'grant')
        return
      }
      this.issue ??=
        saving || error instanceof LocalWriteFailure
          ? 'save'
          : error instanceof ProtocolFault
            ? 'invalid'
            : 'lost'
      await this.reconcile(this.cancelled || (!this.sent && !!this.remoteId))
    }
  }
}
