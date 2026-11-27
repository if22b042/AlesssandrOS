import { ulid } from 'ulid'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipcMain } from 'electron'
import type { DataStore } from '../../../src/main/data/DataStore'
import { registerShell, startShell } from '../../../src/main/shell'
import { editCommand, isEditAction } from '../../../src/main/shell/ipc'
import { applyAutostart } from '../../../src/main/shell/autostart'
import { trayMenuTemplate } from '../../../src/main/shell/tray'
import { registerHotkey } from '../../../src/main/shell/hotkeys'
import { loadSettings, updateSettings } from '../../../src/main/shell/settings'
import { settingsSchema, type Settings } from '../../../src/shared/types'

const mock = vi.hoisted(() => ({
  isPackaged: true,
  visible: true,
  loginCalls: [] as Array<{ openAtLogin: boolean }>,
  registeredKeys: [] as string[],
  registerResult: (_key: string): boolean => true,
  quitCalls: 0,
  hideCalls: 0,
  showCalls: 0,
  windows: 0,
  trays: 0,
  closeHandler: undefined as undefined | ((event: { preventDefault(): void }) => void),
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    webContents = { setWindowOpenHandler: () => undefined }

    constructor(_options: unknown) {
      mock.windows++
    }

    on(event: string, handler: (event: unknown) => void): this {
      if (event === 'close') mock.closeHandler = handler as (event: { preventDefault(): void }) => void
      return this
    }

    once(): this {
      return this
    }

    hide(): void {
      mock.hideCalls++
    }

    show(): void {
      mock.showCalls++
    }

    focus(): void {
      return
    }

    restore(): void {
      return
    }

    isDestroyed(): boolean {
      return false
    }

    isMinimized(): boolean {
      return false
    }

    isVisible(): boolean {
      return mock.visible
    }

    loadURL(): Promise<void> {
      return Promise.resolve()
    }

    loadFile(): Promise<void> {
      return Promise.resolve()
    }

    removeAllListeners(): void {
      return
    }
  }

  return {
    app: {
      get isPackaged(): boolean {
        return mock.isPackaged
      },
      requestSingleInstanceLock: vi.fn(() => true),
      on: vi.fn(),
      off: vi.fn(),
      quit: vi.fn(() => {
        mock.quitCalls++
      }),
      setLoginItemSettings: vi.fn((settings: { openAtLogin: boolean }) => mock.loginCalls.push(settings)),
    },
    BrowserWindow: FakeBrowserWindow,
    globalShortcut: {
      register: vi.fn((key: string, _callback: () => void) => {
        mock.registeredKeys.push(key)
        return mock.registerResult(key)
      }),
      unregister: vi.fn(),
    },
    nativeImage: { createFromBuffer: vi.fn(() => ({ addRepresentation: () => undefined })) },
    Menu: { buildFromTemplate: vi.fn((template: unknown) => template) },
    Tray: class {
      constructor() {
        mock.trays++
      }
      setToolTip(): void {
        return
      }
      setContextMenu(): void {
        return
      }
      on(): void {
        return
      }
      destroy(): void {
        return
      }
    },
    ipcMain: { handle: vi.fn() },
  }
})

/** Minimal in-memory DataStore: only settings are relevant to the shell. */
function memoryStore(rows: Settings[] = []): DataStore {
  const settings = [...rows]
  return {
    async read() {
      return null
    },
    async write(file: Parameters<DataStore['write']>[0]) {
      const fm = settingsSchema.parse(file.frontmatter)
      const now = new Date().toISOString()
      const row: Settings = { ...fm, id: fm.id || ulid(), created: now, updated: now, device: 'test' }
      settings[0] = row
      return { frontmatter: row, body: file.body ?? '', path: 'settings/settings.md' }
    },
    async list() {
      return settings.map((frontmatter) => ({ frontmatter, body: '', path: 'settings/settings.md' }))
    },
    async delete() {
      return ''
    },
    watch() {
      return () => undefined
    },
    async rebuildIndex() {
      return
    },
  } as unknown as DataStore
}

beforeEach(() => {
  mock.isPackaged = true
  mock.visible = true
  mock.loginCalls = []
  mock.registeredKeys = []
  mock.registerResult = () => true
  mock.quitCalls = 0
  mock.hideCalls = 0
  mock.showCalls = 0
  mock.windows = 0
  mock.trays = 0
  mock.closeHandler = undefined
  vi.mocked(ipcMain.handle).mockClear()
})

describe('shell settings', () => {
  it('creates default settings when missing', async () => {
    const store = memoryStore()
    const settings = await loadSettings(store)
    expect(settings).toMatchObject({
      autostart: true,
      escapeHotkey: 'Super+Escape',
      timeZone: 'Europe/Vienna',
      localModel: 'qwen3:8b',
      titoExclude: [],
    })
    expect(await store.list('settings')).toHaveLength(1)
    expect((await loadSettings(store)).id).toBe(settings.id)
  })

  it('rejects a bad settings value', async () => {
    const store = memoryStore()
    await expect(updateSettings(store, { autostart: 'yes' as never })).rejects.toThrow(/Invalid settings/)
    expect((await loadSettings(store)).autostart).toBe(true)
    await expect(updateSettings(store, { timeZone: '' })).rejects.toThrow(/Invalid settings/)
  })

  it('registers the shell IPC channels', async () => {
    const store = memoryStore()
    registerShell(store)
    const calls = vi.mocked(ipcMain.handle).mock.calls
    expect(calls.map((c) => c[0])).toEqual(['shell:get-settings', 'shell:set-settings', 'shell:edit', 'shell:hide'])
    const get = calls[0]?.[1]
    const settings = await get?.({} as never, undefined)
    expect(settings).toMatchObject({ escapeHotkey: 'Super+Escape' })
  })
})

