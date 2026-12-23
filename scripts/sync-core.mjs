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
