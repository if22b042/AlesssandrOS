import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { parseVdf, vdfObject, vdfString } from './vdf'
import type {
  GameEntry,
  ListGamesDeps,
  ListGamesResult,
  ManualGame,
  ReadRegistry,
  SteamFs,
  SteamGame,
} from './types'

const execFileAsync = promisify(execFile)

const DEFAULT_SKIP_NAMES = [
  'Steamworks Common Redistributables',
  'Proton',
  'Steam Linux Runtime',
  'SteamVR',
]

function normalizeSlashes(p: string): string {
  return p.replace(/\//g, '\\')
}

function normalizeLibraryPath(p: string): string {
  let normalized = normalizeSlashes(p.trim())
  // Strip trailing separators, but keep a drive root like C:\ or UNC root \\server\share? 
  // Drive root: X:\ - keep as-is. For others, strip trailing \.
  if (/^[a-zA-Z]:\\$/.test(normalized)) return normalized
  normalized = normalized.replace(/[\\]+$/, '')
  if (/^[a-zA-Z]:$/.test(normalized)) return normalized + '\\'
  return normalized
}

function joinWin(...parts: string[]): string {
  return path.win32.join(...parts)
}

export function parseRegValue(output: string, valueName: string): string | null {
  // Typical line: "    SteamPath    REG_SZ    C:\Program Files (x86)\Steam"
  const lines = output.split(/\r?\n/)
  const needle = valueName.toLowerCase()
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // Split by whitespace runs, but value may contain spaces; REG_* token is the separator.
    const match = trimmed.match(/^(\S+)\s+REG_\S+\s+(.*)$/i)
    if (!match) continue
    const name = match[1]
    const value = match[2]
    if (name === undefined || value === undefined) continue
    if (name.toLowerCase() === needle) return value.trim()
  }
  return null
}

export async function readWindowsRegistry(key: string, value: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('reg', ['query', key, '/v', value], { windowsHide: true })
    return parseRegValue(stdout, value)
  } catch {
    return null
  }
}

export async function steamRoot(readRegistry: ReadRegistry): Promise<string | null> {
  const value = await readRegistry('HKCU\\Software\\Valve\\Steam', 'SteamPath')
  if (!value) return null
  const normalized = normalizeSlashes(value.trim())
  return normalized.length > 0 ? normalized : null
}

export async function steamLibraries(root: string, fs: SteamFs): Promise<string[]> {
  const libs = new Map<string, string>()
  const addLib = (p: string): void => {
    const normalized = normalizeLibraryPath(p)
    if (!normalized) return
    const key = normalized.toLowerCase()
    if (!libs.has(key)) libs.set(key, normalized)
  }

  addLib(root)
  const libraryFoldersPath = joinWin(root, 'steamapps', 'libraryfolders.vdf')
  let text: string
  try {
    text = await fs.readFile(libraryFoldersPath)
  } catch {
    return [...libs.values()]
  }

  let parsed: ReturnType<typeof parseVdf>
  try {
    parsed = parseVdf(text)
  } catch {
    return [...libs.values()]
  }

  const rootObj = vdfObject(parsed['libraryfolders']) ?? parsed
  for (const [key, value] of Object.entries(rootObj)) {
    if (typeof value === 'string') {
      // Old format: "1" "D:\\SteamLibrary"
      if (/^\d+$/.test(key)) addLib(value)
      continue
    }
    if (Array.isArray(value)) continue
    const entry = vdfObject(value)
    if (!entry) continue
    const p = vdfString(entry['path'])
    if (p) addLib(p)
  }
  return [...libs.values()]
}

function isInstalled(stateFlags: string | null): boolean {
  if (stateFlags === null) return false
  const n = Number.parseInt(stateFlags, 10)
  if (Number.isNaN(n)) return false
  return (n & 4) === 4
}

export function shouldSkipGame(name: string, skipNames: string[]): boolean {
  const lower = name.toLowerCase()
  return skipNames.some((s) => {
    const skip = s.toLowerCase()
    if (lower === skip) return true
    const prefix = skip + ' '
    if (lower.startsWith(prefix)) {
      const rest = lower.slice(prefix.length)
      // "Proton 9.0" should be skipped, "Proton Pinball" kept.
      return /^\d/.test(rest)
    }
    return false
  })
}

