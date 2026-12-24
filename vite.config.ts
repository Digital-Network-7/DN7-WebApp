import { apiOrigin } from './src/api/origins.ts'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import type { Connect } from 'vite'
import react from '@vitejs/plugin-react'

const { DN7_WEB_TLS_CERT: cert, DN7_WEB_TLS_KEY: key } = process.env
if (Boolean(cert) !== Boolean(key))
  throw new Error('Provide both DN7_WEB_TLS_CERT and DN7_WEB_TLS_KEY')
const https = cert && key ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined
const authority = 'localhost:5173'
const strictHost: Connect.NextHandleFunction = (req, res, next) => {
  if ((req.headers.host ?? req.headers[':authority']) !== authority) {
    res.writeHead(421)
    res.end()
    return
  }
  next()
}

const local = {
  host: 'localhost',
  port: 5173,
  strictPort: true,
  https,
  proxy: { '/api/': { target: 'http://127.0.0.1:18700', changeOrigin: false } },
  headers: {
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  },
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'dn7-api-origin',
      configResolved(config) {
        const origin = config.env.VITE_DN7_API_ORIGIN
        if (origin && origin !== apiOrigin)
          throw new Error('VITE_DN7_API_ORIGIN must be unset or exactly ' + apiOrigin)
      },
    },
    {
      name: 'dn7-loopback-host',
      configureServer(server) {
        server.middlewares.use(strictHost)
      },
      configurePreviewServer(server) {
        server.middlewares.use(strictHost)
      },
    },
  ],
  build: {
    license: { fileName: 'third-party-notices.md' },
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'idna', test: /node_modules\/(tr46|punycode)\// },
            { name: 'xterm', test: /node_modules\/@xterm\// },
          ],
        },
      },
    },
  },
  server: local,
  preview: local,
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Keep the local fixtures deterministic when a release shell exports the flag.
    // The direct-origin suite supplies its own production origin and browser location.
    env: { VITE_DN7_API_ORIGIN: '' },
  },
})
