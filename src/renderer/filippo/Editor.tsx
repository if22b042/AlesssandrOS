import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { suggestNotes, type FilippoNote } from '../../shared/filippo'
import { formatHistoryHash } from '../history'
import { applyCompletion, wikiTrigger, type WikiTrigger } from './complete'

export interface EditorProps {
  label: string
  text: string
  readOnly: boolean
  notes: readonly FilippoNote[]
  onChange: (text: string) => void
  onSaveNow: () => void
  /** Data-folder path whose version history the History button opens; omitted for project folders. */
  historyPath?: string
}

/** Plain textarea with `[[` autocomplete of note names. Ctrl+S saves now. */
export function Editor({ label, text, readOnly, notes, onChange, onSaveNow, historyPath }: EditorProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const [trigger, setTrigger] = useState<WikiTrigger | null>(null)
  const [choice, setChoice] = useState(0)
  const suggestions = trigger ? suggestNotes(trigger.prefix, notes) : []
  const open = suggestions.length > 0

  useLayoutEffect(() => {
    if (pendingCaret.current === null || !area.current) return
    area.current.setSelectionRange(pendingCaret.current, pendingCaret.current)
    pendingCaret.current = null
  }, [text])

  function look(el: HTMLTextAreaElement): void {
    const next = el.selectionStart === el.selectionEnd ? wikiTrigger(el.value, el.selectionStart) : null
    setTrigger(next)
    setChoice(0)
  }

  function pick(note: FilippoNote): void {
    const el = area.current
    if (!el || !trigger) return
    const done = applyCompletion(el.value, el.selectionStart, trigger, note.name)
    pendingCaret.current = done.caret
    setTrigger(null)
    onChange(done.text)
    el.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      onSaveNow()
      return
    }
    if (!open) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setChoice((c) => (c + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      const note = suggestions[choice]
      if (note) {
        e.preventDefault()
        pick(note)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setTrigger(null)
    }
  }

  return (
    <div className="fil-editor">
      {historyPath ? (
        <a className="btn btn-quiet" href={`#${formatHistoryHash(historyPath)}`}>
          History
        </a>
      ) : null}
      <textarea
        ref={area}
        className="fil-textarea"
        aria-label={label}
        value={text}
        readOnly={readOnly}
        spellCheck={false}
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
          onChange(e.target.value)
          look(e.target)
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) look(e.currentTarget)
        }}
        onClick={(e) => look(e.currentTarget)}
        onBlur={() => setTrigger(null)}
      />
      {open ? (
        <ul className="fil-suggest" role="listbox" aria-label="Notes">
          {suggestions.map((note, i) => (
            <li key={note.path} role="option" aria-selected={i === choice}>
              <button type="button" tabIndex={-1} className="fil-suggest-item" data-active={i === choice || undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(note)}>
                {note.name}
                <span className="fil-suggest-path">{note.path}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
