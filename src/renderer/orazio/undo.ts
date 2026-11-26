/** Undo/redo stack for calendar edits (FR-ORA-14). Immutable: every function returns the next stack. Pure. */
export const UNDO_LIMIT = 20

/** One entity touched by an edit: its stored value before and after (null = did not exist / was removed). */
export interface Change<F> {
  type: string
  id: string
  before: F | null
  after: F | null
}

export interface Edit<F> {
  label: string
  changes: Change<F>[]
}

export interface UndoStack<F> {
  past: Edit<F>[]
  future: Edit<F>[]
}

export function emptyStack<F>(): UndoStack<F> {
  return { past: [], future: [] }
}

/** Records an edit, clears the redo side and keeps only the last 20. */
export function record<F>(stack: UndoStack<F>, edit: Edit<F>, limit: number = UNDO_LIMIT): UndoStack<F> {
  if (edit.changes.length === 0) return stack
  return { past: [...stack.past, edit].slice(-limit), future: [] }
}

export interface Step<F> {
  stack: UndoStack<F>
  /** What to apply: the edit to reverse (undo) or to repeat (redo). */
  edit: Edit<F>
}

export function undo<F>(stack: UndoStack<F>): Step<F> | null {
  const edit = stack.past[stack.past.length - 1]
  if (!edit) return null
  return { edit, stack: { past: stack.past.slice(0, -1), future: [edit, ...stack.future] } }
}

export function redo<F>(stack: UndoStack<F>, limit: number = UNDO_LIMIT): Step<F> | null {
  const edit = stack.future[0]
  if (!edit) return null
  return { edit, stack: { past: [...stack.past, edit].slice(-limit), future: stack.future.slice(1) } }
}

/** The state each change in `edit` should be restored to when undoing (`reverse`) or redoing. */
export function targets<F>(edit: Edit<F>, direction: 'undo' | 'redo'): { type: string; id: string; value: F | null }[] {
  return edit.changes.map((c) => ({ type: c.type, id: c.id, value: direction === 'undo' ? c.before : c.after }))
}
