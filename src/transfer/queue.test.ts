import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiProblem } from '../api/client'
import { LocaleProvider } from '../ui/locale'
import { Jobs } from './Jobs'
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
    reconcile: vi.fn<Control['reconcile']>(),
    status: vi.fn<Control['status']>().mockResolvedValue(report('download')),
    cancel: vi.fn<Control['cancel']>().mockResolvedValue(report('download', 'cancelled', 0, 1)),
  }
  const queue = new FileQueue(api)
  queue.attach()
  queue.discover(new Map([[host.device_id, host]]))
  queue.open(host)
  return { queue, api }
}
function render(queue: FileQueue, lang: string) {
  vi.stubGlobal('localStorage', { getItem: () => lang })
  return renderToStaticMarkup(
    createElement(LocaleProvider, {
      children: createElement(Jobs, { queue, jobs: queue.snapshot().jobs }),
    }),
  )
}
it('offers a distinct explicit check after a missing lookup, then permits dismissal and a fresh request', async () => {
  const { queue, api } = setup()
  api.issue.mockRejectedValue(new ApiProblem('unavailable', 503))
  api.recover.mockRejectedValue(new ApiProblem('not_found', 404))
  api.reconcile.mockResolvedValue({ created: false })
  await queue.start(host, direct)
  const task = queue.snapshot().jobs[0]!
  await vi.waitFor(() => expect(task.phase).toBe('review'))
  queue.dismiss(task)
  expect(await queue.start(host, direct)).toBe('busy')
  expect(render(queue, 'en')).toContain('Check and block late creation')
  expect(render(queue, 'en')).not.toContain('Dismiss task')
  expect(render(queue, 'zh-CN')).toContain('核对并阻止迟到创建')
  await task.verify()
  expect(api.reconcile).not.toHaveBeenCalled()
  expect(api.issue).toHaveBeenCalledOnce()
  await task.resolveCreation()
  expect(task.phase).toBe('failed')
  expect(render(queue, 'en')).toContain('Dismiss task')
  expect(render(queue, 'zh-CN')).toContain('任务未创建')
  queue.dismiss(task)
  expect(queue.snapshot().jobs).toHaveLength(0)
  expect(await queue.start(host, direct)).toBeUndefined()
  expect(api.issue).toHaveBeenCalledTimes(2)
  expect(api.issue.mock.calls[1]![0].key).not.toBe(api.issue.mock.calls[0]![0].key)
})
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
it('releases the buffer after a size refusal and never reserves it again for a status lookup', async () => {
  const { queue, api } = setup()
  const large = memoryLimit + 1
  api.status
    .mockRejectedValueOnce(new ApiProblem('network'))
    .mockResolvedValueOnce(report('download'))
    .mockResolvedValueOnce(report('download', 'succeeded', large))
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(download(new Uint8Array(), large))
      .mockResolvedValueOnce(download()),
  )
  await queue.start(host, direct)
  const refused = queue.snapshot().jobs[0]!
  await vi.waitFor(() => expect(refused.phase).toBe('review'))
  expect(queue.available).toBe(BigInt(memoryLimit))
  await queue.start(host, { ...direct, path: 'other' })
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]?.phase).toBe('staged'))
  const check = refused.verify()
  expect(queue.available).toBe(BigInt(memoryLimit) - 3n)
  await check
  expect(refused.phase).toBe('failed')
  expect(refused.blob).toBeUndefined()
  expect(queue.blocked(host, direct.path, 'download')).toBe(false)
  expect(render(queue, 'en')).toContain('available')
  expect(render(queue, 'zh-CN')).toContain('可用')
})
it('keeps staged bytes private and reserved while verifying a complete download', async () => {
  const { queue, api } = setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(download()))
  let confirm = () => {}
  api.status.mockReturnValueOnce(
    new Promise((resolve) => {
      confirm = () => resolve(report('download'))
    }),
  )
  await queue.start(host, direct)
  const task = queue.snapshot().jobs[0]!
  await vi.waitFor(() => expect(task.phase).toBe('confirming'))
  expect(queue.available).toBe(BigInt(memoryLimit) - 3n)
  expect(queue.blocked(host, direct.path, 'download')).toBe(true)
  expect(render(queue, 'zh-CN')).toContain('正在核对下载')
  expect(render(queue, 'en')).toContain('Cancel task')
  expect(render(queue, 'en')).not.toContain('Save a copy')
  confirm()
  await vi.waitFor(() => expect(task.phase).toBe('staged'))
  expect(render(queue, 'en')).toContain('Save a copy')
  expect(await task.blob?.text()).toBe('***')
})
it('offers a manual retry after a failed DELETE without replay on revocation or shutdown', async () => {
  const { queue, api } = setup()
  api.cancel.mockRejectedValue(new ApiProblem('network'))
  api.status.mockResolvedValue(report('download', 'pending', 0, 0))
  const started = queue.start(host, direct)
  const task = queue.snapshot().jobs[0]!
  task.cancel()
  await started
  await vi.waitFor(() => expect(task.phase).toBe('review'))
  expect(render(queue, 'en')).not.toContain('Retry cancellation')
  await task.verify()
  expect(render(queue, 'en')).toContain('Retry cancellation')
  expect(render(queue, 'zh-CN')).toContain('再次取消')
  queue.invalidate({ ...catalog, identities: [] })
  queue.shutdown()
  expect(api.cancel).toHaveBeenCalledOnce()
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
it('uses an independent download grant while preserving an uncertain upload and its write lock', async () => {
  const { queue, api } = setup()
  const upload = {
    operation: 'upload' as const,
    path: direct.path,
    file: new File(['abc'], direct.path),
  }
  const readId = '45282f26-4fcc-4461-b5ed-8bdf599f0fbd'
  api.issue.mockResolvedValueOnce(grant('upload')).mockResolvedValueOnce(grant('download', readId))
  api.status
    .mockResolvedValueOnce(report('upload', 'uncertain'))
    .mockResolvedValueOnce({ ...report('download'), transfer_id: readId })
  const response = download()
  response.headers.set('X-DN7-Transfer-Id', readId)
  const fetch = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(response)
  vi.stubGlobal('fetch', fetch)
  await queue.start(host, upload)
  const original = queue.snapshot().jobs[0]!
  await vi.waitFor(() => expect(original.phase).toBe('uncertain'))
  expect(await queue.start(host, upload)).toBe('busy')
  expect(await queue.start(host, direct)).toBeUndefined()
  const read = queue.snapshot().jobs[0]!
  await vi.waitFor(() => expect(read.phase).toBe('staged'))
  expect(read.remoteId).toBe(readId)
  expect(await queue.start(host, direct)).toBe('busy')
  queue.dismiss(read)
  queue.dismiss(original)
  expect(queue.snapshot().jobs).toEqual([original])
  expect(original.remoteId).toBe(id)
  expect(original.phase).toBe('uncertain')
  expect(await queue.start(host, upload)).toBe('busy')
  expect(api.issue).toHaveBeenCalledTimes(2)
  expect(api.issue.mock.calls[0]![0].key).not.toBe(api.issue.mock.calls[1]![0].key)
  expect(api.cancel).not.toHaveBeenCalled()
})
it('does not allow a parallel download while upload creation is still unknown', async () => {
  const { queue, api } = setup()
  api.issue.mockRejectedValue(new ApiProblem('network'))
  api.recover.mockRejectedValue(new ApiProblem('not_found', 404))
  await queue.start(host, {
    operation: 'upload',
    path: direct.path,
    file: new File(['abc'], direct.path),
  })
  await vi.waitFor(() => expect(queue.snapshot().jobs[0]!.phase).toBe('review'))
  expect(await queue.start(host, direct)).toBe('busy')
  expect(api.issue).toHaveBeenCalledOnce()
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
