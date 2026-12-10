import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { resolveDatePhrase } from '../../shared/command'
import { Button, Field } from '../ui'
import { isValidDate } from './dates'
import { formatDayMonth, weekdayName } from './format'
import { SHORTCUT_GROUPS } from './shortcuts'

/** A native modal dialog: focus trap and Escape come with it. */
export function Modal({ open, onClose, labelledBy, children }: { open: boolean; onClose: () => void; labelledBy: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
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
      aria-labelledby={labelledBy}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      {open ? children : null}
    </dialog>
  )
}

export interface GoToDateProps {
  open: boolean
  /** Current time in ms, for phrases such as "next friday". */
  now: number
  /** The date shown now, offered as the starting value. */
  date: string
  onGo: (date: string) => void
  onClose: () => void
}

/** Date input plus free text ("next friday", "15 dec"). Enter jumps. */
export function GoToDate({ open, now, date, onGo, onClose }: GoToDateProps) {
  return (
    <Modal open={open} onClose={onClose} labelledBy="goto-title">
      <GoToForm now={now} date={date} onGo={onGo} onClose={onClose} />
    </Modal>
  )
}

function GoToForm({ now, date, onGo, onClose }: Omit<GoToDateProps, 'open'>) {
  const [picked, setPicked] = useState(date)
  const [phrase, setPhrase] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const goes = phrase.trim() === '' ? undefined : resolveDatePhrase(phrase.trim(), new Date(now))?.date

  function submit(e: FormEvent): void {
    e.preventDefault()
    if (phrase.trim() !== '') {
      const when = resolveDatePhrase(phrase.trim(), new Date(now))
      if (when === null) return setProblem('That date was not understood. Try "next friday", "15 dec" or "27.11.2026".')
      return onGo(when.date)
    }
    if (!isValidDate(picked)) return setProblem('Pick a date.')
    onGo(picked)
  }

  return (
    <form onSubmit={submit} className="oz-goto">
      <h2 id="goto-title">Go to date</h2>
      <Field
        label="Say it"
        value={phrase}
        placeholder="next friday, 15 dec"
        onChange={(e) => {
          setPhrase(e.target.value)
          setProblem(null)
        }}
        hint={goes ? `Goes to ${weekdayName(goes)} ${formatDayMonth(goes)} ${goes.slice(0, 4)}.` : 'Or pick a date below. Words win over the date field.'}
        error={problem}
      />
      <Field label="Date" type="date" value={picked} onChange={(e) => setPicked(e.target.value)} />
      <div className="scope-actions">
        <Button type="submit" variant="primary">
          Go
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** Every shortcut and gesture of the calendar (the `?` key). */
export function CheatSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} labelledBy="keys-title">
      <div className="oz-keys">
        {/* Focus the heading (not Close at the bottom) so the list opens scrolled to its top. */}
        <h2 id="keys-title" tabIndex={-1} autoFocus>
          Calendar shortcuts
        </h2>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.items.map((item) => (
                <div key={item.keys} className="oz-keys-row">
                  <dt>
                    <kbd>{item.keys}</kbd>
                  </dt>
                  <dd>{item.does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <div className="scope-actions">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  )
}
