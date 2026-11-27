/** Pure logic behind the right-click menu and "Ask Claudio about this" (no DOM, unit-tested). */
import type { MenuAction, MenuEntry } from './contextMenu'

export const MENU_MARGIN = 8
/** What "Ask Claudio" may read of the screen, in characters. */
export const SNAPSHOT_MAX_CHARS = 8000
const TITLE_MAX = 60

/** Top-left for a menu of `w` x `h` opened at the pointer: flips to the other side at an edge, then clamps. */
export function placeMenu(x: number, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const fit = (pos: number, size: number, view: number): number => {
    const flipped = pos + size > view - MENU_MARGIN ? pos - size : pos
    return Math.max(MENU_MARGIN, Math.min(flipped, view - MENU_MARGIN - size))
  }
  return { left: fit(x, w, vw), top: fit(y, h, vh) }
}

/** A submenu opens beside its parent row: to the right, to the left at the edge; aligned to the row's top, clamped. */
export function placeSubmenu(
  parent: { left: number; right: number; top: number },
  w: number,
  h: number,
  vw: number,
  vh: number,
): { left: number; top: number } {
  const left = parent.right + w > vw - MENU_MARGIN ? parent.left - w : parent.right
  const top = Math.max(MENU_MARGIN, Math.min(parent.top, vh - MENU_MARGIN - h))
  return { left: Math.max(MENU_MARGIN, left), top }
}

/** Next enabled row from `from` in direction `dir` (wraps); -1 when none is enabled. */
export function stepEnabled(disabled: readonly boolean[], from: number, dir: 1 | -1): number {
  const n = disabled.length
  for (let i = 1; i <= n; i++) {
    const j = (((from + dir * i) % n) + n) % n
    if (!disabled[j]) return j
  }
  return -1
}

export function firstEnabled(disabled: readonly boolean[]): number {
  return disabled.findIndex((d) => !d)
}

export function lastEnabled(disabled: readonly boolean[]): number {
  return disabled.lastIndexOf(false)
}

/** Type-ahead: the next enabled row after `from` whose label starts with `char`, wrapping; -1 when none. */
export function typeahead(labels: readonly string[], disabled: readonly boolean[], from: number, char: string): number {
  const c = char.toLowerCase()
  const n = labels.length
  for (let i = 1; i <= n; i++) {
    const j = (from + i) % n
    if (!disabled[j] && labels[j]!.trim().toLowerCase().startsWith(c)) return j
  }
  return -1
}

/** Selectable rows of a menu level, in order (separators are not rows). */
export function rowsOf(items: readonly MenuEntry[]): Exclude<MenuEntry, { kind: 'separator' }>[] {
  return items.filter((e): e is Exclude<MenuEntry, { kind: 'separator' }> => e.kind !== 'separator')
}

/** Drops leading, trailing and doubled separators so a screen's conditional items never leave stray rules. */
export function tidySeparators(items: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const e of items) {
    if (e.kind === 'separator' && (out.length === 0 || out[out.length - 1]!.kind === 'separator')) continue
    out.push(e)
  }
  while (out.length > 0 && out[out.length - 1]!.kind === 'separator') out.pop()
  return out
}

