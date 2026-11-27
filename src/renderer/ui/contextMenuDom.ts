/** DOM side of the right-click menu: the generic menu for unhandled right-clicks, the keyboard triggers, the snapshot. */
import { openAskClaudio } from '../claudio/askStore'
import { navigate } from '../app/useRoute'
import { parseHash } from '../lib/routes'
import { openContextMenu } from './contextMenu'
import {
  buildGenericItems,
  buildSnapshot,
  pickTitle,
  type GenericActions,
  type ScreenSnapshot,
  type TargetInfo,
} from './contextMenuModel'

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number'])

function editableOf(el: Element): HTMLInputElement | HTMLTextAreaElement | HTMLElement | null {
  const field = el.closest('input, textarea, [contenteditable]')
  if (field instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(field.type) ? field : null
  if (field instanceof HTMLTextAreaElement) return field
  if (field instanceof HTMLElement && field.isContentEditable) return field
  return null
}

function selectedTextIn(field: HTMLElement): string {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    if (field instanceof HTMLInputElement && field.type === 'password') return ''
    const { selectionStart: a, selectionEnd: b } = field
    return a !== null && b !== null && a !== b ? field.value.slice(a, b) : ''
  }
  return window.getSelection()?.toString() ?? ''
}

/** Short name of what was right-clicked: an explicit label, an aria-label, the nearest heading, else the row's own text. */
export function titleOf(target: Element): string | undefined {
  return pickTitle([
    target.closest('[data-ctx-label]')?.getAttribute('data-ctx-label'),
    target.closest('[aria-label]')?.getAttribute('aria-label'),
    target.closest('section, article, li, [role="row"]')?.querySelector('h1, h2, h3')?.textContent,
    target.closest('button, a, li, tr, article, [role="row"], [role="listitem"]')?.textContent,
  ])
}

function screenName(): string {
  return document.querySelector('.topbar-title')?.textContent ?? 'Home'
}

/** Reads what "Ask Claudio about this" may see, right when the menu item is chosen. */
export function captureSnapshot(subject: string | undefined): ScreenSnapshot {
  const main = document.getElementById('main')
  return buildSnapshot({
    screen: screenName(),
    subject,
    selection: window.getSelection()?.toString(),
    text: main?.innerText ?? '',
  })
}

export function askClaudioAbout(subject: string | undefined): void {
  openAskClaudio(captureSnapshot(subject))
}

function writeClipboard(text: string): void {
  navigator.clipboard.writeText(text).catch(() => undefined)
}

const actions: GenericActions = {
  copyText: writeClipboard,
  searchFor: (q) => navigate(`search?q=${encodeURIComponent(q)}`),
  edit: (action) => void window.aos.invoke('shell:edit', { action }).catch(() => undefined),
  openLink: () => undefined, // replaced per event, see onContextMenu
  goHome: () => navigate('home'),
}

function onContextMenu(event: MouseEvent): void {
  if (event.defaultPrevented || !(event.target instanceof Element)) return
  const target = event.target
  const field = editableOf(target)
  const link = target.closest('a[href]')
  const info: TargetInfo = {
    selection: field ? '' : (window.getSelection()?.toString() ?? ''),
    editable: field !== null,
    editableHasSelection: field !== null && selectedTextIn(field) !== '',
    linkHref: link instanceof HTMLAnchorElement ? link.href : null,
    isHome: parseHash(window.location.hash) === 'home',
  }
  const title = titleOf(target)
  openContextMenu(event, {
    title,
    items: buildGenericItems(info, { ...actions, openLink: () => (link as HTMLElement).click() }),
  })
}

/** ContextMenu key and Shift+F10 raise a `contextmenu` event on the focused element so screen handlers run too. */
function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }))
}

/** Installs the generic menu (bubble phase, after screens had their say) and the keyboard triggers. Returns the cleanup. */
export function installGenericContextMenu(): () => void {
  document.addEventListener('contextmenu', onContextMenu)
  window.addEventListener('keydown', onKeyDown)
  return () => {
    document.removeEventListener('contextmenu', onContextMenu)
    window.removeEventListener('keydown', onKeyDown)
  }
}
