import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import process from 'node:process'

const core = process.argv[2] ?? '../DN7-Core'
const commit = '646b66636c5830730f5f8c85bf37d4353b3d3d95e4492fb0bf526b93d5f6f147'
const git = (...args) =>
  execFileSync('git', ['--no-replace-objects', '-C', core, ...args], { encoding: 'utf8' })
if (git('rev-parse', 'v0.1.0-rc.1^{commit}').trim() !== commit)
  throw new Error('Unexpected DN7 Core revision')
const root = 'contracts/v1/'
const read = (file) => git('show', commit + ':' + root + file)
const cases = []
for (const path of git('ls-tree', '-r', '--name-only', commit, root + 'fixtures')
  .trim()
  .split('\n')) {
  const file = path.slice(root.length)
  const [, kind, direction, name] = file.split('/')
  if (['issued', 'relay', 'request', 'client'].includes(direction) && name.endsWith('.json')) {
    cases.push({ kind, direction, name, raw: read(file) })
  }
}
const vectors = JSON.parse(read('vectors/pty-chunks.json'))
writeFileSync(
  new URL('../tests/contract-v1.json', import.meta.url),
  JSON.stringify({ commit, cases, vectors }, null, 2) + '\n',
)
// Agent was introduced after the first terminal RC. Keep the two inputs
// pinned independently so an update to either contract remains reviewable.
const agentCommit = 'b3310a670f03ea0d3e3880190c32f097838a3177526867d751cb9a85af41bfd3'
const agentPath = 'contracts/agent/v1/fixtures/'
const agentCases = []
for (const path of git('ls-tree', '-r', '--name-only', agentCommit, agentPath).trim().split('\n')) {
  const [kind, name] = path.slice(agentPath.length).split('/')
  if (!name.endsWith('.json')) continue
  const section = name.startsWith('owner-')
    ? name.split('.')[0]
    : /^control-request\.(metrics|array-memory|cpu-|memory-|network-|null-metrics|root-)/.test(name)
      ? 'metrics'
      : null
  if (section) agentCases.push({ kind, section, name, raw: git('show', agentCommit + ':' + path) })
}
if (!agentCases.length) throw Error('Missing Agent V1 cases')
writeFileSync(
  new URL('../tests/agent-v1.json', import.meta.url),
  JSON.stringify({ commit: agentCommit, cases: agentCases }, null, 2) + '\n',
)

const transferCommit = '12da7398aea001292abe93f75ab0083bfd73b5245c8cf801a5679318409367a4'
const transferPath = 'contracts/transfer/v1/fixtures/'
const transferCases = []
for (const file of git('ls-tree', '-r', '--name-only', transferCommit, transferPath)
  .trim()
  .split('\n')) {
  const [kind, name] = file.slice(transferPath.length).split('/')
  if (!name.endsWith('.json')) continue
  const role = name.split('.')[0]
  if (['create', 'issued', 'status', 'listing'].includes(role))
    transferCases.push({ kind, role, name, raw: git('show', transferCommit + ':' + file) })
}
if (!transferCases.length) throw Error('Missing transfer V1 cases')
writeFileSync(
  new URL('../tests/transfer-v1.json', import.meta.url),
  JSON.stringify({ commit: transferCommit, cases: transferCases }, null, 2) + '\n',
)

// Owner review and decision use different schemas. Preserve wire spelling,
// whitespace and duplicate members in every fixture, including invalid ones.
const hostKeyCommit = '00cd1a5065a03ba2d239b822fb4b5f70b7d96e6e94cf2848f78c0d706016b8fd'
const hostKeyPath = 'contracts/host-keys/v1/fixtures/'
const hostKeyCases = []
for (const file of git('ls-tree', '-r', '--name-only', hostKeyCommit, hostKeyPath)
  .trim()
  .split('\n')) {
  const [kind, name] = file.slice(hostKeyPath.length).split('/')
  if (!name?.endsWith('.json')) continue
  const role = name.split('.')[0]
  if (!['valid', 'invalid'].includes(kind) || !['decision', 'review'].includes(role))
    throw Error('Unknown host key fixture')
  hostKeyCases.push({ kind, role, name, raw: git('show', hostKeyCommit + ':' + file) })
}
if (hostKeyCases.length !== 94) throw Error('Incomplete host key corpus at pinned revision')
writeFileSync(
  new URL('../tests/host-keys-v1.json', import.meta.url),
  JSON.stringify({ commit: hostKeyCommit, cases: hostKeyCases }, null, 2) + '\n',
)
