import { z } from 'zod'

export const LIST_BYTES = 256 * 1024
export const MESSAGE_BYTES = 16 * 1024
export const U64_MAX = (1n << 64n) - 1n
export const encoder = new TextEncoder()

export class ProtocolFault extends Error {
  constructor() {
    super('Invalid DN7 V1 message')
  }
}
export function ensure(condition: unknown): asserts condition {
  if (!condition) throw new ProtocolFault()
}

export const scalar = (value: string) => !/[\uD800-\uDFFF]/u.test(value)
// Keep original member and number spellings until the strict schema has run.
// The V1 objects never contain arrays, null or negative/fractional numbers.
export function decode<T>(wire: string, schema: z.ZodType<T>): T {
  return parseObject(wire, schema, MESSAGE_BYTES, false)
}

// Catalog responses can contain arrays of strict V1 records, with a separate
// byte budget. Preserve the same duplicate member and number checks.
export function decodeList<T>(wire: string, schema: z.ZodType<T>): T {
  return parseObject(wire, schema, LIST_BYTES, true)
}

// Account and paginated inventory responses may include explicit null fields.
export function decodeSnapshot<T>(wire: string, schema: z.ZodType<T>, limit = MESSAGE_BYTES): T {
  return parseObject(wire, schema, limit, true, true)
}
function parseObject<T>(
  wire: string,
  schema: z.ZodType<T>,
  limit: number,
  arrays: boolean,
  nullable = false,
): T {
  ensure(wire.length <= limit && encoder.encode(wire).length <= limit)
  try {
    let members = 0
    const result: unknown = JSON.parse(wire, (key: string, v: unknown) => {
      ensure(scalar(key) && (nullable || v !== null) && (arrays || !Array.isArray(v)))
      if (typeof v === 'string') ensure(scalar(v))
      if (typeof v === 'number') ensure(Number.isSafeInteger(v))
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) members += Object.keys(v).length
      return v
    })
    const skeleton = wire.replace(/"(?:[^"\\]|\\.)*"/g, '""')
    ensure(!/[.+-]|\de/i.test(skeleton))
    ensure((skeleton.match(/""\s*:/g)?.length ?? 0) === members)
    const parsed = schema.safeParse(result)
    ensure(parsed.success)
    return parsed.data
  } catch {
    throw new ProtocolFault()
  }
}

export const uuid = z
  .string()
  .regex(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
export const decimal = z
  .string()
  .regex(/^(0|[1-9]\d{0,19})$/)
  .refine((value) => value.length <= 20 && /^\d+$/.test(value) && BigInt(value) <= U64_MAX)
export const timestamp = z
  .string()
  .refine(
    (value) =>
      value.length === 24 &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
  )

export async function readJSON(response: Response, limit = MESSAGE_BYTES) {
  if (
    !response.body ||
    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  )
    throw new ProtocolFault()
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let bytes = 0
  const payload = new Uint8Array(limit)
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.length
      if (bytes > limit) {
        void reader.cancel().catch(() => {})
        throw new ProtocolFault()
      }
      payload.set(part.value, bytes - part.value.length)
    }
    try {
      return decoder.decode(payload.subarray(0, bytes))
    } catch {
      throw new ProtocolFault()
    }
  } finally {
    reader.releaseLock()
  }
}
