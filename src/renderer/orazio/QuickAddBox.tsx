import { useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from 'react'
import { parseQuickAdd, type QuickAddResult } from './quickAdd'
import type { BlockFields } from './recurrence'

export interface QuickAddProps {
  inputRef: RefObject<HTMLInputElement>
  /** Fills the box and puts the caret at the start ("Quick add at this time"); a new `key` re-applies it. */
  seed: { text: string; key: number } | null
  now: number
  /** A parsed block was confirmed with Enter. */
  onCreate: (fields: BlockFields) => void
  /** A line with no time or no title: open the editor with what was understood. */
  onTitle: (title: string, date: string | undefined, startMin: number | undefined) => void
  /** The day on screen in the day view: a time without a day goes there. */
  defaultDate?: string
  /** The block being typed, so the grid can show where it will land. */
  onPreview: (draft: { start: string; end: string; title: string } | null) => void
  /** Escape was pressed in an empty box (give focus back). */
  onLeave: () => void
}

/** One line to make a block: "run 6 km tomorrow 7:00". Shows what it understood before Enter creates it. */
export function QuickAdd({ inputRef, seed, now, onCreate, onTitle, onLeave, defaultDate, onPreview }: QuickAddProps) {
  const [text, setText] = useState('')
  const [applied, setApplied] = useState(seed)
  if (seed !== applied) {
    setApplied(seed)
    if (seed) setText(seed.text)
  }
  useEffect(() => {
    if (!seed) return
    const input = inputRef.current
    input?.focus()
    input?.setSelectionRange(0, 0)
  }, [seed, inputRef])
  const result: QuickAddResult = useMemo(() => parseQuickAdd(text, now, defaultDate), [text, now, defaultDate])
  const fields = result.kind === 'block' ? result.fields : null
  const start = fields?.start
  const end = fields?.end
  const title = fields?.title
  useEffect(() => {
    onPreview(start !== undefined && end !== undefined && title !== undefined ? { start, end, title } : null)
  }, [onPreview, start, end, title])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (text === '') onLeave()
      setText('')
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (result.kind === 'block') onCreate(result.fields)
      else if (result.kind === 'title') onTitle(result.title, result.date, result.startMin)
      else return
      setText('')
    }
  }

  const hint =
    result.kind === 'block'
      ? `Enter adds: ${result.preview}${result.note ? `. ${result.note}` : ''}`
      : result.kind === 'title'
        ? result.title === ''
          ? 'No title yet. Enter opens the editor at this time.'
          : 'No time found, such as 14:00 or 3pm. Enter opens the editor.'
        : 'Type a title and a time, then press Enter.'

  return (
    <div className="oz-quick">
      <label className="visually-hidden" htmlFor="oz-quick-input">
        Quick add
      </label>
      <input
        id="oz-quick-input"
        ref={inputRef}
        className="field-input oz-quick-input"
        value={text}
        placeholder="Quick add: dinner 20:00, gym tomorrow 18, study friday 14-16"
        title="Quick add (Q or /)"
        aria-describedby="oz-quick-hint"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <p id="oz-quick-hint" className="oz-quick-hint" data-kind={result.kind} aria-live="polite">
        {hint}
      </p>
    </div>
  )
}
