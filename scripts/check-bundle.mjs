// Guard the production assets against accidental inclusion of Node-only lab code.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const markers = [
  'dn7-lab-browser',
  'DN7 · OpenSSH Lab',
  'DN7_WEB_LAB_DIR',
  'api.token',
  '__DN7_LAB_URL__',
  '9a3203a7-8420-4a98-a97b-812b41bd5d19',
]
const files = readdirSync('dist', { recursive: true }).filter((path) =>
  /\.(js|html|map)$/.test(path),
)
if (!files.some((path) => path.endsWith('.js'))) throw Error('Production build is missing')
for (const path of files) {
  const source = readFileSync(join('dist', path), 'utf8')
  if (markers.some((marker) => source.includes(marker)))
    throw Error('Lab code detected in production bundle')
}
