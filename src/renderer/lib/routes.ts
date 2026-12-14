/** Destinations of the dock and hash routing (`#home`, `#orazio`, ...). Pure: no DOM. */
export interface Destination {
  id: string
  name: string
  /** Quiet second line in the dock. */
  role: string
  /** When the screen arrives, for the placeholder ("phase 1, M3"). */
  arrives: string
}

export const DESTINATIONS: readonly Destination[] = [
  { id: 'home', name: 'Home', role: 'Today', arrives: 'now' },
  { id: 'orazio', name: 'Orazio', role: 'Calendar', arrives: 'phase 1, M3' },
  { id: 'alessandro', name: 'Alessandro', role: 'Rituals', arrives: 'phase 1, M5' },
  { id: 'umberto', name: 'Umberto', role: 'University', arrives: 'phase 2' },
  { id: 'carmine', name: 'Carmine', role: 'Training', arrives: 'phase 2' },
  { id: 'fabio', name: 'Fabio', role: 'Projects', arrives: 'phase 2' },
  { id: 'giacomo', name: 'Giacomo', role: 'Games', arrives: 'phase 2' },
  { id: 'tito', name: 'Tito', role: 'Screen time', arrives: 'phase 1, M4' },
  { id: 'claudio', name: 'Claudio', role: 'Claude chats', arrives: 'phase 2' },
  { id: 'emilio', name: 'Emilio', role: 'Mail', arrives: 'phase 3' },
  { id: 'matteo', name: 'Matteo', role: 'Weather', arrives: 'phase 3' },
]

export const SETTINGS_ROUTE = 'settings'
/** Global search (`#search?q=...`), opened by the command bar. */
export const SEARCH_ROUTE = 'search'
/** Filippo, the file explorer (`#filippo/<root>/<path>`), reached from Fabio; not in the dock. */
export const FILIPPO_ROUTE = 'filippo'

/** History, restore and sync conflicts (`#history`, `#history/file/<path>`); reached from Settings and Filippo, not in the dock. */
export const HISTORY_ROUTE = 'history'

/** Full-screen off-plan reminder (`#nudge`), shown by main; not in the dock. */
export const NUDGE_ROUTE = 'nudge'

export function isKnownRoute(id: string): boolean {
  return id === SETTINGS_ROUTE || id === NUDGE_ROUTE || id === SEARCH_ROUTE || id === FILIPPO_ROUTE || id === HISTORY_ROUTE || DESTINATIONS.some((d) => d.id === id)
}

/** `#orazio` -> `orazio`; anything unknown or empty falls back to `home`. */
export function parseHash(hash: string): string {
  const id = hash.replace(/^#\/?/, '').split(/[/?]/)[0]?.toLowerCase() ?? ''
  return isKnownRoute(id) ? id : 'home'
}

/** Ctrl+1..9 -> destination 1..9, Ctrl+0 -> the tenth; undefined otherwise. */
export function destinationForShortcut(key: string): string | undefined {
  if (!/^[0-9]$/.test(key)) return undefined
  return DESTINATIONS[key === '0' ? 9 : Number(key) - 1]?.id
}

/** The key that opens destination `index` (0-based), or undefined past the tenth. */
export function shortcutKeyFor(index: number): string | undefined {
  return index < 9 ? String(index + 1) : index === 9 ? '0' : undefined
}
