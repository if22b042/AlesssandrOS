import { useEffect, useRef, useState } from 'react'
import type { PdfNote } from '../../main/umberto/types'
import { Button, ErrorState, Skeleton } from '../ui'
import type { Load } from './hooks'
import { quotePreview } from './model'

interface Draft {
  id?: string
  page: number
  quote?: string
  body: string
}

export interface NotesColumnProps {
  notes: Load<PdfNote[]>
  page: number
  /** Text currently selected in the page, if any. */
  selection: string
  onSave: (note: { id?: string; page: number; quote?: string; body: string }) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onJump: (page: number) => void
  onRetry: () => void
}

export function NotesColumn({ notes, page, selection, onSave, onDelete, onJump, onRetry }: NotesColumnProps) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (draft !== null) area.current?.focus()
  }, [draft?.id, draft === null]) // eslint-disable-line react-hooks/exhaustive-deps -- focus only when the editor opens

  async function save(): Promise<void> {
    if (draft === null) return
    setSaving(true)
    setError(null)
    try {
      await onSave({ ...(draft.id ? { id: draft.id } : {}), page: draft.page, ...(draft.quote ? { quote: draft.quote } : {}), body: draft.body })
      setDraft(null)
    } catch {
      setError('The note was not saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  async function remove(id: string): Promise<void> {
    setError(null)
    try {
      await onDelete(id)
      setConfirming(null)
    } catch {
      setError('The note was not deleted. Try again.')
    }
  }

  const list = notes.state === 'ready' ? notes.data : []
  const here = list.filter((n) => n.page === page)
  const elsewhere = list.filter((n) => n.page !== page).sort((a, b) => a.page - b.page)
  const hasSelection = selection.trim() !== ''

  return (
    <aside className="umb-notes" aria-label="Notes">
      <header className="umb-notes-head">
        <h2>Notes</h2>
        <Button
          variant="primary"
          disabled={draft !== null}
          onClick={() => setDraft({ page, ...(hasSelection ? { quote: selection.replace(/\s+/g, ' ').trim() } : {}), body: '' })}
        >
          {hasSelection ? 'Add note on selection' : `Add note to page ${page}`}
        </Button>
      </header>

      {draft !== null ? (
        <form
          className="umb-editor"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <p className="umb-note">{draft.id ? 'Editing note' : 'New note'} on page {draft.page}</p>
          {draft.quote ? <blockquote className="umb-quote">{quotePreview(draft.quote, 400)}</blockquote> : null}
          <label className="field-label" htmlFor="umb-note-body">
            Note (Markdown)
          </label>
          <textarea
            id="umb-note-body"
            ref={area}
            className="umb-textarea"
            rows={6}
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void save()
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                setDraft(null)
              }
            }}
          />
          {error !== null ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="umb-row">
            <Button type="submit" variant="secondary" busy={saving} disabled={draft.body.trim() === '' && !draft.quote}>
              Save note
            </Button>
            <Button variant="quiet" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      {notes.state === 'loading' ? (
        <div className="umb-skeleton" aria-busy="true" aria-label="Loading notes">
          <Skeleton width="100%" height="4rem" />
          <Skeleton width="100%" height="4rem" />
        </div>
      ) : notes.state === 'error' ? (
        <ErrorState title="Notes did not load." detail={notes.error} onRetry={onRetry} />
      ) : list.length === 0 ? (
        <p className="umb-note">No notes yet. Select text on the page, or add a note to the whole page.</p>
      ) : (
        <>
          <NoteList title={`On page ${page}`} notes={here} {...{ confirming, setConfirming, setDraft, remove, onJump }} />
          <NoteList title="Other pages" notes={elsewhere} {...{ confirming, setConfirming, setDraft, remove, onJump }} showPage />
        </>
      )}
    </aside>
  )
}

interface ListProps {
  title: string
  notes: PdfNote[]
  showPage?: boolean
  confirming: string | null
  setConfirming: (id: string | null) => void
  setDraft: (d: Draft) => void
  remove: (id: string) => Promise<void>
  onJump: (page: number) => void
}

function NoteList({ title, notes, showPage = false, confirming, setConfirming, setDraft, remove, onJump }: ListProps) {
  if (notes.length === 0) return null
  return (
    <section className="umb-note-group" aria-label={title}>
      <h3>{title}</h3>
      <ul className="umb-note-list">
        {notes.map((n) => (
          <li key={n.id} className="umb-note-item">
            {showPage ? (
              <button type="button" className="umb-jump" onClick={() => onJump(n.page)}>
                Page {n.page}
              </button>
            ) : null}
            {n.quote ? <blockquote className="umb-quote">{quotePreview(n.quote)}</blockquote> : null}
            {n.body !== '' ? <p className="umb-note-body">{n.body}</p> : null}
            <div className="umb-row">
              <Button variant="quiet" onClick={() => setDraft({ id: n.id, page: n.page, ...(n.quote ? { quote: n.quote } : {}), body: n.body })} aria-label={`Edit note on page ${n.page}`}>
                Edit
              </Button>
              {confirming === n.id ? (
                <>
                  <Button variant="secondary" onClick={() => void remove(n.id)}>
                    Delete note
                  </Button>
                  <Button variant="quiet" onClick={() => setConfirming(null)}>
                    Keep
                  </Button>
                </>
              ) : (
                <Button variant="quiet" onClick={() => setConfirming(n.id)} aria-label={`Delete note on page ${n.page}`}>
                  Delete
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
