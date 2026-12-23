// Local-only WebApp test origin. Trust only the disposable control fixture's
// Web CA upstream. Keep its bearer token in this process, outside Vite's root.
import { spawnSync } from 'node:child_process'
import { X509Certificate, createHash } from 'node:crypto'
import { readFileSync, mkdtempSync, rmSync, realpathSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const authority = 'localhost:5173'
const origin = 'https://' + authority
const v4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
const max = 16 * 1024

function certPin(certificate) {
  const spki = new X509Certificate(certificate).publicKey.export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(spki).digest('base64')
}
function credentials(work) {
  const key = join(work, 'localhost.key')
  const cert = join(work, 'localhost.pem')
  const config = join(work, 'tls.cnf')
  writeFileSync(
    config,
    '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=web\n[dn]\nCN=localhost\n[web]\nsubjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:false\n',
  )
  const generated = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-days',
      '1',
      '-nodes',
      '-config',
      config,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  if (generated.status !== 0) throw Error('Could not create the disposable localhost certificate')
  return { key: readFileSync(key), cert: readFileSync(cert) }
}
function port(address) {
  const parts = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(address)
  if (!parts || Number(parts[1]) > 65535) throw Error('Lab services must be on IPv4 loopback')
  return Number(parts[1])
}
function restricted(directory) {
  const base = realpathSync(directory)
  if (!relative(root, base).startsWith('../'))
    throw Error('Keep lab secrets outside the WebApp root')
  const file = (name) => readFileSync(join(base, name))
  const config = JSON.parse(file('node.json').toString('utf8'))
  if (config.web_origin !== origin) throw Error('Use a DN7 Relay lab configured with --web')
  const api = port(file('api.addr').toString('utf8').trim())
  const terminal = port(config.terminal)
  if (api === terminal) throw Error('Lab endpoints must use different ports')
  const token = file('api.token').toString('utf8')
  if (!/^[0-9a-f]{64}$/.test(token)) throw Error('Invalid temporary API token')
  const ca = new X509Certificate(file('web-ca.der')).toString()
  return { api, terminal, token, ca, pin: certPin(file('terminal.der')) }
}

async function readLimited(stream) {
  const buffers = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > max) throw Error('Oversized test request')
    buffers.push(chunk)
  }
  return Buffer.concat(buffers)
}

function forward(lab, method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: lab.api,
        method,
        path,
        ca: lab.ca,
        rejectUnauthorized: true,
        agent: false,
        headers: { ...headers, Authorization: 'Bearer ' + lab.token, Connection: 'close' },
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        readLimited(response).then((data) => resolve({ status: response.statusCode, data }), reject)
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

function proxy(lab) {
  return async (req, res, next) => {
    if ((req.headers.host ?? req.headers[':authority']) !== authority)
      return res.writeHead(421).end()
    if (!req.url.startsWith('/api/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.headers.origin !== origin || req.headers['x-csrf-token'] !== 'dn7-lab-browser')
      return res.writeHead(403).end()
    const base = '/api/v1/sessions'
    const post =
      req.method === 'POST' && [base, base + '/status', base + '/replace'].includes(req.url)
    const cancel =
      req.method === 'DELETE' &&
      req.url.startsWith(base + '/') &&
      v4.test(req.url.slice(base.length + 1))
    if (!post && !cancel) return res.writeHead(404).end()
    const headers = {}
    if (post) {
      const key = req.headers['idempotency-key']
      if (req.headers['content-type'] !== 'application/json' || !v4.test(key))
        return res.writeHead(400).end()
      headers['Content-Type'] = 'application/json'
      headers['Idempotency-Key'] = key
      if (req.url === base + '/replace') {
        if (req.headers['x-ticket-generation'] !== '1') return res.writeHead(400).end()
        headers['X-Ticket-Generation'] = '1'
      }
    }
    try {
      const body = await readLimited(req)
      if (cancel && body.length) return res.writeHead(400).end()
      headers['Content-Length'] = body.length
      const response = await forward(lab, req.method, req.url, headers, body)
      res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(response.data)
    } catch {
      res.writeHead(502).end()
    }
  }
}
export async function startLab(directory) {
  const lab = restricted(directory)
  const work = mkdtempSync(join(tmpdir(), 'dn7-browser-'))
  let server
  async function close() {
    try {
      await server?.close()
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  try {
    const https = credentials(work)
    server = await createServer({
      root,
      configFile: false,
      mode: 'dn7-lab',
      envDir: false,
      define: {
        __DN7_LAB_URL__: JSON.stringify('wss://127.0.0.1:' + lab.terminal + '/ws/v1/terminal'),
      },
      plugins: [
        {
          name: 'isolated-session-proxy',
          configureServer(dev) {
            dev.middlewares.use(proxy(lab))
          },
        },
        react(),
      ],
      optimizeDeps: {
        include: [
          '@xterm/xterm',
          '@xterm/addon-fit',
          'tr46',
          'zod',
          'lucide-react',
          'react',
          'react-dom/client',
        ],
      },
      server: {
        host: 'localhost',
        port: 5173,
        strictPort: true,
        https,
        cors: false,
        hmr: false,
        watch: null,
        fs: { strict: true, allow: [root] },
        headers: {
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
        },
      },
    })
    await server.listen()
    return { origin, close, pins: [certPin(https.cert), lab.pin] }
  } catch (error) {
    await close()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DN7_WEB_LAB_DIR)
    throw Error('Set DN7_WEB_LAB_DIR to the private Relay lab directory')
  const lab = await startLab(process.env.DN7_WEB_LAB_DIR)
  process.stdout.write(
    'DN7 local test page at ' +
      lab.origin +
      '\nTemporary SPKI allowlist ' +
      lab.pins.join(',') +
      '\n',
  )
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void lab.close())
}
