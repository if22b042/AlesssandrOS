import { spawn } from 'node:child_process'
import { access, readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ulid } from 'ulid'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import {
  listGames,
  readWindowsRegistry,
  validateManualGame,
  type ManualGame,
  type ReadRegistry,
  type SteamFs,
} from '../games'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

export const GAMES_REGISTRY_FILE = 'games/registry.json'

const addSchema = z.strictObject({ name: z.string().trim().min(1).max(200), exePath: z.string().min(1).max(1000), cover: z.string().min(1).max(1000).optional() })
const removeSchema = z.strictObject({ id: z.string().min(1).max(100) })
const launchSchema = z.union([
  z.strictObject({ appId: z.string().regex(/^\d{1,12}$/, 'digits only') }),
  z.strictObject({ manualId: z.string().min(1).max(100) }),
])

export function nodeSteamFs(): SteamFs {
  return {
    readFile: (p) => readFile(p, 'utf8'),
    readdir: (p) => readdir(p),
    exists: (p) =>
      access(p).then(
        () => true,
        () => false,
      ),
  }
}

/** Starts an exe detached, with no shell and no arguments. */
export function nodeLaunchExe(exePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, [], { cwd: dirname(exePath), detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

export interface GamesDeps {
  handle: Handle
  dataRoot: string
  /** Electron `shell.openExternal`. */
  openExternal: (url: string) => Promise<void>
  launchExe?: (exePath: string) => Promise<void>
  fs?: SteamFs
  readRegistry?: ReadRegistry
  exeExists?: (path: string) => Promise<boolean>
}

export function registerGames(deps: GamesDeps): void {
  const { handle } = deps
  const registryPath = join(deps.dataRoot, GAMES_REGISTRY_FILE)
  const fs = deps.fs ?? nodeSteamFs()
  const launchExe = deps.launchExe ?? nodeLaunchExe
  const exeExists = deps.exeExists ?? ((p: string): Promise<boolean> => fs.exists(p))

  async function manualGames(): Promise<ManualGame[]> {
    const raw = await readFileOrNull(registryPath)
    if (!raw) return []
    try {
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as unknown[]).flatMap((g) => { try { return [validateManualGame(g)] } catch { return [] } }) : []
    } catch {
      return []
    }
  }
  const save = (games: ManualGame[]): Promise<void> => writeFileAtomic(registryPath, JSON.stringify(games, null, 2) + '\n')

  handle(CHANNELS.games.list, async () =>
    listGames({ fs, readRegistry: deps.readRegistry ?? readWindowsRegistry, manualGames: await manualGames() }),
  )

  handle(CHANNELS.games.launch, async (payload) => {
    const req = parsePayload(CHANNELS.games.launch, launchSchema, payload)
    if ('appId' in req) {
      // Only digits reach the URL: no arbitrary protocol or host.
      await deps.openExternal(`steam://rungameid/${req.appId}`)
      return
    }
    const game = (await manualGames()).find((g) => g.id === req.manualId)
    if (!game) throw new Error('games:launch: unknown game')
    if (!(await exeExists(game.exePath))) throw new Error('games:launch: the game file no longer exists')
    await launchExe(game.exePath)
  })

  handle(CHANNELS.games.addManual, async (payload) => {
    const input = parsePayload(CHANNELS.games.addManual, addSchema, payload)
    const game = validateManualGame({ id: ulid(), ...input })
    await save([...(await manualGames()), game])
    return game
  })

  handle(CHANNELS.games.removeManual, async (payload) => {
    const { id } = parsePayload(CHANNELS.games.removeManual, removeSchema, payload)
    const all = await manualGames()
    const next = all.filter((g) => g.id !== id)
    if (next.length === all.length) return false
    await save(next)
    return true
  })
}
