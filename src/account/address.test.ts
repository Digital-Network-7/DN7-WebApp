import { afterEach, expect, it, vi } from 'vitest'
import { loadLink } from './miniLink'
import { loadAuxiliary } from './auxiliary'
import { mailApi } from '../mail/api'

const session = {
  user: { id: '3f701315-ffb5-4d03-bdb3-0cc839b8a7ea', email: 'oak@dn7.cn', plan: 'free' as const },
  csrf_token: 'temporary-csrf',
}
const next = { ...session, user: { ...session.user, email: 'pine@dn7.cn' } }
afterEach(() => vi.unstubAllGlobals())

it('does not remount the inbox or replay a write when its login check reports a rename', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json(next))
  vi.stubGlobal('fetch', fetch)
  const change = vi.fn(async () => {})
  const api = mailApi(session, new AbortController().signal, change)
  await expect(api.lock()).rejects.toMatchObject({ code: 'address_changed' })
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'GET'])
  expect(change).not.toHaveBeenCalled()
})

for (const { name, load, body } of [
  { name: 'link', load: loadLink, body: { linked: true, method: 'email' } },
  {
    name: 'auxiliary',
    load: loadAuxiliary,
    body: { observed_at: 100, eligible: true, pending: null },
  },
]) {
  it(name + ' triggers an address check only after the same login confirms a change', async () => {
    const change = vi.fn(async () => {})
    const signal = new AbortController().signal
    for (const [login, code] of [
      [session, 'invalid_response'],
      [{ ...next, csrf_token: 'another-login' }, 'session_changed'],
      [
        { ...next, user: { ...next.user, id: 'df82f0f0-475b-4d07-8d84-1b9dee823ca4' } },
        'session_changed',
      ],
      [next, 'address_changed'],
    ] as const) {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json({ ...body, account: next.user.email }))
        .mockResolvedValueOnce(Response.json(login))
      vi.stubGlobal('fetch', fetch)
      await expect(load(session, signal, change)).rejects.toMatchObject({ code })
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(change).toHaveBeenCalledTimes(code === 'address_changed' ? 1 : 0)
    }
    expect(change).toHaveBeenCalledWith(signal)
  })
}
