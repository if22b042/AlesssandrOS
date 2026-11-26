import { hostname } from 'node:os'
import { join } from 'node:path'
import { app, utilityProcess } from 'electron'
import type { Settings } from '../shared/types'
import { createAiLayer, registerAi } from './ai'
import { createDataStore } from './data'
import { registerData } from './data/ipc'
import { createHistoryService, type GitHistoryService } from './history'
import { registerHistory } from './history/ipc'
import { registerShell, startShell, type ShellHandle } from './shell'
import { loadSettings } from './shell/settings'
import { startTito, type TitoHandle } from '../tito'

// Single instance first, before any module opens the data folder (a second launch only focuses the first).
if (!app.requestSingleInstanceLock()) app.quit()

let history: GitHistoryService | undefined
/** Kept at module level so the tray is never garbage-collected. */
let shell: ShellHandle | undefined
let tito: TitoHandle | undefined

function dataRoot(): string {
  const fromEnv = process.env['AOS_DATA_DIR']
  if (fromEnv) return fromEnv
  return app.isPackaged ? 'A:\\Documents\\AlessandrOS-data' : join(app.getAppPath(), '.dev-data')
}

/** Module registry: each bundle registers its IPC handlers here (B1 data, B2 history, B3 shell, B6 AI). */
async function start(): Promise<void> {
  const root = dataRoot()
  const device = (process.env['AOS_DEVICE'] ?? hostname()).toLowerCase()

  const store = await createDataStore({ root, device })
  registerData(store)

  try {
    history = await createHistoryService({ root, device, store })
    registerHistory(history)
    history.start()
  } catch (e) {
    console.error('[history] disabled:', e) // e.g. git missing; the app still starts
  }

  let settings: Settings = await loadSettings(store)
  store.watch((change) => {
    if (change.type !== 'settings') return
    void loadSettings(store).then((s) => {
      settings = s
      tito?.setExclude(s.titoExclude)
    })
  })
  registerAi(createAiLayer({ settings: () => settings, logPath: join(app.getPath('userData'), 'ai-log.jsonl') }))

  // Tito (FR-TIT-01..03): separate utility process; screen-time data stays on this PC.
  tito = startTito({
    dataRoot: root,
    device,
    exclude: settings.titoExclude,
    forkPath: join(__dirname, 'tito.js'),
    fork: (path) => utilityProcess.fork(path, [], { serviceName: 'AlessandrOS Tito' }),
  })
  void tito.start().catch((e: unknown) => console.error('[tito] not started:', e))

  registerShell(store)
  shell = await startShell({
    store,
    devUrl: app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'],
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererIndexPath: join(__dirname, '../renderer/index.html'),
  })
}

void app.whenReady().then(start)

let flushed = false
app.on('before-quit', (event) => {
  if (flushed || !history) return
  event.preventDefault()
  flushed = true
  void Promise.allSettled([tito?.stop(), history.close()]).finally(() => {
    shell?.dispose()
    app.quit()
  })
})
