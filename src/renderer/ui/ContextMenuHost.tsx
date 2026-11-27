import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react'
import { closeContextMenu, currentContextMenu, subscribeContextMenu, type MenuAction, type MenuEntry, type MenuSubmenu, type OpenMenu } from './contextMenu'
import { askClaudioAbout, installGenericContextMenu } from './contextMenuDom'
import { firstEnabled, lastEnabled, placeMenu, placeSubmenu, stepEnabled, tidySeparators, typeahead } from './contextMenuModel'

const HOVER_OPEN_MS = 150

interface OpenLevel {
  /** The submenu this level shows (levels[0] is the root and has none). */
  submenu: MenuSubmenu
  /** The parent row's box, to place beside it. */
  rect: { left: number; right: number; top: number }
  /** Opened from the keyboard: focus its first item. */
  focus: boolean
}

const ids = new WeakMap<OpenMenu, number>()
let lastId = 0
/** A fresh key per opened menu, so opening again at the same spot starts clean. */
function idOf(menu: OpenMenu): number {
  if (!ids.has(menu)) ids.set(menu, ++lastId)
  return ids.get(menu)!
}

function askEntry(subject: string | undefined): MenuAction {
  return { id: 'ask-claudio', label: 'Ask Claudio about this', onSelect: () => askClaudioAbout(subject) }
}

/** Draws the one open context menu (see contextMenu.ts). Mounted once in the app shell. */
export function ContextMenuHost() {
  const menu = useSyncExternalStore(subscribeContextMenu, currentContextMenu)
  useEffect(() => installGenericContextMenu(), [])
  return menu ? <Menu key={idOf(menu)} menu={menu} /> : null
}

function Menu({ menu }: { menu: OpenMenu }) {
  const wrap = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  const [levels, setLevels] = useState<OpenLevel[]>([])
  const root = tidySeparators([...menu.items, { kind: 'separator' }, askEntry(menu.subject ?? menu.title)])

  // Dismissal: anything that means "the user moved on".
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) closeContextMenu()
    }
    const close = (): void => closeContextMenu()
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('wheel', close, { passive: true, capture: true })
    window.addEventListener('scroll', close, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('hashchange', close)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('wheel', close, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('hashchange', close)
      window.clearTimeout(hoverTimer.current)
    }
  }, [])

  function restoreFocus(): void {
    const a = menu.anchor
    if (a instanceof HTMLElement && a.isConnected) a.focus({ preventScroll: true })
  }

  function select(action: MenuAction): void {
    if (action.disabled) return
    closeContextMenu()
    restoreFocus()
    action.onSelect()
  }

  /** Opens `submenu` as level `depth + 1`, dropping any deeper levels. */
  function openSub(depth: number, submenu: MenuSubmenu, row: HTMLElement, focus: boolean): void {
    const r = row.getBoundingClientRect()
    setLevels((ls) => [...ls.slice(0, depth), { submenu, rect: { left: r.left, right: r.right, top: r.top }, focus }])
  }

  const itemsAt = (depth: number): MenuEntry[] => (depth === 0 ? root : levels[depth - 1]!.submenu.items)
  const rowFor = (e: MenuEntry[], row: HTMLElement): MenuEntry | undefined => e.find((x) => x.kind !== 'separator' && x.id === row.dataset.id)

  function onHover(depth: number, e: MouseEvent<HTMLElement>): void {
    const row = e.currentTarget
    window.clearTimeout(hoverTimer.current)
    if (row.getAttribute('aria-disabled') === 'true') return
    row.focus({ preventScroll: true })
    const entry = rowFor(itemsAt(depth), row)
    if (entry?.kind === 'submenu') {
      hoverTimer.current = window.setTimeout(() => openSub(depth, entry, row, false), HOVER_OPEN_MS)
    } else {
      setLevels((ls) => (ls.length > depth ? ls.slice(0, depth) : ls))
    }
  }

  function onKeyDown(depth: number, e: KeyboardEvent<HTMLElement>): void {
    const menuEl = e.currentTarget
    const rows = [...menuEl.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]')]
    const disabled = rows.map((r) => r.getAttribute('aria-disabled') === 'true')
    const from = rows.indexOf(e.target as HTMLElement)
    const go = (i: number): void => {
      if (i >= 0) rows[i]?.focus({ preventScroll: true })
    }
    const stop = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    const leaveSub = (): void => {
      // Back to the parent row, closing this level.
      const parent = wrap.current?.querySelectorAll<HTMLElement>('[role="menu"]')[depth - 1]
      const owner = levels[depth - 1]?.submenu.id
      setLevels((ls) => ls.slice(0, depth - 1))
      parent?.querySelector<HTMLElement>(`[data-id="${CSS.escape(owner ?? '')}"]`)?.focus({ preventScroll: true })
    }
    switch (e.key) {
      case 'ArrowDown': stop(); go(stepEnabled(disabled, from, 1)); return
      case 'ArrowUp': stop(); go(stepEnabled(disabled, from < 0 ? 0 : from, -1)); return
      case 'Home': stop(); go(firstEnabled(disabled)); return
      case 'End': stop(); go(lastEnabled(disabled)); return
      case 'Tab': stop(); closeContextMenu(); restoreFocus(); return
      case 'Escape':
        stop()
        if (depth > 0) leaveSub()
        else {
          closeContextMenu()
          restoreFocus()
        }
        return
      case 'ArrowLeft':
        stop()
        if (depth > 0) leaveSub()
        return
      case 'ArrowRight':
      case 'Enter':
      case ' ': {
        // Actions are left to the button's own click (Enter on keydown, Space on keyup); only submenus open here.
        const row = rows[from]
        const entry = row ? rowFor(itemsAt(depth), row) : undefined
        if (!row || entry?.kind !== 'submenu' || disabled[from]) {
          if (e.key === 'ArrowRight') stop()
          return
        }
        stop()
        openSub(depth, entry, row, true)
        return
      }
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
          stop()
          go(typeahead(rows.map((r) => r.textContent ?? ''), disabled, from, e.key))
        }
    }
  }

  const all: { depth: number; items: MenuEntry[] }[] = [{ depth: 0, items: root }, ...levels.map((l, i) => ({ depth: i + 1, items: l.submenu.items }))]

  return (
    <div ref={wrap} className="ctx-layer" onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {all.map(({ depth, items }) => (
        <Level
          key={depth === 0 ? 'root' : `${depth}:${levels[depth - 1]!.submenu.id}`}
          depth={depth}
          items={items}
          title={depth === 0 ? menu.title : undefined}
          label={depth === 0 ? menu.title : levels[depth - 1]!.submenu.label}
          at={depth === 0 ? { x: menu.x, y: menu.y } : levels[depth - 1]!.rect}
          focusFirst={depth === 0 || levels[depth - 1]!.focus}
          onHover={onHover}
          onSelect={select}
          onOpen={openSub}
          onKeyDown={onKeyDown}
        />
      ))}
    </div>
  )
}

