import { expect, it, vi, afterEach } from 'vitest'
import {
  checkCode,
  profileSchema,
  validAuxiliary,
  normalizedName,
  startSignup,
  changeName,
  mode,
  validPassword,
} from './names'
const account = {
  user: {
    id: '3f701315-ffb5-4d03-bdb3-0cc839b8a7ea',
    email: 'owner@dn7.cn',
    plan: 'free' as const,
  },
  csrf_token: 'csrf-token',
}
const data = {
  name: 'owner',
  revision: 2,
  year: 2027,
  observed_at: 1798732800,
  next_reset_at: 1830268800,
  remaining: 1 as const,
  protected: { name: 'before', can_restore: true, expires_at: 1798732820 },
  suggest_name: false,
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it('matches the Server name policy without accepting lookalikes', () => {
  expect(normalizedName(' A-B_00.7 ')).toBe('a-b_00.7')
  for (const name of [
    'admin',
    'a@dn7.cn',
    'a..b',
    'xy',
    'postmaster',
    'Kelvin',
    'ab-',
    '😀😀😀',
    'a'.repeat(33),
  ]) {
    expect(normalizedName(name)).toBeNull()
  }
  expect(validAuxiliary('name+tag@example.invalid')).toBe(true)
  for (const email of ['user@dn7.cn', 'u@Sub.DN7.CN', 'a@b', 'a@b.com\n'])
    expect(validAuxiliary(email)).toBe(false)
  expect(validPassword('测'.repeat(4))).toBe(true)
  expect(validPassword('测'.repeat(43))).toBe(false)
})
it('validates server time, reset boundaries and exact protection limits', () => {
  expect(profileSchema.parse(data)).toEqual(data)
  for (const bad of [
    { year: 2026 },
    { next_reset_at: data.next_reset_at - 1 },
    { protected: { ...data.protected, name: 'owner' } },
    { protected: { ...data.protected, expires_at: data.observed_at } },
    { suggest_name: true },
    { extra: true },
  ])
    expect(profileSchema.safeParse({ ...data, ...bad }).success).toBe(false)
})
it('does not issue writes for an implicit release or a mismatched name', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  for (const release of ['someone-else', undefined]) {
    await expect(
      changeName(account, data, { action: 'rename', name: 'later', release }, 'test password'),
    ).rejects.toMatchObject({ code: 'release_required' })
  }
  expect(fetch).not.toHaveBeenCalled()
})
it('does not infer an enrollment mode from an error or contact the hosted API', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ mode: 'unexpected' }))
  vi.stubGlobal('fetch', fetch)
  await expect(mode()).rejects.toMatchObject({ code: 'invalid_response' })
  vi.stubEnv('VITE_DN7_API_ORIGIN', 'https://api.dn7.cn')
  await expect(startSignup('name', 'email@example.invalid')).rejects.toMatchObject({
    code: 'registration_closed',
  })
  await expect(
    checkCode({ challenge_id: 'not-sent', email: 'email@dn7.cn', expires_at: 1 }, '012345'),
  ).rejects.toMatchObject({ code: 'registration_closed' })
  expect(fetch).toHaveBeenCalledOnce()
})

it('ties both confirmations to the reviewed Beijing year and never repeats a stale write', async () => {
  for (const change of [
    { action: 'rename', name: 'later', release: 'before' } as const,
    { action: 'restore', name: 'before' } as const,
  ]) {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'name_year_changed' } }, { status: 412 }),
      )
    vi.stubGlobal('fetch', fetch)
    await expect(changeName(account, data, change, 'test password')).rejects.toMatchObject({
      code: 'name_year_changed',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    const options = fetch.mock.calls[0]![1]
    expect(options.headers.get('If-Match')).toBe('"2"')
    expect(JSON.parse(options.body).expected_year).toBe(2027)
  }
})
