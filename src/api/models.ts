import { z } from 'zod'
import { encoder } from './wire'

const printable = z.string().regex(/^[^\p{Cc}]+$/u)
const uuid = z.uuid()
const version = z.int().positive()

// DN7 inventory SSH logins use Unicode White_Space (not JS trim). In
// Unicode mode the quantifier counts code points and Cs excludes lone surrogates.
export function validSshUsername(value: string) {
  return (
    typeof value === 'string' &&
    /^[^\p{White_Space}\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]{1,64}$/u.test(value) &&
    encoder.encode(value).length <= 256
  )
}

export const planId = z.enum(['free', 'pro', 'ultra'])
export type PlanId = z.infer<typeof planId>
export const sessionSchema = z.object({
  user: z.object({ id: uuid, email: printable, plan: planId }),
  csrf_token: z.string().regex(/^[\x21-\x7e]+$/),
})
export const deviceSchema = z.object({
  id: uuid,
  version,
  name: printable,
  host: printable,
  port: z.int().min(1).max(65535),
  group: z.string(),
  tags: z.array(printable),
  identity_id: uuid.nullable(),
})
export const identitySchema = z.object({
  id: uuid,
  version,
  name: printable,
  username: z.string().refine(validSshUsername),
  kind: z.enum(['password', 'private_key']),
})
export const pageSchema = <T>(schema: z.ZodType<T>) =>
  z.object({ items: z.array(schema), next_cursor: uuid.nullable() })
export type Session = z.infer<typeof sessionSchema>
export type SignOutNotice =
  'changed' | 'unknown' | 'linked' | 'link_unknown' | 'auxiliary' | 'auxiliary_unknown'
export type SignOut = (expired: boolean, signOutNotice?: SignOutNotice) => void
export type Device = z.infer<typeof deviceSchema>
export type Identity = z.infer<typeof identitySchema>
export type NewDevice = Omit<Device, 'id' | 'version'>
export type NewIdentity = Omit<Identity, 'id' | 'version'>
export type Catalog = { devices: Device[]; identities: Identity[] }
