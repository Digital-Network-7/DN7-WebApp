// Only loaded by the isolated Vite lab runner. No account or lab secret is sent to the browser.
import './lab.css'
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Logo } from '../ui/common'
import { Gateway } from './gateway'
import { policy } from './wire'
import { useTabs, TabList, Terminals, type Actions } from './Tabs'

declare const __DN7_LAB_URL__: string
const initialSize = { cols: 137, rows: 43 }
const authority = new Gateway('dn7-lab-browser', () => {})
const approved = policy(__DN7_LAB_URL__, window.location.hostname)
function Controls({ actions }: { actions: Actions }) {
  const [failed, setFailed] = useState(false)
  return (
    <footer className="lab-controls">
      <button className="secondary" onClick={() => actions.resize(initialSize)}>
        137 × 43
      </button>
      <button className="secondary" onClick={() => actions.resize({ cols: 91, rows: 27 })}>
        91 × 27
      </button>
      <button className="secondary" onClick={() => actions.resize(null)}>
        适应窗口
      </button>
      <span className="space" />
      {failed && <span role="alert">撤销状态待确认</span>}
      <button
        className="secondary"
        onClick={() => void actions.revoke().catch(() => setFailed(true))}
      >
        撤销授权
      </button>
    </footer>
  )
}
export default function Lab() {
  const tabs = useTabs()
  const [count, setCount] = useState(0)
  function launch() {
    const next = count + 1
    setCount(next)
    tabs.open({
      title: 'PTY ' + next,
      subtitle: 'DN7 · OpenSSH Lab',
      deviceId: '9a3203a7-8420-4a98-a97b-812b41bd5d19',
      identityId: '67be28c3-54e3-4967-b913-5a9741ff43a5',
      authority,
      permits: approved,
      endpoint: __DN7_LAB_URL__,
    })
  }
  return (
    <main className="stage lab-shell">
      <header className="toolbar">
        <Logo size={30} />
        <strong>DN7</strong>
        <span className="badge">LAB</span>
        <TabList tabs={tabs} />
        <span className="space" />
        <button type="button" className="primary" onClick={launch}>
          <Plus size={16} />
          新建终端
        </button>
      </header>
      <Terminals
        tabs={tabs}
        initialSize={initialSize}
        extra={(actions) => <Controls actions={actions} />}
      />
      {!tabs.items.length && (
        <div className="empty">
          <h1>终端联调</h1>
          <p>本机隔离环境，仅支持测试主机。</p>
        </div>
      )}
    </main>
  )
}
