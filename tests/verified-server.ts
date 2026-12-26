// Test-only adapter. The Playwright process owns both ends of the loopback lab.
// No external email provider, live platform account or persistent OTP log.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

export async function verifiedServer() {
  const binary = process.env.DN7_LIVE_SERVER
  if (!binary) throw Error('Set DN7_LIVE_SERVER to the matching local Server binary')
  const root = mkdtempSync(join(realpathSync('/tmp'), 'dn7-verify-'))
  const socket = join(root, 'local.sock')
  const codes = new Map<string, string>()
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
          request.operation === 'send_code' &&
          request.to.endsWith('@example.invalid') &&
          /^\d{6}$/.test(request.code)
        ) {
          codes.set(request.to, request.code)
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
