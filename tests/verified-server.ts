// Test-only adapter. The Playwright process owns both ends of the loopback lab.
// No external email provider, live platform account or persistent OTP log.
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export async function verifiedServer() {
  const binary = process.env.DN7_LIVE_SERVER
  if (!binary) throw Error('Set DN7_LIVE_SERVER to the matching local Server binary')
  const root = mkdtempSync(join(realpathSync('/tmp'), 'dn7-verify-'))
  const socket = join(root, 'local.sock')
  const inbox = join(root, 'inbox')
  mkdirSync(inbox, { mode: 0o700 })
  writeFileSync(join(inbox, 'mail.key'), randomBytes(96), { mode: 0o600, flag: 'wx' })
  async function inbound(request: unknown) {
    const stream = createConnection(join(inbox, 'inbound.sock'))
    stream.setTimeout(5000, () => stream.destroy(new Error('Receipt deadline')))
    try {
      await once(stream, 'connect')
      stream.end(JSON.stringify(request))
      let data = ''
      for await (const chunk of stream) {
        data += chunk.toString('utf8')
        if (data.length > 8192) throw new Error('Oversized inbox response')
      }
      return JSON.parse(data)
    } finally {
      stream.destroy()
    }
  }
  const codes = new Map<string, string>()
  const links = new Map<string, string>()
  const subjects = new Map<string, string>()
  const provider = createServer({ allowHalfOpen: true }, (client) => {
    let body = ''
    client.setTimeout(4000, () => client.destroy())
    client.setEncoding('utf8')
    client.on('error', () => client.destroy())
    client.on('data', (piece) => {
      body += piece
      if (body.length > 4096) client.destroy()
    })
    client.on('end', () => {
      try {
        const request = JSON.parse(body)
        if (
          (request.operation === 'send_code' || request.operation === 'send_link_code') &&
          request.to.endsWith('@example.invalid') &&
          /^\d{6}$/.test(request.code)
        ) {
          const box = request.operation === 'send_code' ? codes : links
          box.set(request.to, request.code)
          client.end('OK')
        } else if (request.operation === 'verify_mini' && subjects.has(request.platform_code)) {
          const subject = subjects.get(request.platform_code)
          subjects.delete(request.platform_code)
          client.end(JSON.stringify({ subject }))
        } else client.end('{}')
      } catch {
        client.destroy()
      }
    })
  })
  provider.listen(socket)
  await once(provider, 'listening')
  chmodSync(socket, 0o600)
  const child = spawn(
    binary,
    [
      '--data-dir',
      join(root, 'db'),
      '--mail-dir',
      inbox,
      '--signup-socket',
      socket,
      '--origin',
      'http://localhost:5173',
      '--listen',
      '127.0.0.1:18700',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const finish = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  })
  async function close() {
    child.kill('SIGTERM')
    const forced = setTimeout(() => child.kill('SIGKILL'), 6000)
    await finish
    clearTimeout(forced)
    await new Promise<void>((done) => provider.close(() => done()))
    codes.clear()
    links.clear()
    subjects.clear()
    rmSync(root, { recursive: true, force: true })
  }
  try {
    const ready = await Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) }).then(([chunk]) =>
        String(chunk).includes('DN7 Server listening on 127.0.0.1:18700'),
      ),
      finish.then(() => false),
    ])
    if (!ready) throw Error('Private enrollment Server did not start')
  } catch (e) {
    await close()
    throw e
  }
  return {
    close,
    // Only the database in this disposable lab. Public HTTP has no plan setter.
    term(email: string, plan: 'pro' | 'ultra', leftSeconds: number) {
      const db = new DatabaseSync(join(root, 'db', 'control.sqlite3'), { open: true })
      try {
        db.exec('PRAGMA busy_timeout=5000')
        const changed = db
          .prepare(
            `UPDATE accounts SET plan=?,membership_revision=membership_revision+1,membership_started_at=unixepoch()-100,membership_ends_at=unixepoch()+? WHERE email=?`,
          )
          .run(plan, leftSeconds, email)
        if (changed.changes !== 1) throw Error('Fixture user missing')
      } finally {
        db.close()
      }
    },
    async deliver(recipient: string, subject: string, text: string, withAttachment = false) {
      const delivery_id = randomUUID()
      const lease = await inbound({ operation: 'resolve', recipient, delivery_id })
      if (lease.status !== 'ready') throw Error('Test inbox is not ready')
      const result = await inbound({
        operation: 'deliver',
        delivery_id,
        lease: lease.lease,
        message: {
          sender: 'system@example.invalid',
          subject,
          text,
          attachments: withAttachment
            ? [{ filename: 'log.txt', base64: Buffer.from('inert fixture').toString('base64') }]
            : [],
        },
      })
      if (result.status !== 'stored') throw Error('Unable to deliver inbox fixture')
      return delivery_id
    },
    linkCode(email: string) {
      const value = links.get(email)
      if (!value) throw Error('No binding message received')
      links.delete(email)
      return value
    },
    code(email: string) {
      const code = codes.get(email)
      if (!code) throw Error('No verification message received')
      codes.delete(email)
      return code
    },
    assertion(subject: string) {
      const token = randomUUID()
      subjects.set(token, subject)
      return token
    },
  }
}
