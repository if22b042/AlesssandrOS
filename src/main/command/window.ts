/** Owner: U4. The command bar window (FR-AL-40): pre-created hidden, shown synchronously by a global hotkey. */
import { BrowserWindow, globalShortcut } from 'electron'

export const COMMAND_DEFAULT_HOTKEY = 'Control+Alt+Space'
export const COMMAND_FALLBACK_HOTKEY = 'Control+Shift+Space'
export const COMMAND_WIDTH = 720
export const COMMAND_MIN_HEIGHT = 72
export const COMMAND_MAX_HEIGHT = 560

export interface CommandWindowOptions {
  devUrl?: string
  preloadPath: string
  rendererIndexPath: string
  isPackaged: boolean
}

/** Frameless, always on top, off the taskbar. A real OS window: no drawn chrome. */
export function createCommandWindow(options: CommandWindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: COMMAND_WIDTH,
    height: COMMAND_MIN_HEIGHT,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#0c1220',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    useContentSize: true,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.center()
  if (!options.isPackaged && options.devUrl) void win.loadURL(`${options.devUrl.replace(/#.*$/, '')}#command`)
  else void win.loadFile(options.rendererIndexPath, { hash: 'command' })
  return win
}

type WinLike = Pick<BrowserWindow, 'isDestroyed' | 'isVisible' | 'show' | 'hide' | 'focus' | 'center' | 'setContentSize'>

/** NFR-PERF-03: show() is the first and only synchronous step; focus follows. */
export function showCommand(win: WinLike): void {
  if (win.isDestroyed()) return
  win.show()
  win.focus()
}

export function hideCommand(win: WinLike): void {
  if (!win.isDestroyed() && win.isVisible()) win.hide()
}

export function toggleCommand(win: WinLike): void {
  if (win.isDestroyed()) return
  if (win.isVisible()) win.hide()
  else showCommand(win)
}

/** The page reports its content height; the window follows within sane bounds. */
export function resizeCommand(win: WinLike, height: number): void {
  if (win.isDestroyed() || !Number.isFinite(height)) return
  const h = Math.round(Math.min(COMMAND_MAX_HEIGHT, Math.max(COMMAND_MIN_HEIGHT, height)))
  win.setContentSize(COMMAND_WIDTH, h)
}

/** Requested accelerator first, then the fallback. Returns the one that is registered, or undefined. */
export function registerCommandHotkey(
  accelerator: string,
  onTrigger: () => void,
  register: (key: string, cb: () => void) => boolean = (k, cb) => globalShortcut.register(k, cb),
): string | undefined {
  const attempts = accelerator === COMMAND_FALLBACK_HOTKEY ? [accelerator] : [accelerator, COMMAND_FALLBACK_HOTKEY]
  for (const key of attempts) {
    try {
      if (register(key, onTrigger)) return key
    } catch (error) {
      console.warn(`[command] registering "${key}" failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    console.warn(`[command] could not register "${key}"`)
  }
  return undefined
}

export function unregisterCommandHotkey(accelerator: string): void {
  try {
    globalShortcut.unregister(accelerator)
  } catch {
    /* already gone */
  }
}
