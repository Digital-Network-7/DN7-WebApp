import { ensure } from '../api/wire'
import { chunkBytes } from './wire'

export const memoryLimit = 32 * 1024 * 1024
type Picker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
export function picker() {
  const choose = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker
  return choose?.bind(window)
}
export class LocalWriteFailure extends Error {}

export interface Sink {
  write: (chunk: Uint8Array) => Promise<void>
  finish: () => Promise<Blob | undefined>
  abort: () => Promise<void>
}
export async function output(
  handle: FileSystemFileHandle | undefined,
  size: bigint,
): Promise<Sink> {
  if (handle) {
    // Request exclusive access where supported. The queue also prevents two
    // active jobs from writing the same local handle within this tab.
    const options = { keepExistingData: false, mode: 'exclusive' }
    const stream = await handle.createWritable(options)
    return {
      write: async (bytes) => stream.write(bytes.slice()),
      finish: async () => {
        await stream.close()
        return undefined
      },
      abort: async () => stream.abort(),
    }
  }
  ensure(size <= BigInt(memoryLimit))
  // One bounded allocation avoids retaining an object per tiny network read.
  const buffer = new Uint8Array(Number(size))
  let used = 0
  return {
    async write(bytes) {
      used += bytes.byteLength
      ensure(used <= memoryLimit && BigInt(used) <= size)
      buffer.set(bytes, used - bytes.byteLength)
    },
    async finish() {
      const blob = new Blob([buffer], { type: 'application/octet-stream' })
      buffer.fill(0)
      return blob
    },
    async abort() {
      buffer.fill(0)
    },
  }
}

// Writes stay sequential and bounded. Only the caller can publish the result
// after exact length, EOF and cancellation checks have all succeeded.
export async function receive(
  response: Response,
  expected: bigint,
  sink: Sink,
  stop: AbortSignal,
  update: (count: bigint) => void,
) {
  ensure(response.headers.get('Content-Length') === expected.toString() && response.body)
  const reader = response.body.getReader()
  let received = 0n
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  stop.addEventListener('abort', cancel, { once: true })
  try {
    while (true) {
      stop.throwIfAborted()
      const { done, value } = await reader.read()
      stop.throwIfAborted()
      if (done) break
      ensure(received + BigInt(value.byteLength) <= expected)
      for (let offset = 0; offset < value.byteLength; offset += chunkBytes) {
        stop.throwIfAborted()
        const part = value.subarray(offset, offset + chunkBytes)
        try {
          await sink.write(part)
        } catch {
          throw new LocalWriteFailure()
        }
        stop.throwIfAborted()
        received += BigInt(part.byteLength)
        update(received)
      }
    }
    ensure(received === expected)
  } catch (error) {
    cancel()
    throw error
  } finally {
    stop.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
