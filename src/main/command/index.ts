/** Owner: U4. Command bar: IPC handlers (`command:*`), the window and the global hotkey. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import { commandActionSchema } from '../../shared/command'
import { CHANNELS } from '../../shared/ipc/channels'
import type { Settings } from '../../shared/types'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import { listGames, readWindowsRegistry, validateManualGame, type GameEntry, type ManualGame } from '../games'
import { addTodoToText, ProjectRegistry, REGISTRY_FILE, type StatusIo } from '../projects'
import { loadSettings } from '../shell/settings'
import { GAMES_REGISTRY_FILE, nodeLaunchExe, nodeSteamFs } from '../wiring/games'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../wiring/util'
import { CommandExecutor, type ExecuteDeps } from './execute'
import { interpret } from './interpret'
import {
  COMMAND_DEFAULT_HOTKEY,
  createCommandWindow,
  hideCommand,
  registerCommandHotkey,
  resizeCommand,
  toggleCommand,
  unregisterCommandHotkey,
  type CommandWindowOptions,
} from './window'

export type * from './contract'
export { CommandExecutor } from './execute'
export { interpret } from './interpret'

const interpretSchema = z.strictObject({ text: z.string().trim().min(1).max(2000) })
const executeSchema = z.strictObject({
  action: commandActionSchema,
  raw: z.string().trim().min(1).max(2000),
  pendingId: z.string().min(1).max(40).optional(),
})
const idSchema = z.strictObject({ id: z.string().min(1).max(40) })
const resizeSchema = z.strictObject({ height: z.number().finite() })

export interface RegisterCommandDeps extends ExecuteDeps {
  handle: Handle
  ai: Pick<AiLayer, 'run'>
  hide(): void
  resize(height: number): void
}

/** Registers the `command:*` channels. Everything node- or Electron-specific arrives through `deps`. */
export function registerCommand(deps: RegisterCommandDeps): CommandExecutor {
  const { handle } = deps
  const executor = new CommandExecutor(deps)
  handle(CHANNELS.command.interpret, (p) => interpret(parsePayload(CHANNELS.command.interpret, interpretSchema, p).text, deps))
  handle(CHANNELS.command.execute, (p) => {
    const req = parsePayload(CHANNELS.command.execute, executeSchema, p)
    return executor.execute({ action: req.action, raw: req.raw, ...(req.pendingId ? { pendingId: req.pendingId } : {}) })
  })
  handle(CHANNELS.command.undo, () => executor.undo())
  handle(CHANNELS.command.pending, () => executor.pending())
  handle(CHANNELS.command.dismiss, async (p) => executor.dismiss(parsePayload(CHANNELS.command.dismiss, idSchema, p).id))
  handle(CHANNELS.command.hide, () => deps.hide())
  handle(CHANNELS.command.resize, (p) => deps.resize(parsePayload(CHANNELS.command.resize, resizeSchema, p).height))
  return executor
}

export interface StartCommandOptions extends CommandWindowOptions {
  handle: Handle
  store: DataStore
  dataRoot: string
  device: string
  ai: Pick<AiLayer, 'run'>
  /** The main window, to navigate it for `open` and `search`. */
  getMainWindow: () => BrowserWindow | undefined
  openExternal: (url: string) => Promise<void>
  now?: () => Date
}

export interface CommandHandle {
  window: BrowserWindow
  dispose(): void
}

const ROUTE = /^[a-z0-9-]+(\?q=[A-Za-z0-9%._~-]*)?$/

function nodeOpenApp(exe: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** Pre-creates the hidden window, wires the real back ends and registers the hotkey (and re-registers it on settings change). */
export async function startCommand(options: StartCommandOptions): Promise<CommandHandle> {
  const { store, dataRoot } = options
  const window = createCommandWindow(options)
  let quitting = false

  window.on('blur', () => hideCommand(window))
  window.on('close', (event: { preventDefault(): void }) => {
    if (quitting) return
    event.preventDefault()
    hideCommand(window)
  })

  const registry = new ProjectRegistry({
    read: () => readFileOrNull(join(dataRoot, REGISTRY_FILE)),
    write: (text) => writeFileAtomic(join(dataRoot, REGISTRY_FILE), text),
    folderExists: async () => true,
  })
  const statusIo: StatusIo = { read: readFileOrNull, writeAtomic: writeFileAtomic }

  async function gameEntries(): Promise<GameEntry[]> {
    const raw = await readFileOrNull(join(dataRoot, GAMES_REGISTRY_FILE))
    let manual: ManualGame[] = []
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : []
      if (Array.isArray(parsed)) manual = (parsed as unknown[]).flatMap((g) => { try { return [validateManualGame(g)] } catch { return [] } })
    } catch {
      manual = []
    }
    return (await listGames({ fs: nodeSteamFs(), readRegistry: readWindowsRegistry, manualGames: manual })).games
  }

  const openRoute = (route: string): void => {
    if (!ROUTE.test(route)) return
    hideCommand(window)
    const main = options.getMainWindow()
    if (!main || main.isDestroyed()) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
    void main.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#' + route)}`).catch(() => undefined)
  }

  registerCommand({
    handle: options.handle,
    ai: options.ai,
    store,
    dataRoot,
    device: options.device,
    now: options.now ?? (() => new Date()),
    projects: {
      list: async () => (await registry.list()).map((p) => ({ id: p.id, name: p.name })),
      addTodo: async (id, text) => {
        const project = (await registry.list()).find((p) => p.id === id)
        if (!project) throw new Error('Unknown project')
        const path = join(project.folder, 'STATUS.md')
        const before = (await statusIo.read(path)) ?? ''
        const after = addTodoToText(before, text)
        await statusIo.writeAtomic(path, after)
        return async () => {
          if ((await statusIo.read(path)) !== after) return false
          await statusIo.writeAtomic(path, before)
          return true
        }
      },
    },
    games: {
      list: async () => (await gameEntries()).map((g) => ({ id: g.id, name: g.name })),
      launch: async (id) => {
        const game = (await gameEntries()).find((g) => g.id === id)
        if (!game) throw new Error('Unknown game')
        if (game.appId !== undefined && /^\d{1,12}$/.test(game.appId)) await options.openExternal(`steam://rungameid/${game.appId}`)
        else if (game.exePath) await nodeLaunchExe(game.exePath)
        else throw new Error('This game cannot be started')
      },
    },
    openApp: nodeOpenApp,
    openRoute,
    hide: () => hideCommand(window),
    resize: (height) => resizeCommand(window, height),
  })

  let current: string | undefined
  const applyHotkey = async (): Promise<void> => {
    const settings: Settings = await loadSettings(store)
    if (current) unregisterCommandHotkey(current)
    current = registerCommandHotkey(settings.commandHotkey ?? COMMAND_DEFAULT_HOTKEY, () => toggleCommand(window))
    if (current === undefined) console.warn('[command] no hotkey could be registered; the command bar cannot open')
  }
  await applyHotkey().catch((e: unknown) => console.warn(`[command] ${String(e)}`))
  const unwatch = store.watch((change) => {
    if (change.type === 'settings') void applyHotkey().catch(() => undefined)
  })

  return {
    window,
    dispose(): void {
      quitting = true
      unwatch()
      if (current) unregisterCommandHotkey(current)
      current = undefined
      window.removeAllListeners('close')
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
