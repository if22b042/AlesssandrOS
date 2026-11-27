import type { GameEntry } from '../../main/games/types'

/** Sorted by name (locale aware), filtered by a case-insensitive substring of the name. */
export function visibleGames(games: readonly GameEntry[], query: string): GameEntry[] {
  const q = query.trim().toLowerCase()
  return games
    .filter((g) => q === '' || g.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** `C:\Steam\x.jpg` -> `file:///C:/Steam/x.jpg`; null for anything that is not an absolute Windows path. */
export function coverUrl(path: string | null): string | null {
  if (path === null || !/^[a-zA-Z]:[\\/]/.test(path)) return null
  return `file:///${encodeURI(path.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F')}`
}

export function launchRequest(game: GameEntry): { appId: string } | { manualId: string } | null {
  if (game.source === 'steam' && game.appId !== undefined) return { appId: game.appId }
  if (game.source === 'manual') return { manualId: game.id }
  return null
}

/** First letters of the first two words, for the generated tile. */
export function tileInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? '')
    .join('')
    .toUpperCase()
}

export function validateNewGame(name: string, exePath: string): { name?: string; exePath?: string } {
  const errors: { name?: string; exePath?: string } = {}
  const exe = exePath.trim()
  if (name.trim() === '') errors.name = 'Give the game a name'
  if (!/^[a-zA-Z]:[\\/].+\.exe$/i.test(exe) && !/^\\\\.+\.exe$/i.test(exe)) {
    errors.exePath = 'Use the full path to the .exe, like C:\\Games\\Game\\game.exe'
  }
  return errors
}
