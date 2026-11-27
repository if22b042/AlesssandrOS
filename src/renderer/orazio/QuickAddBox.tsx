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
  /** Text that is not a block: open the editor with it as the title. */
  onTitle: (title: string) => void
  /** Escape was pressed in an empty box (give focus back). */
  onLeave: () => void
}

/** One line to make a block: "run 6 km tomorrow 7:00". Shows what it understood before Enter creates it. */
export function QuickAdd({ inputRef, seed, now, onCreate, onTitle, onLeave }: QuickAddProps) {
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
  const result: QuickAddResult = useMemo(() => parseQuickAdd(text, now), [text, now])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (text === '') onLeave()
      setText('')
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (result.kind === 'block') onCreate(result.fields)
      else if (result.kind === 'title') onTitle(result.title)
      else return
      setText('')
    }
  }

  const hint =
    result.kind === 'block'
      ? `${result.preview}${result.note ? `. ${result.note}` : ''}`
      : result.kind === 'title'
        ? 'No time found. Enter opens a new block with this title.'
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
        placeholder="Quick add, e.g. run 6 km tomorrow 7:00"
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
