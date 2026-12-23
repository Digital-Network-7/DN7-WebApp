import { useId, useRef, useLayoutEffect, type ReactNode } from 'react'
import { X, CircleAlert, LoaderCircle } from 'lucide-react'
import { useLocale } from './locale'

export function Logo({ size = 34 }: { size?: number }) {
  return <img src="/dn7.svg" width={size} height={size} className="mark" alt="DN7" />
}

export function IconButton({
  label,
  children,
  action,
  className = '',
  current,
  disabled = false,
}: {
  label: string
  children: ReactNode
  action: () => void
  className?: string
  current?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={'icon ' + className}
      title={label}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      disabled={disabled}
      onClick={action}
    >
      {children}
    </button>
  )
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <div className="problem" role="alert">
      <CircleAlert size={17} />
      <span>{children}</span>
    </div>
  )
}

export function Busy() {
  return <LoaderCircle aria-hidden="true" className="spinner" size={18} />
}

export function Dialog({
  title,
  children,
  dismiss,
  locked = false,
  focusInput = true,
  className,
}: {
  title: string
  children: ReactNode
  dismiss: () => void
  locked?: boolean
  focusInput?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const { t } = useLocale()
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previous = document.activeElement
    dialog.showModal()
    if (focusInput) dialog.querySelector('input')?.focus()
    return () => {
      dialog.close()
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [focusInput])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) dismiss()
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        <IconButton label={t('关闭', 'Close')} disabled={locked} action={dismiss}>
          <X size={17} />
        </IconButton>
      </header>
      {children}
    </dialog>
  )
}
