/**
 * App-wide right-click menu: the contract every screen uses. A screen calls `openContextMenu(event, request)` from its
 * own `onContextMenu`; the shell (ContextMenuHost) draws the menu and always appends "Ask Claudio about this".
 * A right-click nobody handled gets the shell's generic menu (copy, paste, Ask Claudio). Pure store, no DOM drawing.
 */

export interface MenuAction {
  kind?: 'action'
  /** Stable id, used as React key and in tests. */
  id: string
  label: string
  /** Shown right-aligned, e.g. "Ctrl+D". Display only: the screen owns the real shortcut. */
  shortcut?: string
  /** Destructive actions are drawn in the danger tone. */
  danger?: boolean
  disabled?: boolean
  /** A ✓ in front, for on/off and current-value items (e.g. the block's current goal). */
  checked?: boolean
  onSelect: () => void
}

export interface MenuSubmenu {
  kind: 'submenu'
  id: string
  label: string
  items: MenuEntry[]
}

export interface MenuSeparator {
  kind: 'separator'
}

export type MenuEntry = MenuAction | MenuSubmenu | MenuSeparator

export interface MenuRequest {
  /** Short heading naming what was right-clicked, e.g. `"Run 8 km", Tue 07:00–08:00`. */
  title?: string
  /**
   * Plain-text description of the thing under the cursor, given to "Ask Claudio about this" together with the
   * visible screen text. Defaults to `title`.
   */
  subject?: string
  items: MenuEntry[]
}

export interface OpenMenu extends MenuRequest {
  x: number
  y: number
  /** Element that was right-clicked (focus returns here when the menu closes). */
  anchor: Element | null
}

type Listener = () => void

let current: OpenMenu | null = null
const listeners = new Set<Listener>()

function emit(): void {
  for (const l of listeners) l()
}

export const separator: MenuSeparator = { kind: 'separator' }

/**
 * Opens the menu at the pointer (or, for a keyboard event / Shift+F10, at the target's bottom-left).
 * Calls preventDefault and stopPropagation so the shell's generic menu does not also open.
 */
export function openContextMenu(
  event: { clientX?: number; clientY?: number; target: EventTarget | null; preventDefault(): void; stopPropagation(): void },
  request: MenuRequest,
): void {
  event.preventDefault()
  event.stopPropagation()
  const anchor = event.target instanceof Element ? event.target : null
  let x = event.clientX ?? 0
  let y = event.clientY ?? 0
  if ((x === 0 && y === 0) && anchor) {
    const rect = anchor.getBoundingClientRect()
    x = rect.left
    y = rect.bottom
  }
  current = { ...request, x, y, anchor }
  emit()
}

export function closeContextMenu(): void {
  if (current === null) return
  current = null
  emit()
}

export function currentContextMenu(): OpenMenu | null {
  return current
}

export function subscribeContextMenu(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
