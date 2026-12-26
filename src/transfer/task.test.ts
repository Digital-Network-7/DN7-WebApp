import { afterEach, expect, it, vi } from 'vitest'
import { download, grant, id, ids, origin, report, target } from '../../tests/file-helpers'
import { ApiProblem } from '../api/client'
import { memoryLimit, output, receive, type Sink } from './download'
import { Task, type Control, type Selection } from './task'
import type { Operation } from './wire'
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const upload: Selection = { operation: 'upload', file: new File(['abc'], 'new'), path: 'new' }
const get: Selection = { operation: 'download', path: 'new', bytes: '3' }
function control(op: Operation = 'upload') {
  return {
    issue: vi.fn<Control['issue']>().mockResolvedValue(grant(op)),
    recover: vi.fn<Control['recover']>().mockResolvedValue(report(op, 'pending', 0, 0)),
    reconcile: vi.fn<Control['reconcile']>(),
    status: vi.fn<Control['status']>().mockResolvedValue(report(op)),
    cancel: vi.fn<Control['cancel']>().mockResolvedValue(report(op, 'cancelled', 0, 1)),
  }
}
it('releases a definitive pre-creation refusal without replay or reconciliation', async () => {
  const api = control()
  api.issue.mockRejectedValue(new ApiProblem('relay_unavailable', 503))
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(task.phase).toBe('failed')
  expect(task.issue).toBe('not-created')
  expect(api.issue).toHaveBeenCalledOnce()
  expect(api.recover).not.toHaveBeenCalled()
  expect(api.reconcile).not.toHaveBeenCalled()
})
it.each([
  new ApiProblem('not_found', 404),
  new ApiProblem('method_not_allowed', 405),
  new ApiProblem('operation_conflict', 409),
  new ApiProblem('timeout'),
])(
  'keeps an unresolved creation blocked when explicit reconciliation fails with %o',
  async (error) => {
    const api = control()
    api.issue.mockRejectedValue(error)
    api.recover
      .mockRejectedValueOnce(new ApiProblem('unavailable', 404))
      .mockRejectedValue(new ApiProblem('not_found', 404))
    api.reconcile.mockRejectedValue(error)
    const task = new Task(target, upload, api, vi.fn())
    await task.start()
    expect(task.phase).toBe('review')
    expect(task.canResolveCreation).toBe(false)
    await task.resolveCreation()
    await task.verify()
    expect(task.canResolveCreation).toBe(true)
    expect(api.reconcile).not.toHaveBeenCalled()
    await Promise.all([task.resolveCreation(), task.resolveCreation(), task.verify()])
    expect(api.reconcile).toHaveBeenCalledExactlyOnceWith(api.issue.mock.calls[0]![0])
    expect(task.phase).toBe('review')
    expect(api.cancel).not.toHaveBeenCalled()
    expect(api.issue).toHaveBeenCalledOnce()
  },
)
it('retains a reconciled upload status without a ticket, replay or cancellation of a possible commit', async () => {
  const api = control()
  api.issue.mockRejectedValue(new ApiProblem('network'))
  api.recover.mockRejectedValue(new ApiProblem('not_found', 404))
  api.reconcile
    .mockResolvedValueOnce({ created: true, status: report('download') })
    .mockResolvedValueOnce({ created: true, status: report('upload', 'uncertain') })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  await task.resolveCreation()
  expect(task.phase).toBe('review')
  expect(task.remoteId).toBeUndefined()
  await task.resolveCreation()
  expect(task.phase).toBe('uncertain')
  expect(task.remoteId).toBe(id)
  await task.verify()
  expect(task.phase).toBe('uncertain')
  expect(task.canResolveCreation).toBe(false)
  task.cancel()
  await task.start()
  expect(fetch).not.toHaveBeenCalled()
  expect(api.cancel).not.toHaveBeenCalled()
  expect(api.issue).toHaveBeenCalledOnce()
})
it('never offers a negative creation check after receiving a grant', async () => {
  const api = control()
  api.issue.mockResolvedValue({ ...grant('upload'), expires_at: '2000-01-01T00:00:00.000Z' })
  api.recover.mockRejectedValue(new ApiProblem('not_found', 404))
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(task.phase).toBe('review')
  expect(task.canResolveCreation).toBe(false)
  await task.resolveCreation()
  expect(api.reconcile).not.toHaveBeenCalled()
})
function local() {
  const stream = {
    write: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    abort: vi.fn().mockResolvedValue(undefined),
  }
  const handle = {
    createWritable: vi.fn().mockResolvedValue(stream),
  } as unknown as FileSystemFileHandle
  return { stream, handle }
}
it('uses read-only recovery when creation was lost and never resends the original intent', async () => {
  const api = control()
  api.issue.mockRejectedValue(new ApiProblem('network'))
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  await Promise.all([task.start(), task.start()])
  expect(api.recover).toHaveBeenCalledWith(api.issue.mock.calls[0]![0])
  expect(task.phase).toBe('review')
  expect(task.remoteId).toBe(id)
  api.status.mockResolvedValue(report('upload', 'cancelled', 0, 0))
  await task.verify()
  await task.start()
  expect(task.phase).toBe('cancelled')
  expect(api.issue).toHaveBeenCalledOnce()
  expect(api.cancel).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})
