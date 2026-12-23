import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import process from 'node:process'

const server = process.env.DN7_LIVE_SERVER
if (!server) throw new Error('Set DN7_LIVE_SERVER to a local dn7-server binary')
const root = mkdtempSync(join(tmpdir(), 'dn7-web-test-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
const api = spawn(
  server,
  [
    '--data-dir',
    join(root, 'store'),
    '--listen',
    '127.0.0.1:18700',
    '--origin',
    'http://localhost:5173',
  ],
  { stdio: 'inherit' },
)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => api.kill(signal))
}
api.on('exit', (code, signal) => {
  process.exitCode = signal ? 0 : code
})
