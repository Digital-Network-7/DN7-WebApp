import { z } from 'zod'
import { encoder, scalar, uuid } from '../api/wire'

export type Draft = { name: string; command: string }
export type Snippet = Draft & { id: string; version: number }
export const maxCommand = 2048
export const maxSnippets = 500
export const commandLength = (text: string) => encoder.encode(text).byteLength
const invisible = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u

export function safeLine(text: string) {
  return scalar(text) && !invisible.test(text)
}
export function validText(text: string) {
  return safeLine(text) && text.trim().length > 0 && commandLength(text) <= maxCommand
}
export function problem(draft: Draft) {
  if (!safeLine(draft.name) || !safeLine(draft.command)) return 'hidden'
  if (!draft.name.trim() || [...draft.name.trim()].length > 80) return 'name'
  if (!validText(draft.command)) return 'command'
  return undefined
}
export const record = z
  .strictObject({
    id: uuid,
    version: z.int().positive(),
    name: z.string(),
    command: z.string(),
  })
  .refine((row) => !problem(row) && row.name === row.name.trim())
export const page = z.strictObject({
  items: z.array(record).max(100),
  next_cursor: uuid.nullable(),
})

export interface Destination {
  title: string
  subtitle: string
  tab: string
  signal: AbortSignal
  // Bound to exactly one live terminal runtime.
  paste: (text: string) => boolean | 'paused'
}

// A preview can be used once. Reject a delayed click even if background
// throttling suspended the UI expiry timer, or the system clock changed.
export const previewLife = 30_000
export function confirmOnce(target: Destination, command: string) {
  const deadline = Date.now() + previewLife
  const elapsed = performance.now() + previewLife
  let used = false
  return () => {
    if (used) return false
    used = true
    if (
      target.signal.aborted ||
      !validText(command) ||
      Date.now() >= deadline ||
      performance.now() >= elapsed
    )
      return false
    return target.paste(command)
  }
}
