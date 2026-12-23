import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { chromium, firefox } from '@playwright/test'

// Each suite starts a fresh private loopback fixture. Only the Python owner
// removes its SSH keys and credentials, after waiting for the child processes.
export async function withFixture({ script, bin, args, prefix }, run) {
  const child = spawn('python3', ['-B', script, '--bin-dir', bin, ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })
  const stopped = once(child, 'exit')
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(30_000) }),
      stopped.then(() => {
        throw Error('OpenSSH fixture exited before startup')
      }),
    ])
    if (!line.startsWith(prefix) || line.length <= prefix.length)
      throw Error('Unexpected lab startup message')
    await run(line.slice(prefix.length))
  } finally {
    lines.close()
    stop()
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
    await stopped
  }
}

export async function withBrowser(pins, run) {
  const engine = !pins.length && process.env.DN7_BROWSER === 'firefox' ? firefox : chromium
  const browser = await engine.launch({
    channel: process.env.DN7_BROWSER === 'chrome' ? 'chrome' : undefined,
    args: pins.length ? ['--ignore-certificate-errors-spki-list=' + pins.join(',')] : [],
  })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1024 },
      locale: 'zh-CN',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    await run(page)
  } finally {
    await browser.close()
  }
}
