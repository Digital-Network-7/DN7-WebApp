import { ensure } from '../api/wire'
import { chunkBytes } from './wire'

export const memoryLimit = 32 * 1024 * 1024
type Picker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
export function picker() {
  const choose = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker
  return choose?.bind(window)
}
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
    const stream = await handle.createWritable()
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
  const buffers: ArrayBuffer[] = []
  let used = 0
  return {
    async write(bytes) {
      used += bytes.byteLength
      ensure(used <= memoryLimit && BigInt(used) <= size)
      buffers.push(bytes.slice().buffer)
    },
    async finish() {
      const blob = new Blob(buffers, { type: 'application/octet-stream' })
      buffers.length = 0
      return blob
    },
    async abort() {
      buffers.length = 0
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
        await sink.write(part)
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
