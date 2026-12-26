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
  | 'confirming'
  | 'saving'
  | 'checking'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'review'
  | 'uncertain'
  | 'staged'
type Issue =
  | 'grant'
  | 'denied'
  | 'invalid'
  | 'save'
  | 'incomplete'
  | 'limit'
  | 'changed'
  | 'lost'
  | 'not-created'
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
export type Control = Pick<TransferApi, 'issue' | 'status' | 'cancel' | 'recover' | 'reconcile'>

function creationRefusal(error: unknown): Issue | undefined {
  if (!(error instanceof ApiProblem)) return
  if (error.status === 503 && error.code === 'relay_unavailable') return 'not-created'
  if (
    error.status === 403 &&
    ['forbidden', 'origin_denied', 'csrf_invalid', 'transfer_denied'].includes(error.code)
  )
    return 'denied'
  if (
    (error.status === 400 && error.code === 'invalid_input') ||
    (error.status === 401 && error.code === 'unauthorized') ||
    (error.status === 413 && error.code === 'payload_too_large') ||
    (error.status === 415 && error.code === 'unsupported_media_type') ||
    (error.status === 429 && error.code === 'rate_limited')
  )
    return 'grant'
}

const pollEvery = 900
const confirmationAttempts = 5
const confirmationWindow = 20_000