export async function installedGames(
  libraries: string[],
  fs: SteamFs,
  opts: { skipNames?: string[] } = {},
): Promise<SteamGame[]> {
  const skipNames = opts.skipNames ?? DEFAULT_SKIP_NAMES
  const games: SteamGame[] = []
  const seen = new Set<string>()

  for (const library of libraries) {
    const steamapps = joinWin(library, 'steamapps')
    let entries: string[]
    try {
      entries = await fs.readdir(steamapps)
    } catch {
      continue
    }

    for (const entry of entries) {
      if (!/^appmanifest_\d+\.acf$/i.test(entry)) continue
      const manifestPath = joinWin(steamapps, entry)
      let text: string
      try {
        text = await fs.readFile(manifestPath)
      } catch {
        continue
      }
      let parsed: ReturnType<typeof parseVdf>
      try {
        parsed = parseVdf(text)
      } catch {
        continue
      }
      const appState = vdfObject(parsed['appstate'])
      if (!appState) continue
      const appId = vdfString(appState['appid'])
      const name = vdfString(appState['name'])
      const installDir = vdfString(appState['installdir'])
      const stateFlags = vdfString(appState['stateflags'])
      if (!appId || !name || !installDir) continue
      if (!isInstalled(stateFlags)) continue
      if (shouldSkipGame(name, skipNames)) continue
      if (seen.has(appId)) continue
      seen.add(appId)

      const game: SteamGame = {
        appId,
        name,
        installDir,
        library: normalizeSlashes(library),
      }
      const size = vdfString(appState['sizeondisk'])
      if (size !== null) {
        const n = Number.parseInt(size, 10)
        if (!Number.isNaN(n)) game.sizeOnDisk = n
      }
      const lastPlayed = vdfString(appState['lastplayed'])
      if (lastPlayed !== null) {
        const n = Number.parseInt(lastPlayed, 10)
        if (!Number.isNaN(n) && n > 0) game.lastPlayed = new Date(n * 1000).toISOString()
      }
      games.push(game)
    }
  }
  return games
}

export async function coverArt(root: string, appId: string, fs: SteamFs): Promise<string | null> {
  const cacheDir = joinWin(root, 'appcache', 'librarycache')
  const candidates = [
    joinWin(cacheDir, appId, 'library_600x900.jpg'),
    joinWin(cacheDir, `${appId}_library_600x900.jpg`),
    joinWin(cacheDir, appId, 'header.jpg'),
    joinWin(cacheDir, `${appId}_header.jpg`),
  ]
  for (const candidate of candidates) {
    try {
      if (await fs.exists(candidate)) return candidate
    } catch {
      // ignore
    }
  }
  return null
}

export function launchUrl(appId: string): string {
  return `steam://rungameid/${appId}`
}

export function isAbsoluteWindowsPath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\/.test(p)
}

export function validateManualGame(input: unknown): ManualGame {
  if (input === null || typeof input !== 'object') throw new Error('Manual game must be an object')
  const obj = input as Record<string, unknown>
  const id = obj['id']
  const name = obj['name']
  const exePath = obj['exePath']
  const cover = obj['cover']
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Manual game id must be a non-empty string')
  if (typeof name !== 'string' || name.trim() === '') throw new Error('Manual game name must be a non-empty string')
  if (typeof exePath !== 'string' || exePath.trim() === '') throw new Error('Manual game exePath must be a non-empty string')
  const normalizedExe = normalizeSlashes(exePath.trim())
  if (!isAbsoluteWindowsPath(normalizedExe)) throw new Error('Manual game exePath must be absolute')
  if (!normalizedExe.toLowerCase().endsWith('.exe')) throw new Error('Manual game exePath must end with .exe')
  if (cover !== undefined && (typeof cover !== 'string' || cover.trim() === '')) {
    throw new Error('Manual game cover must be a non-empty string when provided')
  }
  return {
    id: id.trim(),
    name: name.trim(),
    exePath: normalizedExe,
    ...(typeof cover === 'string' ? { cover: cover.trim() } : {}),
  }
}

export async function listGames(deps: ListGamesDeps): Promise<ListGamesResult> {
  const problems: string[] = []
  const manual: ManualGame[] = []
  for (const [i, candidate] of (deps.manualGames ?? []).entries()) {
    try {
      manual.push(validateManualGame(candidate))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      problems.push(`manualGames[${i}]: ${message}`)
    }
  }

  let root: string | null
  try {
    root = await steamRoot(deps.readRegistry)
  } catch {
    root = null
  }

  const entries: GameEntry[] = []

  if (root) {
    let libs: string[]
    try {
      libs = await steamLibraries(root, deps.fs)
    } catch {
      libs = [root]
    }
    let games: SteamGame[]
    try {
      games = await installedGames(libs, deps.fs)
    } catch {
      games = []
    }
    for (const game of games) {
      let cover: string | null
      try {
        cover = await coverArt(root, game.appId, deps.fs)
      } catch {
        cover = null
      }
      entries.push({
        id: `steam:${game.appId}`,
        name: game.name,
        source: 'steam',
        appId: game.appId,
        installDir: game.installDir,
        library: game.library,
        ...(game.sizeOnDisk !== undefined ? { sizeOnDisk: game.sizeOnDisk } : {}),
        ...(game.lastPlayed !== undefined ? { lastPlayed: game.lastPlayed } : {}),
        cover,
        launch: launchUrl(game.appId),
      })
    }
  }

  for (const m of manual) {
    entries.push({
      id: `manual:${m.id}`,
      name: m.name,
      source: 'manual',
      exePath: m.exePath,
      cover: m.cover ?? null,
      launch: m.exePath,
    })
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return { games: entries, problems }
}