// ---- text ------------------------------------------------------------------------------------------

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** First `max` characters, with an ellipsis when cut. Whitespace collapsed. */
export function shortText(text: string, max: number): string {
  const t = collapseWhitespace(text)
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`
}

/** A short title from the first candidate that has text (heading, aria-label, button/row text...). */
export function pickTitle(candidates: readonly (string | null | undefined)[]): string | undefined {
  for (const c of candidates) {
    const t = shortText(c ?? '', TITLE_MAX)
    if (t) return t
  }
  return undefined
}

// ---- generic menu ----------------------------------------------------------------------------------

/** What the generic menu needs to know about the right-clicked place (read from the DOM by the caller). */
export interface TargetInfo {
  selection: string
  editable: boolean
  /** True when there is a selection inside the editable field (enables Cut/Copy). */
  editableHasSelection: boolean
  linkHref: string | null
  isHome: boolean
}

export interface GenericActions {
  copyText(text: string): void
  searchFor(query: string): void
  edit(action: 'cut' | 'copy' | 'paste' | 'selectAll'): void
  openLink(href: string): void
  goHome(): void
}

/** Items of the generic menu. "Ask Claudio about this" is appended by the host, not here. */
export function buildGenericItems(t: TargetInfo, a: GenericActions): MenuEntry[] {
  const items: MenuEntry[] = []
  const action = (id: string, label: string, onSelect: () => void, extra: Partial<MenuAction> = {}): void => {
    items.push({ id, label, onSelect, ...extra })
  }
  const selection = t.selection.trim()
  if (t.editable) {
    action('cut', 'Cut', () => a.edit('cut'), { shortcut: 'Ctrl+X', disabled: !t.editableHasSelection })
    action('copy', 'Copy', () => a.edit('copy'), { shortcut: 'Ctrl+C', disabled: !t.editableHasSelection })
    action('paste', 'Paste', () => a.edit('paste'), { shortcut: 'Ctrl+V' })
    action('select-all', 'Select all', () => a.edit('selectAll'), { shortcut: 'Ctrl+A' })
  } else if (selection) {
    action('copy', 'Copy', () => a.copyText(selection), { shortcut: 'Ctrl+C' })
    action('search', `Search for “${shortText(selection, 24)}”`, () => a.searchFor(selection))
  }
  if (t.linkHref) {
    const href = t.linkHref
    if (items.length > 0) items.push({ kind: 'separator' })
    action('open-link', 'Open link', () => a.openLink(href))
    action('copy-link', 'Copy link', () => a.copyText(href))
  }
  if (!t.isHome) {
    if (items.length > 0) items.push({ kind: 'separator' })
    action('go-home', 'Go to Home', a.goHome)
  }
  return items
}

// ---- Ask Claudio snapshot --------------------------------------------------------------------------

export interface ScreenSnapshot {
  screen: string
  subject: string
  selection: string
  /** Visible text of the screen, whitespace collapsed, capped. */
  text: string
}

export function buildSnapshot(input: { screen: string; subject?: string; title?: string; selection?: string; text: string }): ScreenSnapshot {
  const subject = collapseWhitespace(input.subject ?? '') || collapseWhitespace(input.title ?? '') || 'The whole screen'
  return {
    screen: collapseWhitespace(input.screen) || 'Home',
    subject,
    selection: shortText(input.selection ?? '', 1000),
    text: shortText(input.text, SNAPSHOT_MAX_CHARS),
  }
}

/** The one text block handed to the AI layer as a `screen` part. */
export function snapshotToText(s: ScreenSnapshot): string {
  const lines = [`Screen: ${s.screen}`, `About: ${s.subject}`]
  if (s.selection) lines.push(`Selected text: ${s.selection}`)
  lines.push('', 'Visible text:', s.text || '(nothing readable)')
  return lines.join('\n')
}

export const ASK_INSTRUCTION =
  'The person is looking at a screen of their own planner app. Summarise what they are looking at in at most 6 short ' +
  'bullet points, plain text (a dash at the start of each line, no markdown formatting). Keep a warm, neutral tone: ' +
  'no guilt, no pressure, no judging. Then, if a question is given, answer it briefly. Write in English.'

export type AskTask = 'screen-summary' | 'screen-ask'

export function buildAskInput(snapshot: ScreenSnapshot, question: string): { source: 'instruction' | 'screen'; text: string }[] {
  const q = shortText(question, 500)
  return [
    { source: 'instruction', text: q ? `${ASK_INSTRUCTION}\nQuestion: ${q}` : ASK_INSTRUCTION },
    { source: 'screen', text: snapshotToText(snapshot) },
  ]
}

/** Calm wording for a result that is not a plain success. */
export function askFailureText(task: AskTask, r: { queued?: boolean; error?: string }): string {
  if (r.error && /privacy/i.test(r.error)) return 'This could not be summarised safely, so nothing was sent.'
  if (task === 'screen-summary') return r.queued ? "The local model isn't running right now. Start Ollama and try again." : 'The local model could not answer. Try again in a moment.'
  return r.queued ? "Claude isn't available right now." : 'Claude could not answer. Try again in a moment.'
}
