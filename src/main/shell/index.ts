import { app, type BrowserWindow } from 'electron'
import type { Settings } from '../../shared/types'
import type { TitoRecorder } from '../../tito/TitoRecorder'
import type { DataStore } from '../data/DataStore'
import { applyAutostart } from './autostart'
import { registerHotkey, unregisterHotkey } from './hotkeys'
import { clearShellState, registerShell, setShellState } from './ipc'
import { loadSettings, updateSettings } from './settings'
import { createTray } from './tray'
import { createShellWindow, hideWindow, showWindow, toggleWindow } from './window'

export { registerShell }

export interface StartShellOptions {
  store: DataStore
  devUrl?: string
  preloadPath: string
  rendererIndexPath: string
  /** Tito handle for the tray's Pause/Resume item; without it the item shows "not running". */
  tito?: Pick<TitoRecorder, 'state' | 'pause' | 'resume'>
}

export interface ShellHandle {
  window: BrowserWindow
  dispose(): void
}

/** FR-SYS-01..04 / FR-SYS-08: window, tray, escape hotkey, autostart and settings. */
export async function startShell(deps: StartShellOptions): Promise<ShellHandle> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    // This instance exits; stay pending so no second window is ever created.
    return await new Promise<ShellHandle>(() => {})
  }

  const window = createShellWindow({
    devUrl: deps.devUrl,
    preloadPath: deps.preloadPath,
    rendererIndexPath: deps.rendererIndexPath,
    isPackaged: app.isPackaged,
  })

  let quitting = false
  let currentHotkey: string | undefined

  /** Applies settings and returns the settings as they are actually in effect (after any hotkey fallback). */
  const applySettings = async (settings: Settings): Promise<Settings> => {
    applyAutostart(settings.autostart)
    if (currentHotkey) unregisterHotkey(currentHotkey)
    const effective = registerHotkey(settings.escapeHotkey, () => toggleWindow(window))
    currentHotkey = effective
    // No accelerator could be registered: keep the user's stored value and report the failure (BR-07 is at risk).
    if (effective === undefined) throw new Error(`Hotkey "${settings.escapeHotkey}" and the fallback could not be registered`)
    // If Windows reserves the requested accelerator, persist the working fallback and return it.
    if (effective !== settings.escapeHotkey) return await updateSettings(deps.store, { escapeHotkey: effective })
    return settings
  }

  setShellState(deps.store, { hide: () => hideWindow(window), applySettings })

  const tray = createTray({
    show: () => showWindow(window),
    quit: () => {
      quitting = true
      app.quit()
    },
    pauseTito: () => deps.tito?.pause(),
    resumeTito: () => deps.tito?.resume(),
    titoState: () => deps.tito?.state() ?? 'stopped',
  })

  // Closing hides to the tray; only the tray Quit item (or dispose) ends the app.
  window.on('close', (event: { preventDefault(): void }) => {
    if (quitting) return
    event.preventDefault()
    hideWindow(window)
  })

  const onSecondInstance = (): void => showWindow(window)
  app.on('second-instance', onSecondInstance)
  // Any quit path (tray, logoff, shutdown, app.quit elsewhere) must be allowed to close the window.
  const onBeforeQuit = (): void => {
    quitting = true
  }
  app.on('before-quit', onBeforeQuit)

  await applySettings(await loadSettings(deps.store)).catch((e: unknown) => console.warn(`[shell] ${String(e)}`))

  return {
    window,
    dispose(): void {
      quitting = true
      app.off('second-instance', onSecondInstance)
      app.off('before-quit', onBeforeQuit)
      window.removeAllListeners('close')
      if (currentHotkey) unregisterHotkey(currentHotkey)
      currentHotkey = undefined
      tray.destroy()
      clearShellState()
    },
  }
}
