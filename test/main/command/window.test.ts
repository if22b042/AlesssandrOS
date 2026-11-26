import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  options: undefined as undefined | Record<string, unknown>,
  loaded: [] as string[],
  files: [] as { path: string; hash?: string }[],
  registerResult: (_key: string): boolean => true,
  registered: [] as string[],
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    webContents = { setWindowOpenHandler: () => undefined }
    constructor(options: Record<string, unknown>) {
      mock.options = options
    }
    center(): void {}
    loadURL(url: string): Promise<void> {
      mock.loaded.push(url)
      return Promise.resolve()
    }
    loadFile(path: string, opts?: { hash?: string }): Promise<void> {
      mock.files.push({ path, ...(opts?.hash ? { hash: opts.hash } : {}) })
      return Promise.resolve()
    }
  }
  return {
    BrowserWindow: FakeBrowserWindow,
    globalShortcut: {
      register: (key: string) => {
        mock.registered.push(key)
        return mock.registerResult(key)
      },
      unregister: () => undefined,
    },
  }
})

import {
  COMMAND_DEFAULT_HOTKEY,
  COMMAND_FALLBACK_HOTKEY,
  COMMAND_MAX_HEIGHT,
  COMMAND_MIN_HEIGHT,
  COMMAND_WIDTH,
  createCommandWindow,
  hideCommand,
  registerCommandHotkey,
  resizeCommand,
  showCommand,
  toggleCommand,
} from '../../../src/main/command/window'

function fakeWin(visible = false) {
  const calls: string[] = []
  let isVisible = visible
  return {
    calls,
    isDestroyed: () => false,
    isVisible: () => isVisible,
    show: () => {
      calls.push('show')
      isVisible = true
    },
    hide: () => {
      calls.push('hide')
      isVisible = false
    },
    focus: () => void calls.push('focus'),
    center: () => void calls.push('center'),
    setContentSize: (w: number, h: number) => void calls.push(`size ${w}x${h}`),
  }
}

beforeEach(() => {
  mock.loaded = []
  mock.files = []
  mock.registered = []
  mock.registerResult = () => true
})

describe('command window', () => {
  it('is created hidden, frameless, on top, off the taskbar, with the secure preferences', () => {
    createCommandWindow({ preloadPath: 'p.js', rendererIndexPath: 'i.html', isPackaged: true })
    expect(mock.options).toMatchObject({
      show: false,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      width: COMMAND_WIDTH,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    expect(mock.files).toEqual([{ path: 'i.html', hash: 'command' }])
  })

  it('loads the dev server at #command when not packaged', () => {
    createCommandWindow({ preloadPath: 'p.js', rendererIndexPath: 'i.html', isPackaged: false, devUrl: 'http://localhost:5173/' })
    expect(mock.loaded).toEqual(['http://localhost:5173/#command'])
  })

  it('toggle shows when hidden and hides when visible', () => {
    const w = fakeWin()
    toggleCommand(w as never)
    expect(w.calls).toEqual(['show', 'focus'])
    toggleCommand(w as never)
    expect(w.calls).toEqual(['show', 'focus', 'hide'])
    hideCommand(w as never)
    expect(w.calls.at(-1)).toBe('hide')
    expect(w.calls.filter((c) => c === 'hide')).toHaveLength(1)
  })

  it('clamps the content height', () => {
    const w = fakeWin()
    resizeCommand(w as never, 5)
    resizeCommand(w as never, 9999)
    resizeCommand(w as never, 200.4)
    resizeCommand(w as never, Number.NaN)
    expect(w.calls).toEqual([`size ${COMMAND_WIDTH}x${COMMAND_MIN_HEIGHT}`, `size ${COMMAND_WIDTH}x${COMMAND_MAX_HEIGHT}`, `size ${COMMAND_WIDTH}x200`])
  })

  it('open latency: show() runs synchronously inside the hotkey callback', () => {
    const w = fakeWin()
    let callback: (() => void) | undefined
    registerCommandHotkey(COMMAND_DEFAULT_HOTKEY, () => toggleCommand(w as never), (_key, cb) => {
      callback = cb
      return true
    })
    const runs = 1000
    const t0 = performance.now()
    for (let i = 0; i < runs; i++) {
      callback?.() // show
      callback?.() // hide
    }
    const perPress = (performance.now() - t0) / (runs * 2)
    const first = fakeWin()
    registerCommandHotkey(COMMAND_DEFAULT_HOTKEY, () => toggleCommand(first as never), (_k, cb) => {
      callback = cb
      return true
    })
    callback?.()
    // show is the very first call, with nothing awaited before it.
    expect(first.calls[0]).toBe('show')
    // Main-process cost per press is far inside the 150 ms budget (NFR-PERF-03); the page is already loaded.
    expect(perPress).toBeLessThan(5)
    console.info(`[U4] hotkey -> show() main-process cost: ${perPress.toFixed(4)} ms per press (mocked window)`)
  })
})

describe('command hotkey', () => {
  it('registers the requested accelerator', () => {
    expect(registerCommandHotkey('Control+Alt+Space', () => undefined)).toBe('Control+Alt+Space')
    expect(mock.registered).toEqual(['Control+Alt+Space'])
  })

  it('falls back when the accelerator is taken, or throws', () => {
    mock.registerResult = (key) => key === COMMAND_FALLBACK_HOTKEY
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(registerCommandHotkey('Control+Alt+Space', () => undefined)).toBe(COMMAND_FALLBACK_HOTKEY)
    expect(mock.registered).toEqual(['Control+Alt+Space', COMMAND_FALLBACK_HOTKEY])
    mock.registered = []
    expect(
      registerCommandHotkey('Bad+Key', () => undefined, (key) => {
        if (key === 'Bad+Key') throw new Error('invalid')
        return true
      }),
    ).toBe(COMMAND_FALLBACK_HOTKEY)
  })

  it('returns undefined when nothing can be registered', () => {
    mock.registerResult = () => false
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(registerCommandHotkey('Control+Alt+Space', () => undefined)).toBeUndefined()
    mock.registered = []
    expect(registerCommandHotkey(COMMAND_FALLBACK_HOTKEY, () => undefined)).toBeUndefined()
    expect(mock.registered).toEqual([COMMAND_FALLBACK_HOTKEY])
  })

  it('showCommand shows then focuses', () => {
    const w = fakeWin()
    showCommand(w as never)
    expect(w.calls).toEqual(['show', 'focus'])
  })
})