it('does not issue after explicit cancellation or recover a known denial', async () => {
  const api = control()
  const cancelled = new Task(target, upload, api, vi.fn())
  cancelled.cancel()
  await cancelled.start()
  expect(cancelled.phase).toBe('cancelled')
  expect(api.issue).not.toHaveBeenCalled()
  api.issue.mockRejectedValue(new ApiProblem('transfer_denied', 403))
  const denied = new Task(target, upload, api, vi.fn())
  await denied.start()
  expect(denied.issue).toBe('denied')
  expect(api.recover).not.toHaveBeenCalled()
})
it('cancels a late grant without redeeming it', async () => {
  const api = control()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  const pending = task.start()
  task.cancel()
  task.cancel()
  await pending
  expect(task.phase).toBe('cancelled')
  expect(api.cancel).toHaveBeenCalledExactlyOnceWith(id)
  expect(fetch).not.toHaveBeenCalled()
})
it.each(['pending', 'streaming'] as const)(
  'allows one explicit new cancellation after verifying %s',
  async (phase) => {
    const api = control()
    api.cancel.mockRejectedValueOnce(new ApiProblem('network'))
    const active = report('upload', phase, 0, phase === 'pending' ? 0 : 1)
    api.status
      .mockRejectedValueOnce(new ApiProblem('timeout'))
      .mockResolvedValueOnce({ ...active, transfer_id: ids.identity_id })
      .mockResolvedValueOnce(active)
      .mockRejectedValueOnce(new ApiProblem('network'))
      .mockResolvedValueOnce(active)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const task = new Task(target, upload, api, vi.fn())
    const pending = task.start()
    task.cancel()
    task.cancel()
    await pending
    expect(task.phase).toBe('review')
    expect(task.canCancel).toBe(false)
    await task.verify()
    await task.verify()
    expect(task.canCancel).toBe(false)
    await task.verify()
    expect(task.canCancel).toBe(true)
    await task.verify()
    expect(task.canCancel).toBe(false)
    await task.verify()
    expect(task.canCancel).toBe(true)
    expect(api.cancel).toHaveBeenCalledExactlyOnceWith(id)
    task.cancel()
    task.cancel()
    await vi.waitFor(() => expect(task.phase).toBe('cancelled'))
    expect(api.cancel.mock.calls).toEqual([[id], [id]])
    expect(api.issue).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  },
)
it.each(['committing', 'uncertain', 'succeeded', 'cancelled', 'failed'] as const)(
  'never rearms cancellation after %s',
  async (phase) => {
    const api = control()
    api.cancel.mockRejectedValueOnce(new ApiProblem('network'))
    api.status.mockResolvedValueOnce(report('upload', phase))
    const task = new Task(target, upload, api, vi.fn())
    const pending = task.start()
    task.cancel()
    await pending
    await task.verify()
    expect(task.record?.phase).toBe(phase)
    expect(task.canCancel).toBe(false)
    task.cancel()
    expect(api.cancel).toHaveBeenCalledOnce()
  },
)
it('keeps a committing upload found through recovery read-only', async () => {
  const api = control()
  api.issue.mockRejectedValue(new ApiProblem('network'))
  api.recover.mockResolvedValue(report('upload', 'committing'))
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(task.canCheck).toBe(true)
  expect(task.canCancel).toBe(false)
  task.cancel()
  expect(api.cancel).not.toHaveBeenCalled()
})
it('does not send a ticket or DELETE a substituted transfer after invalid issuance', async () => {
  const api = control()
  const bad = grant('upload', ids.identity_id)
  api.issue.mockResolvedValue({
    ...bad,
    relay_url: bad.relay_url.replace(origin, 'https://other.invalid'),
  })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(api.cancel).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  expect(task.remoteId).toBe(id)
})
it('records indeterminate publication and cleanup, preserving its ID through a failed check', async () => {
  const api = control()
  const uncertain = { ...report('upload', 'uncertain'), cleanup_pending: true }
  api.status.mockResolvedValueOnce(uncertain).mockRejectedValueOnce(new Error())
  const fetch = vi.fn().mockRejectedValue(new Error())
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(task.phase).toBe('uncertain')
  expect(task.canCancel).toBe(false)
  await task.verify()
  task.cancel()
  await task.start()
  expect(task.phase).toBe('uncertain')
  expect(task.remoteId).toBe(id)
  expect(task.record?.cleanup_pending).toBe(true)
  expect(fetch).toHaveBeenCalledOnce()
  expect(api.cancel).not.toHaveBeenCalled()
})
it('distinguishes a confirmed upload from an unverified success response', async () => {
  const api = control()
  const fetch = vi.fn().mockResolvedValue(Response.json(report('upload', 'succeeded', 2)))
  vi.stubGlobal('fetch', fetch)
  api.status.mockRejectedValueOnce(new Error())
  const task = new Task(target, upload, api, vi.fn())
  await task.start()
  expect(task.phase).toBe('review')
  await task.verify()
  expect(task.phase).toBe('succeeded')
  expect(task.transferred).toBe(3n)
  expect(fetch).toHaveBeenCalledOnce()
})
it('shows only confirmed PUT progress and handles cancellation after commit intent', async () => {
  vi.useFakeTimers()
  const api = control()
  api.status
    .mockResolvedValueOnce(report('upload', 'streaming', 2, 2))
    .mockResolvedValueOnce(report('upload', 'committing', 3, 3))
  api.cancel.mockResolvedValue({ ...report('upload', 'uncertain', 3, 3), cleanup_pending: true })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(
      (_, opts) =>
        new Promise((_, reject) =>
          opts!.signal!.addEventListener('abort', () => reject(new Error())),
        ),
    )
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, upload, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(10)
  expect(task.transferred).toBe(0n)
  await vi.advanceTimersByTimeAsync(910)
  expect(task.transferred).toBe(2n)
  await vi.advanceTimersByTimeAsync(910)
  expect(task.phase).toBe('committing')
  task.cancel()
  await pending
  expect(task.phase).toBe('uncertain')
  await vi.advanceTimersByTimeAsync(10000)
  expect(api.status).toHaveBeenCalledTimes(2)
  expect(api.cancel).toHaveBeenCalledOnce()
})
it('commits only after receiving every byte, remote EOF confirmation and a successful local close', async () => {
  vi.useFakeTimers()
  const api = control('download')
  const { handle, stream } = local()
  api.status.mockResolvedValueOnce(report('download', 'streaming', 2, 2))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
  const task = new Task(target, { ...get, handle }, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(100)
  expect(stream.write).toHaveBeenCalledOnce()
  expect(stream.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(150)
  await pending
  expect(stream.close).toHaveBeenCalledOnce()
  expect(stream.abort).not.toHaveBeenCalled()
  expect(task.phase).toBe('succeeded')
})
it('holds the complete writer over transient reads and commits exactly once after exact success', async () => {
  vi.useFakeTimers()
  const api = control('download')
  api.status
    .mockRejectedValueOnce(new ApiProblem('network'))
    .mockRejectedValueOnce(new ApiProblem('unavailable', 503))
    .mockResolvedValueOnce(report('download', 'streaming', 3, 2))
    .mockRejectedValueOnce(new ApiProblem('timeout'))
  const { handle, stream } = local()
  const fetch = vi.fn().mockResolvedValue(download())
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, { ...get, handle }, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(1500)
  expect(task.phase).toBe('confirming')
  expect(stream.write).toHaveBeenCalledOnce()
  expect(stream.abort).not.toHaveBeenCalled()
  expect(stream.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1500)
  await pending
  expect(task.phase).toBe('succeeded')
  expect(stream.close).toHaveBeenCalledOnce()
  expect(api.status).toHaveBeenCalledTimes(5)
  expect(fetch).toHaveBeenCalledOnce()
  expect(api.issue).toHaveBeenCalledOnce()
})
it('bounds retries, discards unconfirmed bytes, and never publishes them on a later manual check', async () => {
  vi.useFakeTimers()
  const api = control('download')
  api.status.mockRejectedValue(new ApiProblem('network'))
  const fetch = vi.fn().mockResolvedValue(download())
  vi.stubGlobal('fetch', fetch)
  const task = new Task(target, get, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(100)
  expect(task.reserved).toBe(3n)
  expect(task.blob).toBeUndefined()
  await vi.advanceTimersByTimeAsync(30000)
  await pending
  expect(task.phase).toBe('review')
  expect(task.reserved).toBe(0n)
  expect(api.status).toHaveBeenCalledTimes(5)
  api.status.mockResolvedValue(report('download'))
  await task.verify()
  expect(task.phase).toBe('failed')
  expect(task.blob).toBeUndefined()
  expect(fetch).toHaveBeenCalledOnce()
})
it('aborts the final status read and drops the writer at the overall deadline', async () => {
  vi.useFakeTimers()
  const api = control('download')
  api.status.mockImplementation(
    (_, signal) =>
      new Promise((_, reject) => {
        signal!.addEventListener('abort', () => reject(new ApiProblem('timeout')))
      }),
  )
  const { handle, stream } = local()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
  const task = new Task(target, { ...get, handle }, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(19999)
  expect(stream.abort).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(stream.abort).toHaveBeenCalledOnce()
  await pending
  expect(stream.close).not.toHaveBeenCalled()
  expect(api.status).toHaveBeenCalledOnce()
  expect(task.phase).toBe('review')
})
it('cancels a retained download during backoff without any later verification or save', async () => {
  vi.useFakeTimers()
  const api = control('download')
  api.status.mockRejectedValueOnce(new ApiProblem('network'))
  const { handle, stream } = local()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
  const task = new Task(target, { ...get, handle }, api, vi.fn())
  const pending = task.start()
  await vi.advanceTimersByTimeAsync(100)
  task.cancel()
  await vi.advanceTimersByTimeAsync(25000)
  await pending
  expect(task.phase).toBe('cancelled')
  expect(api.status).toHaveBeenCalledOnce()
  expect(api.cancel).toHaveBeenCalledOnce()
  expect(stream.abort).toHaveBeenCalledOnce()
  expect(stream.close).not.toHaveBeenCalled()
})
it.each(['denied', 'rate limited', 'mismatch', 'wrong id', 'failed'])(
  'does not retry or publish when final approval is %s',
  async (problem) => {
    const api = control('download')
    if (problem === 'denied') api.status.mockRejectedValueOnce(new ApiProblem('forbidden', 403))
    if (problem === 'rate limited')
      api.status.mockRejectedValueOnce(new ApiProblem('rate_limited', 429))
    if (problem === 'mismatch') api.status.mockResolvedValueOnce(report('download', 'succeeded', 2))
    if (problem === 'wrong id')
      api.status.mockResolvedValueOnce({ ...report('download'), transfer_id: ids.identity_id })
    if (problem === 'failed') api.status.mockResolvedValueOnce(report('download', 'failed'))
    const { handle, stream } = local()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
    const task = new Task(target, { ...get, handle }, api, vi.fn())
    await task.start()
    expect(api.status).toHaveBeenCalledOnce()
    expect(stream.close).not.toHaveBeenCalled()
    expect(stream.abort).toHaveBeenCalledOnce()
    expect(task.phase).toBe(problem === 'mismatch' || problem === 'failed' ? 'failed' : 'review')
  },
)
it.each(['short', 'surplus', 'changed', 'no approval', 'write', 'close'])(
  'discards the temporary file on %s without replay',
  async (problem) => {
    const { handle, stream } = local()
    const api = control('download')
    const response = download(
      new Uint8Array(problem === 'short' ? 2 : problem === 'surplus' ? 4 : 3),
      problem === 'changed' ? 2 : 3,
    )
    if (problem === 'write') stream.write.mockRejectedValue(new Error())
    if (problem === 'close') stream.close.mockRejectedValue(new Error())
    if (problem === 'no approval') api.status.mockResolvedValue(report('download', 'failed'))
    const fetch = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', fetch)
    const task = new Task(target, { ...get, handle }, api, vi.fn())
    await task.start()
    expect(task.phase).toBe('failed')
    expect(task.issue).toBe(
      problem === 'write' || problem === 'close'
        ? 'save'
        : problem === 'changed'
          ? 'changed'
          : 'incomplete',
    )
    if (problem !== 'changed') expect(stream.abort).toHaveBeenCalledOnce()
    if (problem !== 'close') expect(stream.close).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledOnce()
  },
)
it('interrupts a blocked download and discards its local temporary data', async () => {
  const api = control('download')
  const { handle, stream } = local()
  const cancel = vi.fn()
  const response = download(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([1]))
      },
      cancel,
    }),
  )
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  const task = new Task(target, { ...get, handle }, api, (t) => {
    if (t.transferred === 1n) t.cancel()
  })
  await task.start()
  expect(task.phase).toBe('cancelled')
  expect(stream.abort).toHaveBeenCalledOnce()
  expect(cancel).toHaveBeenCalledOnce()
  expect(stream.close).not.toHaveBeenCalled()
})
it('bounds the no-picker fallback by the reserved budget even for a download without list access', async () => {
  const api = control('download')
  const fetch = vi.fn().mockResolvedValueOnce(download()).mockResolvedValueOnce(download())
  vi.stubGlobal('fetch', fetch)
  const direct = { operation: 'download' as const, path: 'test' }
  const task = new Task(
    { ...target, operations: ['download'] },
    { ...direct, available: 9n },
    api,
    vi.fn(),
  )
  expect(task.reserved).toBe(9n)
  await task.start()
  expect(task.phase).toBe('staged')
  expect(task.reserved).toBe(3n)
  expect(await task.blob?.text()).toBe('***')
  const full = new Task(target, { ...direct, available: 2n }, api, vi.fn())
  await full.start()
  expect(full.phase).toBe('failed')
  expect(full.issue).toBe('limit')
  expect(full.blob).toBeUndefined()
  expect(full.reserved).toBe(0n)
  await expect(output(undefined, BigInt(memoryLimit) + 1n)).rejects.toThrow()
  expect(() => new Task(target, { ...get, available: 2n }, api, vi.fn())).toThrow()
})
it('refuses changed bytes locally but accepts valid larger status records within the grant', async () => {
  const api = control('download')
  api.status
    .mockResolvedValueOnce(report('download', 'streaming', 4, 2))
    .mockResolvedValueOnce(report('download', 'succeeded', 5, 3))
  const { handle } = local()
  const response = download(new Uint8Array(5), 5)
  const fetch = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetch)
  const task = new Task({ ...target, max_bytes: '5' }, { ...get, handle }, api, vi.fn())
  await task.start()
  expect(task.phase).toBe('review')
  expect(task.record?.confirmed_bytes).toBe('4')
  expect(task.transferred).toBe(0n)
  expect(task.total).toBe(3n)
  expect(response.bodyUsed).toBe(true)
  await task.verify()
  expect(task.phase).toBe('failed')
  expect(task.issue).toBe('changed')
  expect(task.record?.confirmed_bytes).toBe('5')
  expect(handle.createWritable).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})
it('does not accept a record above the device limit after rejecting a changed download', async () => {
  const api = control('download')
  api.status.mockResolvedValue(report('download', 'succeeded', 6))
  const task = new Task({ ...target, max_bytes: '5' }, get, api, vi.fn())
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download(new Uint8Array(6), 6)))
  await task.start()
  expect(task.phase).toBe('review')
  expect(task.record).toBeUndefined()
  expect(task.blob).toBeUndefined()
  expect(task.reserved).toBe(0n)
})
it('splits oversized reads into sequential writes of at most 64 KiB', async () => {
  const data = new Uint8Array(131073)
  const writes: number[] = []
  const sink: Sink = {
    write: async (bytes) => {
      writes.push(bytes.byteLength)
    },
    finish: vi.fn(),
    abort: vi.fn(),
  }
  const progress = vi.fn()
  await receive(
    download(data, data.length),
    BigInt(data.length),
    sink,
    new AbortController().signal,
    progress,
  )
  expect(writes).toEqual([65536, 65536, 1])
  expect(progress.mock.calls.map(([n]) => n)).toEqual([65536n, 131072n, 131073n])
  expect(sink.finish).not.toHaveBeenCalled()
})
