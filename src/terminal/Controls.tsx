import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw } from 'lucide-react'
import { ApiProblem } from '../api/client'
import { describe } from '../api/problems'
import { Busy, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import { keys, type TouchKey } from './actions'
import type { Reconnect, Launch, Tab } from './Tabs'

export function TouchKeys({ send }: { send: (key: TouchKey) => void }) {
  const { t } = useLocale()
  const labels = {
    escape: 'Esc',
    tab: 'Tab',
    interrupt: 'Ctrl+C',
    left: t('向左', 'Arrow left'),
    right: t('向右', 'Arrow right'),
    up: t('向上', 'Arrow up'),
    down: t('向下', 'Arrow down'),
  }
  const icons: Partial<Record<TouchKey, typeof ArrowDown>> = {
    left: ArrowLeft,
    right: ArrowRight,
    up: ArrowUp,
    down: ArrowDown,
  }
  return (
    <div className="terminal-keys" role="group" aria-label={t('终端按键', 'Terminal keys')}>
      {keys.map((key) => {
        const Icon = icons[key]
        return (
          <button
            type="button"
            key={key}
            aria-label={labels[key]}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => send(key)}
          >
            {Icon ? <Icon size={16} /> : labels[key]}
          </button>
        )
      })}
    </div>
  )
}

interface Props {
  tab: Tab
  reconnect: Reconnect
  open: (launch: Launch) => void
}
export function Reopen({ tab, reconnect, open }: Props) {
  const { t } = useLocale()
  const current = useRef<AbortController | undefined>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    function cancel() {
      if (document.hidden) {
        current.current?.abort()
        current.current = undefined
        setPending(false)
      }
    }
    document.addEventListener('visibilitychange', cancel)
    return () => {
      document.removeEventListener('visibilitychange', cancel)
      current.current?.abort()
    }
  }, [])
  async function begin() {
    if (current.current || document.hidden) return
    const check = new AbortController()
    current.current = check
    setPending(true)
    setError(undefined)
    try {
      const launch = await reconnect(tab, check.signal)
      if (
        !check.signal.aborted &&
        !document.hidden &&
        trigger.current?.getClientRects().length &&
        !document.querySelector('dialog:modal')
      )
        open(launch)
    } catch (e) {
      if (!check.signal.aborted) setError(e)
    } finally {
      if (current.current === check && !check.signal.aborted) {
        current.current = undefined
        setPending(false)
      }
    }
  }
  return (
    <>
      {Boolean(error) && (
        <Problem>
          {error instanceof ApiProblem && error.code === 'session_denied'
            ? t(
                '原设备或身份的授权已变更，请返回设备列表核对。',
                'Device or identity approval changed. Check the device list.',
              )
            : describe(error, t)}
        </Problem>
      )}
      <div className="terminal-reconnect">
        <span>
          {t(
            '保留此标签，新会话不会重发输入。',
            'This tab stays open. A new session starts with no replay.',
          )}
        </span>
        <button
          ref={trigger}
          className="secondary"
          type="button"
          onClick={() => void begin()}
          disabled={pending}
        >
          {pending ? <Busy /> : <RotateCcw size={15} />}
          {t('重新连接', 'Reconnect')}
        </button>
      </div>
    </>
  )
}
