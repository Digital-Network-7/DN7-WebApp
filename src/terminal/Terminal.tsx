import { useEffect, useRef, useState } from 'react'
import { LockKeyhole, Unplug, SquareCode } from 'lucide-react'
import { Terminal as Xterm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useLocale } from '../ui/locale'
import { validText, type Destination } from '../snippets/model'
import { Busy, Problem, IconButton } from '../ui/common'
import { Stream, type Phase } from './stream'
import { issueText, phaseText } from './messages'
import { keyBytes, mayReconnect, type TouchKey } from './actions'
import { Reopen, TouchKeys } from './Controls'
import type { Actions, ExtraControls, Tab, Launch, Reconnect } from './Tabs'
import type { Dimensions } from './wire'

interface Props {
  tab: Tab
  active: boolean
  reconnect?: Reconnect | 'changed'
  onOpen: (launch: Launch) => void
  initial?: Dimensions
  extra?: ExtraControls
  openLibrary?: (target: Destination) => void
}
interface Runtime extends Actions {
  signal: AbortSignal
  key: (value: TouchKey) => void
  paste: Destination['paste']
  resumeInput: () => void
  close: () => void
  focus: () => void
}
const encoder = new TextEncoder()
export default function Terminal({
  tab,
  active,
  initial,
  extra,
  openLibrary,
  reconnect,
  onOpen,
}: Props) {
  const { t } = useLocale()
  const container = useRef<HTMLDivElement>(null)
  const runtime = useRef<Runtime | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'authorizing' })
  const [size, setSize] = useState<Dimensions | null>(null)

  useEffect(() => {
    const el = container.current!
    let stopped = false
    let fixed = initial
    const term = new Xterm({
      disableStdin: true,
      scrollback: 3000,
      // A PTY may stay silent across SIGWINCH. Let xterm wrap the active
      // line too, so narrowing a hidden tab cannot clip the prompt.
      reflowCursorLine: true,
      cursorBlink: true,
      cursorStyle: 'block',
      allowProposedApi: false,
      allowTransparency: false,
      fontFamily: '"SFMono-Regular",Menlo,Consolas,monospace',
      fontSize: 14,
      lineHeight: 1.25,
      screenReaderMode: false,
      theme: {
        background: getComputedStyle(el).getPropertyValue('--bg').trim(),
        foreground: '#dce3f1',
        cursor: '#9db7ff',
        selectionBackground: '#3155a67a',
        green: '#4ad4a8',
        blue: '#84a7ff',
        red: '#ff8495',
        yellow: '#ffcf7e',
        cyan: '#68d8e7',
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    // Leave browser clipboard and links under explicit local control.
    term.parser.registerOscHandler(52, () => true)
    term.parser.registerOscHandler(8, () => true)
    function measure() {
      if (!el.clientWidth || !el.clientHeight) return
      const next = fixed ?? fit.proposeDimensions()
      if (!next || !Number.isFinite(next.cols) || !Number.isFinite(next.rows)) return
      term.resize(Math.min(1000, Math.max(1, next.cols)), Math.min(500, Math.max(1, next.rows)))
    }
    measure()
    const terminal = { cols: term.cols, rows: term.rows }
    setSize(terminal)
    const lifetime = new AbortController()
    const stream = new Stream({
      authority: tab.authority,
      permits: tab.permits,
      endpoint: tab.endpoint,
      request: {
        purpose: 'terminal',
        device_id: tab.deviceId,
        identity_id: tab.identityId,
        terminal,
      },
      notify(next) {
        if (stopped) return
        if (next.kind === 'closing' || next.kind === 'closed' || next.kind === 'failed')
          lifetime.abort()
        term.options.disableStdin = next.kind !== 'active' || !!next.inputPaused
        // A late session.ready must never redirect typing from a local control.
        // The selected terminal can already hold focus while it is read-only.
        setPhase(next)
      },
      write(bytes, consumed) {
        term.write(bytes, consumed)
      },
    })
    term.onData((data) => stream.input(encoder.encode(data)))
    term.onBinary((data) => stream.input(Uint8Array.from(data, (char) => char.charCodeAt(0))))
    term.onResize(({ cols, rows }) => {
      // xterm also emits change flags. Keep the wire payload strictly V1.
      setSize({ cols, rows })
      stream.resize({ cols, rows })
    })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    runtime.current = {
      signal: lifetime.signal,
      key: (value) => {
        if (
          stopped ||
          document.hidden ||
          lifetime.signal.aborted ||
          el.closest('[hidden]') ||
          !el.clientWidth
        )
          return
        if (stream.input(encoder.encode(keyBytes(value, term.modes.applicationCursorKeysMode))))
          term.focus()
      },
      // Send exactly the reviewed UTF-8 bytes. Never append Return, escape
      // sequences or xterm bracketed-paste control bytes.
      paste: (text) => {
        if (
          stopped ||
          document.hidden ||
          !el.isConnected ||
          el.closest('[hidden]') ||
          !el.getClientRects().length ||
          !validText(text)
        )
          return false
        if (stream.input(encoder.encode(text))) return true
        return stream.inputPaused ? 'paused' : false
      },
      resumeInput: () => {
        if (!stream.inputPaused || document.hidden || !el.clientWidth) return
        stream.resumeInput()
        term.focus()
      },
      focus: () => {
        measure()
        term.focus()
      },
      close: () => stream.close(),
      resize: (value) => {
        fixed = value ?? undefined
        measure()
        term.focus()
      },
      revoke: () => stream.revoke(),
    }
    // Strict Mode's trial effect must not issue an extra HTTP grant.
    queueMicrotask(() => {
      if (!stopped) void stream.start()
    })
    function leave() {
      lifetime.abort()
      stream.dispose()
    }
    window.addEventListener('pagehide', leave)
    return () => {
      stopped = true
      window.removeEventListener('pagehide', leave)
      runtime.current = null
      observer.disconnect()
      lifetime.abort()
      stream.dispose()
      term.dispose()
    }
  }, [tab, initial])

  useEffect(() => {
    // Loading xterm or rechecking permissions for a reconnect may have taken
    // time. Only take unclaimed focus or follow an explicit tab selection.
    const focused = document.activeElement
    if (
      active &&
      !document.hidden &&
      !document.querySelector('dialog:modal') &&
      (focused === document.body || focused?.closest('.terminal-tab.current'))
    )
      runtime.current?.focus()
  }, [active])
  function chooseSnippet() {
    const target = runtime.current
    if (!target || !active || phase.kind !== 'active' || !openLibrary) return
    const opener = document.activeElement
    openLibrary({
      title: tab.label,
      subtitle: tab.subtitle,
      tab: tab.id,
      signal: target.signal,
      paste: (text) => {
        if (runtime.current !== target) return false
        const result = target.paste(text)
        if (result !== true) return result
        // The dialog restores focus to its opener on unmount. Move focus
        // back to the same PTY afterwards, without sending another byte.
        requestAnimationFrame(() => {
          if (
            runtime.current === target &&
            !document.hidden &&
            (document.activeElement === opener || document.activeElement === document.body) &&
            container.current?.clientWidth &&
            !document.querySelector('dialog:modal')
          )
            target.focus()
        })
        return true
      },
    })
  }
  const warning =
    phase.kind === 'failed' ? phase.issue : phase.kind === 'active' ? phase.warning : null
  const paused = phase.kind === 'active' && phase.inputPaused
  return (
    <section className="shell-session" hidden={!active} aria-label={tab.label}>
      <div className="session-state">
        <LockKeyhole size={15} />
        <code>{tab.subtitle}</code>
        <span className="space" />
        {size && (
          <code className="dimensions">
            {size.cols} × {size.rows}
          </code>
        )}
        <span className={'phase ' + phase.kind} role="status">
          {(phase.kind === 'authorizing' || phase.kind === 'connecting') && <Busy />}
          {phaseText(phase, t)}
        </span>
        {active && phase.kind === 'active' && !paused && openLibrary && (
          <IconButton label={t('粘贴快捷指令', 'Paste snippet')} action={chooseSnippet}>
            <SquareCode size={16} />
          </IconButton>
        )}
        {phase.kind === 'active' && (
          <button
            type="button"
            className="icon"
            title={t('断开连接', 'Disconnect')}
            aria-label={t('断开连接', 'Disconnect')}
            onClick={() => runtime.current?.close()}
          >
            <Unplug size={16} />
          </button>
        )}
      </div>
      {warning && <Problem>{issueText(warning, t)}</Problem>}
      {paused && (
        <Problem>
          <span className="inline">
            {issueText('overload', t)}
            <button
              type="button"
              className="secondary"
              onClick={() => runtime.current?.resumeInput()}
            >
              {t('恢复输入', 'Resume input')}
            </button>
          </span>
        </Problem>
      )}
      <div className="shell-surface">
        <div className="pty" ref={container} />
      </div>
      {active && phase.kind === 'active' && !paused && (
        <TouchKeys send={(key) => runtime.current?.key(key)} />
      )}
      {active &&
        tab.approval &&
        reconnect &&
        mayReconnect(phase) &&
        (reconnect === 'changed' ? (
          <Problem>
            {t(
              '原设备、身份或主机信任的授权已变更，请返回设备列表核对。',
              'Device, identity or host key approval changed. Review the device before connecting again.',
            )}
          </Problem>
        ) : (
          <Reopen tab={tab} reconnect={reconnect} open={onOpen} />
        ))}
      {phase.kind === 'active' && extra && runtime.current && extra(runtime.current)}
    </section>
  )
}
