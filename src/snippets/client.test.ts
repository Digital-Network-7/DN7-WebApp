import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { profile } from '../../tests/account-fixtures'
import { checkVersion, library, save, remove } from './client'
import { confirmOnce, previewLife, problem, record, safeLine, validText } from './model'
const first = {
  id: '00000000-0000-4000-8000-000000000001',
  name: '工作台',
  command: '  第七网络  ',
  version: 1,
}
const second = { ...first, id: '00000000-0000-4000-8000-000000000002' }
const target = () => ({
  title: 'Demo',
  tab: crypto.randomUUID(),
  subtitle: 'Session',
  signal: new AbortController().signal,
  paste: vi.fn(() => true),
})
const http = vi.fn()
const signal = new AbortController().signal
beforeEach(() => {
  http.mockReset()
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('strict single-line snippets', () => {
  it('preserves exact bytes, validates code points and counts UTF-8 bytes', () => {
    expect(record.parse(first)).toEqual(first)
    expect(problem({ name: '字'.repeat(80), command: '字'.repeat(682) + '12' })).toBeUndefined()
    expect(problem({ name: '字'.repeat(81), command: 'text' })).toBe('name')
    expect(problem({ name: 'Name', command: '字'.repeat(682) + '123' })).toBe('command')
    expect(validText('   ')).toBe(false)
    expect(record.safeParse({ ...first, name: ' Untidy ' }).success).toBe(false)
  })
  it('rejects line breaks, terminal controls, bidi formatting, invisible markers and isolated surrogates', () => {
    for (const c of [
      '\0',
      '\t',
      '\r',
      '\n',
      '\x1b',
      '\x7f',
      '\x85',
      '\xad',
      '\u034f',
      '\u061c',
      '\u200b',
      '\u200d',
      '\u200e',
      '\u2028',
      '\u2029',
      '\u202e',
      '\u2060',
      '\u2066',
      '\u2069',
      '\ufe0f',
      '\ufeff',
      '\u{e0001}',
      '\udfff',
    ]) {
      expect(safeLine(c)).toBe(false)
      expect(problem({ ...first, name: c + 'name' })).toBe('hidden')
      expect(problem({ ...first, command: 'line' + c })).toBe('hidden')
      const dest = target()
      expect(confirmOnce(dest, 'sample' + c)()).toBe(false)
      expect(dest.paste).not.toHaveBeenCalled()
    }
  })
  it('requires confirmation and only submits once to the captured destination', () => {
    const dest = target()
    const paste = confirmOnce(dest, first.command)
    expect(dest.paste).not.toHaveBeenCalled()
    expect(paste()).toBe(true)
    expect(paste()).toBe(false)
    expect(dest.paste).toHaveBeenCalledExactlyOnceWith(first.command)
  })
  it('never replays rejected or expired input', () => {
    const dest = target()
    dest.paste.mockReturnValueOnce(false)
    const disposed = new AbortController()
    const revoked = confirmOnce({ ...dest, signal: disposed.signal }, 'closed')
    disposed.abort()
    expect(revoked()).toBe(false)
    const failed = confirmOnce(dest, 'text')
    expect(failed()).toBe(false)
    expect(failed()).toBe(false)
    vi.useFakeTimers()
    const stale = confirmOnce(dest, 'other')
    vi.advanceTimersByTime(previewLife)
    expect(stale()).toBe(false)
    expect(dest.paste).toHaveBeenCalledTimes(1)
  })
})
describe('personal snippet API', () => {
  it('checks the owner after all pages, including a page larger than a normal control message', async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      ...first,
      id: first.id.slice(0, -4) + (i + 1).toString().padStart(4, '0'),
      command: '"'.repeat(2048),
    }))
    http
      .mockResolvedValueOnce(Response.json({ items: many, next_cursor: many[99]!.id }))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
      .mockResolvedValueOnce(Response.json(profile))
    const data = await library(profile, signal)
    expect(data.length).toBe(100)
    expect(http.mock.calls[1]![0]).toBe('/api/v1/snippets?after=' + many[99]!.id)
    expect(http.mock.calls[2]![0]).toBe('/api/v1/auth/me')
  })
  it('rejects invalid cursors, repeated IDs, duplicate keys and changed sessions', async () => {
    for (const page of [
      { items: [first, first], next_cursor: null },
      { items: [first], next_cursor: second.id },
      { items: [second, first], next_cursor: null },
    ]) {
      http.mockResolvedValueOnce(Response.json(page))
      await expect(library(profile, signal)).rejects.toMatchObject({ code: 'invalid_response' })
    }
    http.mockResolvedValueOnce(
      new Response('{"items":[],"items":[],"next_cursor":null}', {
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await expect(library(profile, signal)).rejects.toMatchObject({ code: 'invalid_response' })
    http
      .mockResolvedValueOnce(Response.json({ items: [first], next_cursor: null }))
      .mockResolvedValueOnce(Response.json({ ...profile, csrf_token: 'elsewhere' }))
    await expect(library(profile, signal)).rejects.toMatchObject({ code: 'session_changed' })
  })
  it('refuses substituted or stale records before presenting a paste confirmation', async () => {
    for (const altered of [
      { ...first, version: 2 },
      { ...first, name: 'Other' },
      { ...first, command: 'Changed' },
      second,
    ]) {
      http
        .mockResolvedValueOnce(Response.json(altered))
        .mockResolvedValueOnce(Response.json(profile))
      await expect(checkVersion(profile, first, signal)).rejects.toThrow()
    }
  })
  it('rejects invalid local input and never automatically repeats a failed write', async () => {
    await expect(save(profile, { ...first, command: 'A\nB' })).rejects.toThrow()
    expect(http).not.toHaveBeenCalled()
    http.mockResolvedValueOnce(Response.json(first, { status: 201 }))
    await expect(save(profile, first)).resolves.toEqual(first)
    const init = http.mock.calls[0]![1] as RequestInit
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ name: first.name, command: first.command })
    expect(new Headers(init.headers).get('x-csrf-token')).toBe(profile.csrf_token)
    http.mockResolvedValueOnce(Response.json({ ...first, version: 3 }))
    await expect(save(profile, first, first)).rejects.toThrow()
    http.mockRejectedValueOnce(new Error('network'))
    await expect(remove(profile, first)).rejects.toThrow()
    expect(new Headers(http.mock.calls[2]![1].headers).get('if-match')).toBe('"1"')
    expect(http).toHaveBeenCalledTimes(3)
  })
})
