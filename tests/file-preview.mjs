import { build, preview } from 'vite'
const config = {
  build: { outDir: 'node_modules/.tmp/dn7-file-preview' },
  define: {
    'import.meta.env.VITE_DN7_TRANSFER_ALLOWLIST': JSON.stringify(
      'https://files.example.invalid:17445',
    ),
    'import.meta.env.VITE_DN7_RELAY_ALLOWLIST': JSON.stringify(''),
  },
}
await build(config)
await preview(config)