describe('shell:edit', () => {
  it('only knows the four edit actions', () => {
    for (const a of ['cut', 'copy', 'paste', 'selectAll']) expect(isEditAction(a)).toBe(true)
    for (const a of ['undo', 'delete', 'toString', '', 'executeJavaScript']) expect(isEditAction(a)).toBe(false)
  })

  it('refuses an unknown action and runs a known one on the sender', () => {
    registerShell(memoryStore())
    const edit = vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === 'shell:edit')?.[1]
    const paste = vi.fn()
    expect(() => edit?.({ sender: { paste } } as never, { action: 'openDevTools' })).toThrow(/unknown action/)
    expect(paste).not.toHaveBeenCalled()
    edit?.({ sender: { paste } } as never, { action: 'paste' })
    expect(paste).toHaveBeenCalledTimes(1)
  })

  it('editCommand calls the matching webContents method', () => {
    const c = { cut: vi.fn(), copy: vi.fn(), paste: vi.fn(), selectAll: vi.fn() }
    editCommand(c, 'selectAll')
    expect(c.selectAll).toHaveBeenCalledTimes(1)
    expect(c.cut).not.toHaveBeenCalled()
  })
})

describe('shell hotkeys', () => {
  it('uses the fallback when globalShortcut.register returns false', async () => {
    mock.registerResult = (key) => !key.startsWith('Super+')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const chosen = registerHotkey('Super+Escape', () => undefined)
    expect(chosen).toBe('Control+Alt+H')
    expect(mock.registeredKeys).toEqual(['Super+Escape', 'Control+Alt+H'])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('reports failure (undefined) when neither the hotkey nor the fallback registers', () => {
    mock.registerResult = () => false
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(registerHotkey('Super+Escape', () => undefined)).toBeUndefined()
    warn.mockRestore()
  })
})

describe('shell autostart', () => {
  it('never registers autostart when not packaged', () => {
    mock.isPackaged = false
    applyAutostart(true)
    expect(mock.loginCalls).toEqual([])

    mock.isPackaged = true
    applyAutostart(true)
    expect(mock.loginCalls).toEqual([{ openAtLogin: true }])
  })
})

describe('shell window', () => {
  it('hides the window on close instead of quitting', async () => {
    const handle = await startShell({ store: memoryStore(), preloadPath: 'preload.js', rendererIndexPath: 'index.html' })
    expect(mock.windows).toBe(1)
    expect(mock.trays).toBe(1)

    const event = { preventDefault: vi.fn() }
    mock.closeHandler?.(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(mock.hideCalls).toBe(1)
    expect(mock.quitCalls).toBe(0)

    handle.dispose()
  })
})

describe('tray Pause Tito', () => {
  type Item = { label?: string; enabled?: boolean; click?: () => void }
  const make = (initial: 'running' | 'paused' | 'stopped') => {
    let state = initial
    const actions = {
      show: vi.fn(),
      quit: vi.fn(),
      pauseTito: vi.fn(() => {
        state = 'paused'
      }),
      resumeTito: vi.fn(() => {
        state = 'running'
      }),
      titoState: () => state,
    }
    const refresh = vi.fn()
    return { actions, refresh, items: (): Item[] => trayMenuTemplate(actions, refresh) as Item[] }
  }

  it('shows Pause Tito while running and toggles to Resume Tito', () => {
    const t = make('running')
    expect(t.items().map((i) => i.label)).toContain('Tito: running')
    t.items().find((i) => i.label === 'Pause Tito')?.click?.()
    expect(t.actions.pauseTito).toHaveBeenCalledTimes(1)
    expect(t.refresh).toHaveBeenCalledTimes(1)
    const labels = t.items().map((i) => i.label)
    expect(labels).toContain('Tito: paused')
    expect(labels).not.toContain('Pause Tito')
    t.items().find((i) => i.label === 'Resume Tito')?.click?.()
    expect(t.actions.resumeTito).toHaveBeenCalledTimes(1)
    expect(t.items().map((i) => i.label)).toContain('Pause Tito')
  })

  it('offers no toggle when Tito is not running, and keeps Show and Quit', () => {
    const items = make('stopped').items()
    expect(items.map((i) => i.label)).toContain('Tito: not running')
    expect(items.some((i) => i.label === 'Pause Tito' || i.label === 'Resume Tito')).toBe(false)
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['Show', 'Quit']))
  })

  it('startShell wires the tito handle into the tray', async () => {
    const tito = { state: () => 'running' as const, pause: vi.fn(), resume: vi.fn() }
    const handle = await startShell({ store: memoryStore(), preloadPath: 'preload.js', rendererIndexPath: 'index.html', tito })
    expect(mock.trays).toBe(1)
    handle.dispose()
  })
})