function transientRead(error: unknown) {
  // Server rate limits carry a 60s wait, outside the confirmation window.
  return (
    error instanceof ApiProblem &&
    ((error.status === 0 && (error.code === 'network' || error.code === 'timeout')) ||
      [408, 500, 502, 503, 504].includes(error.status))
  )
}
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
  private readonly selectedBytes?: bigint
  private readonly authorizedBytes: bigint
  private readonly saveLimit: bigint
  private downloadBytes?: bigint
  private reservation = 0n
  get total() {
    return this.downloadBytes ?? this.selectedBytes
  }
  get reserved() {
    return this.reservation
  }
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
  private receivedGrant = false
  private missing = false
  private timer?: ReturnType<typeof setTimeout>
  private polling?: AbortController
  private sent = false
  private cancelled = false
  private cancellationVerified = false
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
    const basic = {
      device_id: target.device_id,
      identity_id: target.identity_id,
      path: selection.path,
    }
    if (selection.operation === 'upload') ensure(Number.isSafeInteger(selection.file.size))
    this.authorizedBytes = BigInt(target.max_bytes)
    this.saveLimit = this.authorizedBytes
    if (selection.operation === 'download' && !selection.handle) {
      const available = selection.available ?? BigInt(memoryLimit)
      ensure(available >= 0n && available <= BigInt(memoryLimit))
      if (available < this.saveLimit) this.saveLimit = available
    }
    this.selectedBytes =
      selection.operation === 'upload'
        ? BigInt(selection.file.size)
        : selection.operation === 'list'
          ? 0n
          : selection.bytes === undefined
            ? undefined
            : BigInt(decimal.parse(selection.bytes))
    if (this.selectedBytes !== undefined)
      ensure(this.selectedBytes >= 0n && this.selectedBytes <= this.saveLimit)
    if (selection.operation === 'download' && !selection.handle)
      this.reservation = this.selectedBytes ?? this.saveLimit
    this.intent = intent(
      target,
      selection.operation === 'upload'
        ? { ...basic, operation: 'upload', upload_bytes: String(selection.file.size) }
        : { ...basic, operation: selection.operation },
    )
  }
  get active() {
    return [
      'authorizing',
      'streaming',
      'committing',
      'confirming',
      'saving',
      'checking',
      'cancelling',
    ].includes(this.phase)
  }
  get canCheck() {
    return this.phase === 'review' || this.phase === 'uncertain'
  }
  get canResolveCreation() {
    return this.phase === 'review' && this.missing && !this.receivedGrant && !this.remoteId
  }
  get canCancel() {
    if (this.cancelled) return this.canRetryCancel
    if (this.phase === 'review' && this.record?.phase === 'committing') return false
    return (
      !this.canResolveCreation &&
      ['authorizing', 'streaming', 'committing', 'confirming', 'review'].includes(this.phase)
    )
  }
  get canRetryCancel() {
    return this.phase === 'review' && this.cancelled && this.cancellationVerified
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
      // A listing is a snapshot. The Server can legitimately have sent more
      // bytes than that snapshot or than this browser was able to save.
      this.operation === 'download' ? this.authorizedBytes : this.selectedBytes!,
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
  private resolve(record: Status, verified = false) {
    this.apply(record)
    this.cancellationVerified =
      verified && (record.phase === 'pending' || record.phase === 'streaming')
    const localIssue =
      this.issue === 'save' || this.issue === 'limit' || this.issue === 'changed'
        ? this.issue
        : undefined
    switch (record.phase) {
      case 'cancelled':
        this.set('cancelled')
        break
      case 'failed':
        this.set('failed', localIssue ?? 'incomplete')
        break
      case 'succeeded':
        // An authority can confirm publication of an upload. Remote delivery
        // alone cannot prove a complete local file or a verified directory.
        if (this.operation === 'upload') this.set(this.sent ? 'succeeded' : 'uncertain')
        else this.set('failed', localIssue ?? 'incomplete')
        break
      case 'uncertain':
        this.set('uncertain')
        break
      default:
        this.set('review', localIssue ?? 'lost')
    }
  }
  private cancelRemote(id: string) {
    this.cancellation ??= this.api.cancel(id).catch(() => undefined)
    return this.cancellation
  }
  private async check(mode: 'read' | 'cancel' | 'creation') {
    if (this.checking) return
    this.checking = true
    this.cancellationVerified = false
    const issue = this.issue
    const cancel = mode === 'cancel'
    this.set(cancel ? 'cancelling' : 'checking', issue)
    try {
      if (mode === 'creation') {
        const result = await this.api.reconcile(this.intent)
        if (result.created) this.resolve(result.status, true)
        else this.set('failed', 'not-created')
        return
      }
      if (!this.remoteId) {
        this.missing = false
        const found = await this.api.recover(this.intent)
        if (!cancel || !['pending', 'streaming'].includes(found.phase)) {
          this.resolve(found, !cancel)
          return
        }
        this.apply(found)
      }
      ensure(this.remoteId)
      const result = cancel
        ? await this.cancelRemote(this.remoteId)
        : await this.api.status(this.remoteId)
      ensure(result)
      this.resolve(result, !cancel)
    } catch (error) {
      // A snapshot can miss an in-flight create. Only a deliberate call to
      // /reconcile can block it. Legacy 404/405 responses prove nothing.
      if (
        mode !== 'creation' &&
        !this.remoteId &&
        error instanceof ApiProblem &&
        error.status === 404 &&
        error.code === 'not_found'
      )
        this.missing = true
      const unconfirmed =
        this.record?.phase === 'uncertain' ||
        (this.operation === 'upload' && this.record?.phase === 'succeeded')
      this.set(unconfirmed ? 'uncertain' : 'review', issue ?? 'lost')
    } finally {
      this.checking = false
    }
  }
  async verify() {
    if (this.canCheck) await this.check('read')
  }
  async resolveCreation() {
    if (this.canResolveCreation) await this.check('creation')
  }
  cancel(source: 'user' | 'cleanup' = 'user') {
    if (!this.canCancel) return
    // Keep the local stop permanent. Only an explicit action after a fresh
    // status check may replace a failed DELETE, never queue cleanup.
    if (this.canRetryCancel) {
      if (source !== 'user') return
      this.cancellation = undefined
      this.cancellationVerified = false
    }
    this.cancelled = true
    // Do not wait on a blocked browser write to revoke the remote lease.
    if (this.remoteId) void this.cancelRemote(this.remoteId)
    this.stop.abort()
    this.stopPolling()
    if (this.phase === 'review') void this.check('cancel')
    else this.set('cancelling')
  }
  private async confirmDownload() {
    ensure(this.remoteId)
    const deadline = new AbortController()
    const signal = AbortSignal.any([this.stop.signal, deadline.signal])
    const timer = setTimeout(() => deadline.abort(), confirmationWindow)
    try {
      for (let attempt = 0; attempt < confirmationAttempts; attempt++) {
        if (attempt) await pause(200 * 2 ** (attempt - 1), signal)
        signal.throwIfAborted()
        let result: Status
        try {
          result = await this.api.status(this.remoteId, signal)
        } catch (error) {
          signal.throwIfAborted()
          if (!transientRead(error)) throw error
          continue
        }
        signal.throwIfAborted()
        this.apply(result)
        if (result.phase === 'succeeded') {
          ensure(BigInt(result.confirmed_bytes) === this.downloadBytes)
          return
        }
        ensure(result.phase === 'streaming')
      }
      throw new ApiProblem('timeout')
    } finally {
      clearTimeout(timer)
    }
  }
  async start() {
    if (this.started) return
    this.started = true
    const input = this.selection!
    this.selection = undefined
    if (this.cancelled) {
      this.reservation = 0n
      this.set('cancelled')
      return
    }
    const signal = this.stop.signal
    let sink: Sink | undefined
    let saving = false
    try {
      const grant = await this.api.issue(this.intent)
      this.receivedGrant = true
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
        if (!length.success) {
          void result.response.body?.cancel().catch(() => {})
          throw new ProtocolFault()
        }
        const actual = BigInt(length.data)
        if (
          actual > this.saveLimit ||
          (this.selectedBytes !== undefined && this.selectedBytes !== actual)
        ) {
          this.issue = actual > this.saveLimit ? 'limit' : 'changed'
          void result.response.body?.cancel().catch(() => {})
          throw new ProtocolFault()
        }
        this.downloadBytes = actual
        if (!input.handle) this.reservation = actual
        saving = true
        sink = await output(input.handle, actual)
        saving = false
        await receive(result.response, actual, sink, signal, (bytes) => {
          this.transferred = bytes
          this.changed(this)
        })
        signal.throwIfAborted()
        this.set('confirming')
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
      this.reservation = 0n
      // A complete but unverified writer has now been discarded. Never issue
      // an extra GET beyond the bound or publish on a later manual check.
      if (this.phase === 'confirming' && !this.cancelled) {
        if (this.record) this.resolve(this.record)
        else this.set('review', 'incomplete')
        return
      }
      const refusal = !this.receivedGrant && creationRefusal(error)
      if (refusal) {
        this.set('failed', refusal)
        return
      }
      this.issue ??=
        saving || error instanceof LocalWriteFailure
          ? 'save'
          : error instanceof ProtocolFault
            ? 'invalid'
            : 'lost'
      await this.check(this.cancelled || (!this.sent && !!this.remoteId) ? 'cancel' : 'read')
    }
  }
}
