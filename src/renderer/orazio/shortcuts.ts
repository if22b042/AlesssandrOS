/** Orazio's keyboard shortcuts: key event -> action, and the cheat sheet. Pure: no DOM. */

export type ShortcutAction =
  | 'today'
  | 'previous'
  | 'next'
  | 'day'
  | 'week'
  | 'month'
  | 'year'
  | 'new'
  | 'quick'
  | 'goto'
  | 'edit'
  | 'delete'
  | 'duplicate'
  | 'copy'
  | 'paste'
  | 'toggle-done'
  | 'escape'
  | 'help'
  | 'undo'
  | 'redo'
  | 'select-all'

export interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

const PLAIN: Record<string, ShortcutAction> = {
  t: 'today',
  j: 'previous',
  k: 'next',
  d: 'day',
  w: 'week',
  m: 'month',
  y: 'year',
  n: 'new',
  q: 'quick',
  '/': 'quick',
  g: 'goto',
  e: 'edit',
  x: 'toggle-done',
  Enter: 'edit',
  Delete: 'delete',
  Backspace: 'delete',
  Escape: 'escape',
  '?': 'help',
}

/**
 * The action for a key press, or null. `blockFocused` keeps the arrow keys for blocks (they are not used on their
 * own there). Alt combinations belong to the block (move, resize) and are never mapped here.
 */
export function shortcutFor(e: KeyLike, blockFocused = false): ShortcutAction | null {
  if (e.altKey) return null
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
    if (e.shiftKey) return null
    if (key === 'y') return 'redo'
    if (key === 'd') return 'duplicate'
    if (key === 'c') return 'copy'
    if (key === 'v') return 'paste'
    if (key === 'a') return 'select-all'
    return null
  }
  if (e.key === '?') return 'help'
  if (e.shiftKey) return null
  if (key === 'ArrowLeft') return blockFocused ? null : 'previous'
  if (key === 'ArrowRight') return blockFocused ? null : 'next'
  return PLAIN[key] ?? null
}

export interface ShortcutGroup {
  title: string
  items: readonly { keys: string; does: string }[]
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Move around',
    items: [
      { keys: 'T', does: 'Today, scrolled to now' },
      { keys: 'J or Left', does: 'Previous' },
      { keys: 'K or Right', does: 'Next' },
      { keys: 'D, W, M, Y', does: 'Day, week, month, year view' },
      { keys: 'G', does: 'Go to a date' },
    ],
  },
  {
    title: 'Create',
    items: [
      { keys: 'N', does: 'New block' },
      { keys: 'Q or /', does: 'Quick add' },
      { keys: 'Ctrl+V', does: 'Paste the copied block' },
    ],
  },
  {
    title: 'Selected block',
    items: [
      { keys: 'E or Enter', does: 'Edit' },
      { keys: 'X', does: 'Mark done or planned' },
      { keys: 'Ctrl+D', does: 'Duplicate' },
      { keys: 'Ctrl+C', does: 'Copy' },
      { keys: 'Delete', does: 'Delete (Ctrl+Z brings it back)' },
      { keys: 'Alt+arrows', does: 'Move by 15 minutes or a day' },
      { keys: 'Shift+Alt+Up or Down', does: 'Change the length' },
      { keys: 'Ctrl+click, Shift+click', does: 'Add to or remove from the selection' },
      { keys: 'Esc', does: 'Clear the selection' },
    ],
  },
  {
    title: 'With the mouse',
    items: [
      { keys: 'Drag a block', does: 'Move it (all selected blocks together)' },
      { keys: 'Alt+drag', does: 'Copy it' },
      { keys: 'Drag top or bottom edge', does: 'Change the start or the end' },
      { keys: 'Hold Shift while dragging', does: 'Snap to 5 minutes' },
      { keys: 'Right-click', does: 'Menu for the block, the slot or the day' },
      { keys: 'Drag across day headers', does: 'Select days; right-click them to add a vacation or all-day event (month view: drag across the days)' },
      { keys: 'Shift+click a day', does: 'Extend the selected days (their blocks are selected too)' },
      { keys: 'Ctrl+drag on the week grid', does: 'Marquee: select the blocks it touches (Shift+Ctrl adds)' },
      { keys: 'Ctrl+click a day header or month cell', does: 'Select or deselect that day\'s blocks' },
      { keys: 'Shift+click or Ctrl+click a week number', does: 'Select the whole week (month view)' },
      { keys: 'Ctrl+A', does: 'Select every block in view' },
      { keys: 'Click empty space', does: 'With blocks selected: clear the selection (no new block)' },
      { keys: 'Shift+F10', does: 'Menu of the focused day header or bar' },
    ],
  },
  {
    title: 'History',
    items: [
      { keys: 'Ctrl+Z', does: 'Undo' },
      { keys: 'Ctrl+Y or Ctrl+Shift+Z', does: 'Redo' },
      { keys: '?', does: 'This list' },
    ],
  },
]
