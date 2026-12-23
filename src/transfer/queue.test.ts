import { afterEach, expect, it, vi } from 'vitest'
import { catalog, download, grant, id, report, target } from '../../tests/file-helpers'
import { memoryLimit } from './download'
import { FileQueue } from './queue'
import type { Control } from './task'
import type { Target } from './wire'

const host: Target = { ...target, operations: ['download', 'upload'] }
const direct = { operation: 'download' as const, path: 'in.txt' }
afterEach(() => vi.unstubAllGlobals())
function setup() {
  const api = {
    issue: vi.fn<Control['issue']>().mockResolvedValue(grant('download')),
    recover: vi.fn<Control['recover']>(),
    status: vi.fn<Control['status']>().mockResolvedValue(report('download')),
    cancel: vi.fn<Control['cancel']>().mockResolvedValue(report('download', 'cancelled', 0, 1)),
  }
  const queue = new FileQueue(api)
  queue.attach()
  queue.discover(new Map([[host.device_id, host]]))
  queue.open(host)
  return { queue, api }
}
it('reserves a shared buffer budget, frees a dismissed Blob, and drops staged data on revocation', async () => {
  const { queue, api } = setup()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => download()),
  )
  const first = queue.start(host, direct)
  expect(queue.available).toBe(0n)
  expect(await queue.start(host, { ...direct, path: 'two', bytes: '1' })).toBe('memory')
  await first
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]?.phase).toBe('staged'))
  expect(queue.available).toBe(BigInt(memoryLimit) - 3n)
  expect(await queue.start(host, direct)).toBe('busy')
  queue.dismiss(queue.snapshot().jobs[0]!)
  expect(queue.available).toBe(BigInt(memoryLimit))
  await queue.start(host, direct)
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]?.phase).toBe('staged'))
  queue.invalidate({ ...catalog, identities: [] })
  expect(queue.snapshot().jobs).toHaveLength(0)
  expect(queue.snapshot().focus).toBeUndefined()
  expect(api.issue).toHaveBeenCalledTimes(2)
})
it('does not authorize after a picker outlives the device grant or sign-out', async () => {
  const { queue, api } = setup()
  queue.invalidate(catalog)
  expect(await queue.start(host, direct)).toBe('stale')
  queue.discover(new Map([[host.device_id, { ...host, identity_version: 2 }]]))
  expect(await queue.start(host, direct)).toBe('stale')
  queue.shutdown()
  queue.discover(new Map([[host.device_id, host]]))
  queue.open(host)
  expect(await queue.start(host, direct)).toBe('stale')
  expect(api.issue).not.toHaveBeenCalled()
})
it('detects local destination aliases before requesting a second ticket', async () => {
  const { queue, api } = setup()
  api.issue.mockImplementation(() => new Promise(() => {}))
  const handle = { isSameEntry: vi.fn().mockResolvedValue(true) } as unknown as FileSystemFileHandle
  await queue.start(host, { ...direct, handle })
  expect(await queue.start(host, { ...direct, path: 'two', handle })).toBe('localBusy')
  expect(await queue.start(host, { ...direct, path: 'two', handle: { ...handle } })).toBe(
    'localBusy',
  )
  expect(api.issue).toHaveBeenCalledOnce()
  queue.shutdown()
})
it('sends DELETE immediately, even if a local file writer is stalled', async () => {
  const { queue, api } = setup()
  let unblock = () => {}
  const writing = new Promise<void>((resolve) => {
    unblock = resolve
  })
  const stream = {
    write: vi.fn().mockReturnValue(writing),
    close: vi.fn(),
    abort: vi.fn().mockResolvedValue(undefined),
  }
  const handle = {
    createWritable: vi.fn().mockResolvedValue(stream),
  } as unknown as FileSystemFileHandle
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
  await queue.start(host, { ...direct, handle })
  await vi.waitFor(() => expect(stream.write).toHaveBeenCalledOnce())
  const job = queue.snapshot().jobs[0]!
  queue.minimize()
  expect(api.cancel).not.toHaveBeenCalled()
  queue.invalidate({ ...catalog, devices: [] })
  expect(api.cancel).toHaveBeenCalledExactlyOnceWith(id)
  expect(job.phase).toBe('cancelling')
  unblock()
  await vi.waitFor(() => expect(job.phase).toBe('cancelled'))
  expect(stream.abort).toHaveBeenCalledOnce()
  expect(stream.close).not.toHaveBeenCalled()
  expect(api.cancel).toHaveBeenCalledOnce()
})
it('withdraws staged files for only one device and preserves other device grants', async () => {
  const { queue, api } = setup()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => download()),
  )
  await queue.start(host, direct)
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]?.phase).toBe('staged'))
  const other = { ...host, device_id: 'f9dfca91-3ed8-4dc4-942e-d0d73f728a1d' }
  queue.discover(
    new Map([
      [host.device_id, host],
      [other.device_id, other],
    ]),
  )
  queue.open(other)
  queue.invalidateDevice(host.device_id)
  expect(queue.snapshot().focus).toBe(other)
  expect(queue.access).toBe(other)
  expect(queue.snapshot().jobs).toHaveLength(0)
  expect(await queue.start(host, direct)).toBe('stale')
  expect(api.issue).toHaveBeenCalledOnce()
  expect(api.cancel).not.toHaveBeenCalled()
})
it('revoking host approval cannot replay a transfer or discard its uncertain outcome', async () => {
  const { queue, api } = setup()
  api.issue.mockResolvedValue(grant('upload'))
  api.cancel.mockResolvedValue(report('upload', 'uncertain', 3, 2))
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(
      (_, options) =>
        new Promise((_, reject) =>
          options!.signal!.addEventListener('abort', () => reject(new Error())),
        ),
    )
  vi.stubGlobal('fetch', fetch)
  await queue.start(host, { operation: 'upload', path: 'memo', file: new File(['abc'], 'memo') })
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  queue.invalidateDevice(host.device_id)
  queue.invalidateDevice(host.device_id)
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]?.phase).toBe('uncertain'))
  queue.invalidateDevice(host.device_id)
  expect(queue.snapshot().jobs[0]?.canCheck).toBe(true)
  expect(queue.snapshot().focus).toBeUndefined()
  expect(api.cancel).toHaveBeenCalledExactlyOnceWith(id)
  expect(api.issue).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
})

it('can resolve a stalled upload using a terminal Server state without replaying data', async () => {
  vi.useFakeTimers()
  try {
    const { queue, api } = setup()
    api.issue.mockResolvedValue(grant('upload'))
    api.status.mockResolvedValue(report('upload'))
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(
        (_, opts) =>
          new Promise((_, reject) =>
            opts!.signal!.addEventListener('abort', () => reject(new Error())),
          ),
      )
    vi.stubGlobal('fetch', fetch)
    await queue.start(host, { operation: 'upload', path: 'new', file: new File(['abc'], 'new') })
    await vi.advanceTimersByTimeAsync(2000)
    expect(queue.snapshot().jobs[0]?.phase).toBe('succeeded')
    expect(fetch).toHaveBeenCalledOnce()
    expect(api.status).toHaveBeenCalledOnce()
    expect(api.cancel).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
