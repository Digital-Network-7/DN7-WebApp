import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { SquareTerminal, X } from 'lucide-react'
import { Busy, IconButton } from '../ui/common'
import { useLocale } from '../ui/locale'
import type { Destination } from '../snippets/model'
import type { Authority } from './gateway'
import type { Dimensions } from './wire'
import './tabs.css'

export interface Launch {
  title: string
  subtitle: string
  deviceId: string
  identityId: string
  authority: Authority
  endpoint: string
  permits: (raw: string) => boolean
}
export interface Tab extends Launch {
  id: string
}
export type Actions = {
  resize: (size: Dimensions | null) => void
  revoke: () => Promise<void>
}
export type ExtraControls = (actions: Actions) => ReactNode
const Terminal = lazy(() => import('./Terminal'))

export function useTabs() {
  const [items, setItems] = useState<Tab[]>([])
  const [active, setActive] = useState<string | null>(null)
  function open(launch: Launch) {
    const id = crypto.randomUUID()
    setItems((existing) => [...existing, { ...launch, id }])
    setActive(id)
  }
  function remove(id: string) {
    const index = items.findIndex((item) => item.id === id)
    const remaining = items.filter((item) => item.id !== id)
    if (id === active) setActive((remaining[index] ?? remaining[index - 1])?.id ?? null)
    setItems(remaining)
  }
  return { items, active, open, remove, focus: setActive }
}
type Tabs = ReturnType<typeof useTabs>

export function TabList({ tabs }: { tabs: Tabs }) {
  const { t } = useLocale()
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tabs.active])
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
          </button>
          <IconButton
            label={t('关闭终端 ', 'Close terminal ') + tab.title}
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
  extra,
}: {
  tabs: Tabs
  initialSize?: Dimensions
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
          />
        </Suspense>
      ))}
    </>
  )
}
