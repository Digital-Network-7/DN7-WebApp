// Each launch builds the standard workbench into a private scratch directory.
// All trust is scoped to the child browser process or its disposable profile.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { firefox, expect } from '@playwright/test'
import { build, preview } from 'vite'
import { certPin, credentials } from './localhost.mjs'
import { withFixture, withBrowser } from './fixture.mjs'

export const origin = 'https://localhost:5173'
export const endpoint = 'wss://127.0.0.1:17443/ws/v1/terminal'
export const fileOrigin = 'https://127.0.0.1:17445'

function command(tool, args) {
  const result = spawnSync(tool, args, { stdio: 'ignore' })
  if (result.status !== 0)
    throw Error('Local test certificate setup failed. Check OpenSSL and NSS certutil.')
}

// A short-lived, localhost-only certificate for Firefox. Playwright does not
// offer per-key certificate pins in this engine.
function signedCredentials(scratch) {
  const name = (file) => join(scratch, file)
  const config = name('cert.cnf')
  writeFileSync(
    config,
    [
      '[req]',
      'distinguished_name=dn',
      'prompt=no',
      '[dn]',
      'CN=DN7 disposable test',
      '[root]',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      'keyUsage=critical,keyCertSign,cRLSign',
      '[web]',
      'subjectAltName=DNS:localhost',
      'extendedKeyUsage=serverAuth',
      'basicConstraints=critical,CA:false',
    ].join('\n') + '\n',
  )
  const root = name('ca.pem'),
    rootKey = name('ca.key'),
    key = name('site.key'),
    request = name('site.csr'),
    cert = name('site.pem')
  const req = ['req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', config]
  command('openssl', [
    ...req,
    '-x509',
    '-extensions',
    'root',
    '-days',
    '1',
    '-keyout',
    rootKey,
    '-out',
    root,
  ])
  command('openssl', [...req, '-subj', '/CN=localhost', '-keyout', key, '-out', request])
  command('openssl', [
    'x509',
    '-req',
    '-in',
    request,
    '-CA',
    root,
    '-CAkey',
    rootKey,
    '-set_serial',
    '1',
    '-sha256',
    '-days',
    '1',
    '-extfile',
    config,
    '-extensions',
    'web',
    '-out',
    cert,
  ])
  return { key: readFileSync(key), cert: readFileSync(cert) }
}
async function isolatedFirefox(scratch, directory, files, run) {
  // Each browser gets an isolated NSS database and cookie jar.
  const profile = mkdtempSync(join(scratch, 'profile-'))
  const tool = process.env.DN7_NSS_CERTUTIL || 'certutil'
  const db = ['-d', 'sql:' + profile]
  command(tool, ['-N', ...db, '--empty-password'])
  command(tool, [
    '-A',
    ...db,
    '-n',
    'DN7 test web',
    '-t',
    'C,,',
    '-a',
    '-i',
    join(scratch, 'ca.pem'),
  ])
  for (const filename of files ? ['web-ca.der', 'transfer-ca.der'] : ['web-ca.der']) {
    command(tool, ['-A', ...db, '-n', filename, '-t', 'C,,', '-i', join(directory, filename)])
  }
  const session = await firefox.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 1440, height: 1024 },
    locale: 'zh-CN',
  })
  try {
    const page = session.pages()[0] ?? (await session.newPage())
    page.setDefaultTimeout(15000)
    await run(page)
  } finally {
    await session.close()
  }
}
export async function withWorkspace(
  exercise,
  { files = false, allowFirefox = false, metered = false, hostKeys = false } = {},
) {
  const bin = process.env.DN7_RELAY_BIN_DIR,
    server = process.env.DN7_LIVE_SERVER
  if (!bin || !server) throw Error('Set DN7_RELAY_BIN_DIR and DN7_LIVE_SERVER')
  const script = process.env.DN7_INTEGRATED_FIXTURE ?? '../DN7-Relay/tools/lab/integrated.py'
  const scratch = mkdtempSync(join(tmpdir(), 'dn7-web-preview-'))
  const useFirefox = (files || allowFirefox) && process.env.DN7_BROWSER === 'firefox'
  try {
    const outDir = join(scratch, 'dist')
    const https = useFirefox ? signedCredentials(scratch) : credentials(scratch)
    await build({
      mode: 'production',
      logLevel: 'warn',
      build: { outDir, emptyOutDir: false },
      define: {
        'import.meta.env.VITE_DN7_RELAY_ALLOWLIST': JSON.stringify(endpoint),
        'import.meta.env.VITE_DN7_TRANSFER_ALLOWLIST': JSON.stringify(files ? fileOrigin : ''),
      },
    })
    const args = ['--server', server]
    if (files) args.push('--files')
    if (metered) args.push('--metered')
    if (hostKeys) args.push('--host-keys')
    await withFixture({ script, bin, args, prefix: 'DN7_TEST_DIR=' }, async (directory) => {
      const account = JSON.parse(readFileSync(join(directory, 'account.json'), 'utf8'))
      if (account.relay_url !== endpoint || (files && account.transfer_origin !== fileOrigin))
        throw Error('Unexpected fixture relay')
      const site = await preview({
        mode: 'production',
        build: { outDir },
        preview: { https },
        logLevel: 'warn',
      })
      try {
        const pins = useFirefox
          ? []
          : [certPin(https.cert), certPin(readFileSync(join(directory, 'terminal.der')))]
        if (!useFirefox && files) pins.push(certPin(readFileSync(join(directory, 'transfer.der'))))
        const launch = (run) =>
          useFirefox ? isolatedFirefox(scratch, directory, files, run) : withBrowser(pins, run)
        await launch((page) => exercise(page, account, launch))
      } finally {
        await site.close()
      }
    })
  } finally {
    rmSync(scratch, { force: true, recursive: true })
  }
}

export async function login(page, account, capabilityPath) {
  await page.goto(origin)
  try {
    await page.getByLabel('邮箱').fill(account.email)
    await page.getByLabel('密码', { exact: true }).fill(account.password)
  } catch {
    throw Error('Unable to fill temporary credentials')
  }
  const ready = page.waitForResponse((r) => r.url() === capabilityPath + '/capabilities')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  expect((await ready).status()).toBe(200)
}
