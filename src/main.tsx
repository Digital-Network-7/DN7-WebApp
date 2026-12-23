import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { LocaleProvider } from './ui/locale'
import './ui/base.css'
import './auth/auth.css'
import './workspace/workspace.css'
const container = document.getElementById('root')
if (!container) throw new Error('Application root is missing')
createRoot(container).render(
  <StrictMode>
    <LocaleProvider>
      <App />
    </LocaleProvider>
  </StrictMode>,
)
