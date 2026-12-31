import { useId, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { X } from 'lucide-react'
import './theme.css'

type Choice<T extends string> = readonly [key: T, label: string]

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string
  value: T
  options: readonly Choice<T>[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={'segmented ' + className}>
      {options.map(([key, name], index) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          tabIndex={value === key ? 0 : -1}
          onClick={() => onChange(key)}
          onKeyDown={event => {
            const next = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
            if (!next || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            const i = (index + next + options.length) % options.length
            const target = event.currentTarget.parentElement?.children.item(i) as HTMLButtonElement
            target.focus()
            onChange(options[i]![0])
          }}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

export function IconButton({
  label,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      className={'icon-button ' + className}
      title={label}
      aria-label={label}
      {...rest}
    />
  )
}

export function MoonMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true" fill="none">
      <path fill="currentColor" d="M18 2.5A15.5 15.5 0 1 0 33.5 18 15.5 15.5 0 0 0 18 2.5Z" />
      <circle cx="22.5" cy="13.3" r="4.9" fill="var(--moon)" />
      <g fill="none" strokeWidth="1.65" strokeLinecap="round" stroke="var(--paper)">
        <path d="M7.8 20c4 0 5.1-4.3 8.7-4.3 3 0 4.1 4.3 8.1 4.3h4" />
        <path d="M9 23h17.8M13 26h8.2" />
      </g>
    </svg>
  )
}

// Native top-layer dialogs trap focus, isolate shortcuts and support nested returns.
export function Sheet({
  title,
  children,
  onClose,
  className = '',
  description,
  actions,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  className?: string
  description?: string
  actions?: ReactNode
}) {
  const heading = useId()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const before = document.activeElement
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
    return () => {
      dialog.close()
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={'sheet ' + className}
      onCancel={e => {
        // A cancelled system file chooser bubbles a separate input event through React.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        onClose()
      }}
      onClick={e => {
        if (e.currentTarget !== e.target) return
        const box = e.currentTarget.getBoundingClientRect()
        if (
          e.clientX < box.left ||
          e.clientX > box.right ||
          e.clientY < box.top ||
          e.clientY > box.bottom
        )
          onClose()
      }}
    >
      <header className="sheet-header">
        <h2 id={heading}>{title}</h2>
        <IconButton label="关闭" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>
      <div className="sheet-body">
        {description && <p className="muted">{description}</p>}
        {children}
      </div>
      {actions && <footer className="actions">{actions}</footer>}
    </dialog>
  )
}

export function Row({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="fact">
      <span>{name}</span>
      <span>{children}</span>
    </div>
  )
}
