import { BrowserWindow } from 'electron'

export interface ShellWindowOptions {
  devUrl?: string
  preloadPath: string
  rendererIndexPath: string
  isPackaged: boolean
}

/** FR-SYS-01: one full-screen window, no new windows from page content. */
export function createShellWindow(options: ShellWindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    fullscreen: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (!options.isPackaged && options.devUrl) void win.loadURL(options.devUrl)
  else void win.loadFile(options.rendererIndexPath)
  return win
}

export function showWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function hideWindow(win: BrowserWindow): void {
  if (!win.isDestroyed()) win.hide()
}

/** BR-07: the escape hotkey hides from any state and restores when already hidden. */
export function toggleWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (win.isVisible()) win.hide()
  else showWindow(win)
}