interface LevelProps {
  depth: number
  items: MenuEntry[]
  title?: string
  label?: string
  at: { x: number; y: number } | { left: number; right: number; top: number }
  focusFirst: boolean
  onHover(depth: number, e: MouseEvent<HTMLElement>): void
  onSelect(a: MenuAction): void
  onOpen(depth: number, s: MenuSubmenu, row: HTMLElement, focus: boolean): void
  onKeyDown(depth: number, e: KeyboardEvent<HTMLElement>): void
}

function Level({ depth, items, title, label, at, focusFirst, onHover, onSelect, onOpen, onKeyDown }: LevelProps) {
  const el = useRef<HTMLDivElement>(null)

  // Place inside the viewport before the first paint, then focus the first enabled row.
  useLayoutEffect(() => {
    const m = el.current
    if (!m) return
    const w = m.offsetWidth
    const h = m.offsetHeight
    const { innerWidth: vw, innerHeight: vh } = window
    const pos = 'x' in at ? placeMenu(at.x, at.y, w, h, vw, vh) : placeSubmenu(at, w, h, vw, vh)
    m.style.left = `${pos.left}px`
    m.style.top = `${pos.top}px`
    m.style.transformOrigin = 'x' in at ? `${at.x - pos.left}px ${at.y - pos.top}px` : 'top left'
    m.style.visibility = 'visible'
    if (focusFirst) {
      const rows = [...m.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]')]
      rows[firstEnabled(rows.map((r) => r.getAttribute('aria-disabled') === 'true'))]?.focus({ preventScroll: true })
    }
  // Runs once on mount: the level is placed and focused when it opens, never moved afterwards.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={el} className="ctx-menu" role="menu" aria-label={label} style={{ visibility: 'hidden' }} onKeyDown={(e) => onKeyDown(depth, e)}>
      {title && (
        <p className="ctx-title" role="presentation">
          {title}
        </p>
      )}
      {items.map((entry, i) => {
        if (entry.kind === 'separator') return <div key={`sep-${i}`} className="ctx-sep" role="separator" />
        const sub = entry.kind === 'submenu'
        const a = entry.kind === 'submenu' ? undefined : entry
        return (
          <button
            key={entry.id}
            type="button"
            tabIndex={-1}
            role={a?.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={a?.checked}
            aria-haspopup={sub ? 'menu' : undefined}
            aria-disabled={a?.disabled || undefined}
            data-id={entry.id}
            data-danger={a?.danger || undefined}
            className="ctx-item"
            onMouseEnter={(e) => onHover(depth, e)}
            onClick={(e) => (a ? onSelect(a) : onOpen(depth, entry as MenuSubmenu, e.currentTarget, false))}
          >
            <span className="ctx-check" aria-hidden="true">
              {a?.checked ? '✓' : ''}
            </span>
            <span className="ctx-label">{entry.label}</span>
            {a?.shortcut && <span className="ctx-hint">{a.shortcut}</span>}
            {sub && (
              <span className="ctx-hint" aria-hidden="true">
                ›
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
