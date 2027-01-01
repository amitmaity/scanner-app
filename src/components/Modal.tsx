import { useEffect, useId, useRef, type ReactNode } from 'react'

interface ModalProps {
  title: string
  subtitle?: string
  onClose: () => void
  /** Ignores Escape and backdrop taps while work is in progress. */
  locked?: boolean
  children: ReactNode
}

/** A dialog that closes on Escape or a tap outside, and returns focus when it does. */
export function Modal({ title, subtitle, onClose, locked = false, children }: ModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement
    const dialog = dialogRef.current
    // Leave focus alone if a field inside asked for it.
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [locked, onClose])

  return (
    <div className="modal-backdrop" onClick={() => !locked && onClose()} role="presentation">
      <div
        ref={dialogRef}
        className="modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId}>{title}</h2>
        {subtitle && <p className="modal-subtitle">{subtitle}</p>}
        {children}
      </div>
    </div>
  )
}
