import { spawnSync } from 'node:child_process'
import { X509Certificate, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
export function certPin(certificate) {
  const spki = new X509Certificate(certificate).publicKey.export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(spki).digest('base64')
}
export function credentials(work) {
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
