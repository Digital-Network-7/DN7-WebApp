import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { LocaleProvider } from './ui/locale'
import './ui/base.css'
import './auth/auth.css'
import './workspace/workspace.css'
const container = document.getElementById('root')
if (!container) throw new Error('Application root is missing')
declare const __DN7_LAB_URL__: string
const Entry =
  import.meta.env.DEV && import.meta.env.MODE === 'dn7-lab' && typeof __DN7_LAB_URL__ === 'string'
    ? (await import('./terminal/Lab')).default
    : App
createRoot(container).render(
  <StrictMode>
    <LocaleProvider>
      <Entry />
    </LocaleProvider>
  </StrictMode>,
)
