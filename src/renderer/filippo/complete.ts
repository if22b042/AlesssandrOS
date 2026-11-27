/** `[[` autocomplete helpers (FR-FIL-03). Pure: no DOM. */
export interface WikiTrigger {
  /** Index just after the opening `[[`. */
  start: number
  /** What was typed after it. */
  prefix: string
}

/** The open `[[...` before the caret, or null when the caret is not inside a link being typed. */
export function wikiTrigger(text: string, caret: number): WikiTrigger | null {
  const before = text.slice(0, caret)
  const open = before.lastIndexOf('[[')
  if (open === -1) return null
  const typed = before.slice(open + 2)
  if (/[\]\n|#]/.test(typed) || typed.length > 100) return null
  return { start: open + 2, prefix: typed }
}

/** Replaces the typed prefix with the chosen name and closes the link; the caret lands after the `]]`. */
export function applyCompletion(text: string, caret: number, trigger: WikiTrigger, name: string): { text: string; caret: number } {
  const after = text.slice(caret)
  const closed = after.startsWith(']]')
  const next = `${text.slice(0, trigger.start)}${name}${closed ? '' : ']]'}${after}`
  return { text: next, caret: trigger.start + name.length + 2 }
}
