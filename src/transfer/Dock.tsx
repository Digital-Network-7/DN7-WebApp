import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FolderOpen, Minimize2 } from 'lucide-react'
import { IconButton } from '../ui/common'
import { useLocale } from '../ui/locale'
import { Browser } from './Browser'
import { Jobs } from './Jobs'
import type { FileQueue } from './queue'
import './files.css'

const small = '(max-width: 1200px)'
interface Props {
  modalOpen: boolean
  queue: FileQueue
  state: ReturnType<FileQueue['snapshot']>
}

export default function Dock({ queue, state, modalOpen }: Props) {
  const { t } = useLocale()
  const [overlay, setOverlay] = useState(() => window.matchMedia(small).matches)
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const deferred = overlay && modalOpen
  const focus = state.focus
  const target = queue.access
  const browser = state.view === 'browser' && !!focus
  const title = t('文件与传输', 'Files and transfers')
  useEffect(() => {
    const query = window.matchMedia(small)
    const change = () => setOverlay(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  useLayoutEffect(() => {
    // Keep one dialog and one form across breakpoints. A new modal must
    // not cover a workspace dialog that is already handling user input.
    if (deferred) return
    const previous = document.activeElement
    const modal = dialog.current!
    const element = panel.current
    if (overlay) modal.showModal()
    // show() runs dialog autofocus and can clear focus in another active
    // modal when going back to desktop. Open the non-modal dock in place.
    else modal.open = true
    if (overlay || !document.querySelector('dialog:modal')) element?.focus({ preventScroll: true })
    return () => {
      const active = document.activeElement
      modal.close()
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        (overlay || element?.contains(active))
      )
        previous.focus({ preventScroll: true })
    }
  }, [overlay, deferred])
  const content = (
    <div
      className="file-panel"
      ref={panel}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !overlay) {
          e.preventDefault()
          queue.minimize()
        }
      }}
    >
      <div className="file-title">
        <FolderOpen size={17} />
        <h2>{title}</h2>
        <span className="space" />
        <IconButton label={t('收起文件面板', 'Minimize files')} action={queue.minimize}>
          <Minimize2 size={16} />
        </IconButton>
      </div>
      <div className="file-switch" role="group" aria-label={title}>
        {focus && (
          <button aria-pressed={browser} onClick={() => queue.show('browser')} title={focus.name}>
            <span>SFTP</span>
            <bdi>{focus.name}</bdi>
          </button>
        )}
        <button aria-pressed={!browser} onClick={() => queue.show('tasks')}>
          {t('任务', 'Transfers')} <span>{state.jobs.length}</span>
        </button>
      </div>
      <div className="file-scroll" key={browser ? 'files' : 'jobs'}>
        {browser ? (
          target ? (
            <Browser
              key={target.device_id + ':' + (state.listing?.key ?? 'direct')}
              queue={queue}
              target={target}
              listing={state.listing}
            />
          ) : (
            <p className="file-blank">
              {t(
                '设备文件授权不可用，请刷新设备列表。',
                'File access unavailable. Refresh the device list.',
              )}
            </p>
          )
        ) : (
          <Jobs queue={queue} jobs={state.jobs} />
        )}
      </div>
    </div>
  )
  return (
    <dialog
      className={overlay ? 'file-overlay' : 'file-dock'}
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        queue.minimize()
      }}
    >
      {content}
    </dialog>
  )
}
