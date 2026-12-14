import { useEffect, useState, type FormEvent } from 'react'
import type { ChecklistItem } from '../../shared/umberto'
import { Button } from '../ui'
import { errorMessage } from './hooks'

type Op = { kind: 'add'; text: string } | { kind: 'toggle' | 'remove'; id: string }

/** The course's to-do list: reading, exercise sheets, anything to hand in. Edits go to the saved list, so two windows stay in step. */
export function Checklist({ course }: { course: string }) {
  const [items, setItems] = useState<ChecklistItem[] | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:checklist', { course }).then(
      (i) => active && setItems(i),
      (e: unknown) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [course])

  async function edit(op: Op): Promise<void> {
    setError(null)
    try {
      setItems(await window.aos.invoke('umberto:checklist-edit', { course, op }))
      if (op.kind === 'add') setText('')
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  function add(event: FormEvent): void {
    event.preventDefault()
    if (text.trim() !== '') void edit({ kind: 'add', text: text.trim() })
  }

  const open = items?.filter((i) => !i.done).length ?? 0
  return (
    <section className="sj-section" aria-labelledby="sj-check-h">
      <div className="sj-section-head">
        <h2 id="sj-check-h">Checklist</h2>
        {items !== null && items.length > 0 ? <span className="umb-note">{open} of {items.length} open</span> : null}
      </div>
      {items !== null && items.length > 0 ? (
        <ul className="sj-list">
          {items.map((i) => (
            <li key={i.id} className="sj-row">
              <label className="sj-row-name sj-check" data-done={i.done || undefined}>
                <input type="checkbox" checked={i.done} onChange={() => void edit({ kind: 'toggle', id: i.id })} /> {i.text}
              </label>
              <Button variant="quiet" onClick={() => void edit({ kind: 'remove', id: i.id })} aria-label={`Remove ${i.text}`}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="umb-note">Nothing on the list yet.</p>
      )}
      <form className="umb-row" onSubmit={add}>
        <input className="field-input sj-check-input" aria-label="New checklist item" placeholder="Read lecture 4, hand in sheet 2" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={text.trim() === ''}>
          Add
        </Button>
      </form>
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
