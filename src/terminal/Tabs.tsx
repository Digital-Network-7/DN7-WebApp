import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { SquareTerminal, X } from 'lucide-react'
import { Busy, IconButton } from '../ui/common'
import { useLocale } from '../ui/locale'
import type { Destination } from '../snippets/model'
import type { HostKey } from '../hostkeys/model'
import type { Approval } from './actions'
import type { Authority } from './gateway'
import type { Dimensions } from './wire'
import './tabs.css'

export interface Launch {
  title: string
  subtitle: string
  deviceId: string
  identityId: string
  approval?: Approval
  review?: HostKey | null
  authority: Authority
  endpoint: string
  permits: (raw: string) => boolean
}
export interface Tab extends Launch {
  id: string
  ordinal: number
  label: string
}
export type Reconnect = (source: Launch, stop: AbortSignal) => Promise<Launch>
export type Actions = {
  resize: (size: Dimensions | null) => void
  revoke: () => Promise<void>
}
export type ExtraControls = (actions: Actions) => ReactNode
const Terminal = lazy(() => import('./Terminal'))

export function useTabs() {
  const [items, setItems] = useState<Tab[]>([])
  const [focused, setActive] = useState<string | null>(null)
  const active = items.some((tab) => tab.id === focused) ? focused : null
  const invalidateDevice = useCallback((deviceId: string) => {
    // Dropping the matching tabs disposes in-flight grants and open streams.
    // Preserve unrelated sessions and never select or reconnect a replacement.
    setItems((current) =>
      current.some((tab) => tab.deviceId === deviceId)
        ? current.filter((tab) => tab.deviceId !== deviceId)
        : current,
    )
  }, [])
  function open(launch: Launch) {
    const id = crypto.randomUUID()
    setItems((existing) => {
      const ordinal =
        existing.reduce(
          (latest, tab) => (tab.title === launch.title ? Math.max(latest, tab.ordinal) : latest),
          0,
        ) + 1
      const label = ordinal === 1 ? launch.title : launch.title + ' ' + ordinal
      return [...existing, { ...launch, id, ordinal, label }]
    })
    setActive(id)
  }
  function remove(id: string) {
    const index = items.findIndex((item) => item.id === id)
    const remaining = items.filter((item) => item.id !== id)
    if (id === active) setActive((remaining[index] ?? remaining[index - 1])?.id ?? null)
    setItems(remaining)
  }
  return { items, active, open, remove, invalidateDevice, focus: setActive }
}
type Tabs = ReturnType<typeof useTabs>

export function TabList({ tabs }: { tabs: Tabs }) {
  const { t } = useLocale()
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const current = el.querySelector<HTMLElement>('.terminal-tab.current')
    if (!current) return
    const reveal = () => current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const observer = new ResizeObserver(reveal)
    observer.observe(el)
    observer.observe(current)
    reveal()
    return () => observer.disconnect()
  }, [tabs.active, tabs.items])
  if (!tabs.items.length) return null
  return (
    <div className="tab-strip" ref={strip} role="group" aria-label={t('终端标签', 'Terminal tabs')}>
      {tabs.items.map((tab) => (
        <div key={tab.id} className={'terminal-tab' + (tab.id === tabs.active ? ' current' : '')}>
          <button
            type="button"
            aria-pressed={tab.id === tabs.active}
            onClick={() => tabs.focus(tab.id)}
            title={tab.subtitle}
          >
            <SquareTerminal size={16} />
            <span>{tab.title}</span>
            {tab.ordinal > 1 && <small>{' ' + tab.ordinal}</small>}
          </button>
          <IconButton
            label={t('关闭终端 ', 'Close terminal ') + tab.label}
            action={() => tabs.remove(tab.id)}
          >
            <X size={13} />
          </IconButton>
        </div>
      ))}
    </div>
  )
}

export function Terminals({
  tabs,
  initialSize,
  openLibrary,
  reconnect,
  extra,
}: {
  tabs: Tabs
  initialSize?: Dimensions
  reconnect?: Reconnect | 'changed'
  openLibrary?: (target: Destination) => void
  extra?: ExtraControls
}) {
  return (
    <>
      {tabs.items.map((tab) => (
        <Suspense key={tab.id} fallback={tabs.active === tab.id ? <Busy /> : null}>
          <Terminal
            tab={tab}
            active={tab.id === tabs.active}
            initial={initialSize}
            extra={extra}
            openLibrary={openLibrary}
            reconnect={reconnect}
            onOpen={tabs.open}
          />
        </Suspense>
      ))}
    </>
  )
}
