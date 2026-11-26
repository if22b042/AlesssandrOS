import { useEffect, useRef } from 'react'
import { Button } from '../ui'
import type { Scope } from './recurrence'

export interface ScopeDialogProps {
  /** What is being done, in the sentence "<action> this repeating block": "Change", "Move", "Delete". */
  action: string | null
  onChoose: (scope: Scope | null) => void
}

/** Asks "This one / The whole series" before an edit of a repeating block. Native dialog: focus trap and Esc come with it. */
export function ScopeDialog({ action, onChoose }: ScopeDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const open = action !== null

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="scope"
      aria-labelledby="scope-title"
      onCancel={(e) => {
        e.preventDefault()
        onChoose(null)
      }}
    >
      <h2 id="scope-title">{`${action ?? 'Change'} this repeating block`}</h2>
      <p className="scope-text">Apply it to this occurrence only, or to every occurrence in the series?</p>
      <div className="scope-actions">
        <Button variant="secondary" onClick={() => onChoose('this')} autoFocus>
          This one
        </Button>
        <Button variant="secondary" onClick={() => onChoose('series')}>
          The whole series
        </Button>
        <Button variant="quiet" onClick={() => onChoose(null)}>
          Cancel
        </Button>
      </div>
    </dialog>
  )
}
