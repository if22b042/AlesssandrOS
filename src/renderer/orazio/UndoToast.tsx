import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui'

export interface Toast {
  /** Changes with every new toast so the timer restarts. */
  id: number
  text: string
  /** False for a notice that is not an edit (no Undo button). */
  undo?: boolean
}

const LIFETIME = 6000

export interface UndoToastProps {
  toast: Toast | null
  onUndo: () => void
  onDismiss: () => void
}

/**
 * "Moved “Run 8 km” · Undo". One at a time (a newer one replaces it), gone after about six seconds; hovering or
 * focusing it pauses the timer, Escape closes it. The live region stays mounted so screen readers announce each text.
 */
export function UndoToast({ toast, onUndo, onDismiss }: UndoToastProps) {
  const [paused, setPaused] = useState(false)
  const remaining = useRef(LIFETIME)
  const id = toast?.id

  useEffect(() => {
    remaining.current = LIFETIME
  }, [id])

  useEffect(() => {
    if (id === undefined || paused) return
    const startedAt = Date.now()
    const timer = window.setTimeout(onDismiss, remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(500, remaining.current - (Date.now() - startedAt))
    }
  }, [id, paused, onDismiss])

  return (
    <div className="oz-toast-region" role="status" aria-live="polite">
      {toast ? (
        <div
          className="oz-toast"
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              onDismiss()
            }
          }}
        >
          <span className="oz-toast-text">{toast.text}</span>
          {toast.undo === false ? null : (
            <Button variant="quiet" onClick={onUndo} title="Ctrl+Z">
              Undo
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}
