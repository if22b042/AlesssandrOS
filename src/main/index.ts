import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { app, Notification, safeStorage, shell as electronShell, utilityProcess } from 'electron'
import type { Settings } from '../shared/types'
import { createAiLayer, registerAi } from './ai'
import { DEFAULT_FALLBACK_MODELS } from './ai/providers/opencode'
import { createDataStore } from './data'
import { registerData, registerDataEvents } from './data/ipc'
import { createHistoryService, type GitHistoryService } from './history'
import { registerHistory } from './history/ipc'
import { handle } from './ipc'
import { registerRituals } from './rituals'
import { migrateSettings, registerWiring, type WiringHandle } from './wiring'
import { startCommand, type CommandHandle } from './command'
import { createBriefUpdater, createDigestQueue, createStudyEnv, tagCourseCards, makeStarterCards, registerPractice, registerRecords, registerStudy, registerSubject, registerUmberto, withPractice, createGuide, readGrades, registerGuide } from './umberto'
import { registerPlans } from './plans'
import { listRegisteredProjects, registerFilippo } from './filippo'
import { registerShell, startShell, type ShellHandle } from './shell'
import { loadSettings } from './shell/settings'
import { startTito, type TitoHandle } from '../tito'
import { registerTitoInsights, type TitoInsightsHandle } from './tito-insights'
import { hideWindow, showWindow } from './shell/window'
import { registerPhoneSync, type PhoneSyncHandle } from './sync'
import { registerWatch, type WatchHandle } from './watch'

// Single instance first, before any module opens the data folder (a second launch only focuses the first).
if (!app.requestSingleInstanceLock()) app.quit()

let history: GitHistoryService | undefined
/** Kept at module level so the tray is never garbage-collected. */
let shell: ShellHandle | undefined
let tito: TitoHandle | undefined
let wiring: WiringHandle | undefined
let command: CommandHandle | undefined
let titoInsights: TitoInsightsHandle | undefined
let phone: PhoneSyncHandle | undefined
let watch: WatchHandle | undefined
let briefUpdater: { dispose(): void } | undefined

function dataRoot(): string {
  const fromEnv = process.env['AOS_DATA_DIR']
  if (fromEnv) return fromEnv
  // The Windows Documents folder of whoever runs it, so a copied data folder is found on any PC.
  return app.isPackaged ? join(app.getPath('documents'), 'AlessandrOS-data') : join(app.getAppPath(), '.dev-data')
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

  await migrateSettings(store)
  let settings: Settings = await loadSettings(store)
  store.watch((change) => {
    if (change.type !== 'settings') return
    void loadSettings(store).then((s) => {
      settings = s
      tito?.setExclude(s.titoExclude)
    })
  })
  const ai = createAiLayer({
    settings: () => settings,
    logPath: join(app.getPath('userData'), 'ai-log.jsonl'),
    fallbackModels: () => settings.umbertoFallbackModels ?? [...DEFAULT_FALLBACK_MODELS],
  })
  registerAi(ai)
  registerRituals({ handle, store, dataRoot: root, device, ai })

  // Tito (FR-TIT-01..03): separate utility process; screen-time data stays on this PC.
  tito = startTito({
    dataRoot: root,
    device,
    exclude: settings.titoExclude,
    forkPath: join(__dirname, 'tito.js').replace('app.asar', 'app.asar.unpacked'),
    fork: (path) => utilityProcess.fork(path, [], { serviceName: 'AlessandrOS Tito' }),
  })
  void tito.start().catch((e: unknown) => console.error('[tito] not started:', e))

  registerShell(store)
  shell = await startShell({
    store,
    devUrl: app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'],
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererIndexPath: join(__dirname, '../renderer/index.html'),
    ...(tito ? { tito } : {}),
  })
  registerDataEvents(store, () => shell?.window)
  const studyEnv = createStudyEnv({ dataRoot: root, store, ai, fallbackActive: () => ai.status().fallback.active })
  const practice = { env: studyEnv, store, device }
  // After a brief update: tag older cards with their topics, then make starter cards for new lectures.
  const briefs = createBriefUpdater(studyEnv, {
    onUpdated: async (course, brief) => {
      await tagCourseCards(store, course, brief)
      await makeStarterCards(practice, course)
    },
  })
  briefUpdater = briefs
  const guide = createGuide(studyEnv, store)
  const digestQueue = createDigestQueue(studyEnv, { onDone: (pdf) => briefs.digestDone(pdf) })
  wiring = registerWiring({
    handle,
    store,
    dataRoot: root,
    userDataDir: app.getPath('userData'),
    claudeProjectsRoot: join(homedir(), '.claude', 'projects'),
    device,
    ai,
    ...(tito ? { tito } : {}),
    ...(history ? { history } : {}),
    safeStorage,
    openExternal: (url) => electronShell.openExternal(url),
    afterSync: async () => {
      await digestQueue.scan()
      guide.afterSync()
    },
  })
  registerUmberto({ handle, dataRoot: root, openPath: (p) => electronShell.openPath(p) })
  registerStudy({ handle, env: studyEnv, queue: digestQueue, aiStatus: () => ai.status(), overlay: (course, brief) => withPractice(studyEnv, store, course, brief) })
  registerPractice({ handle, ...practice, thresholds: async (course) => (await readGrades(root, course)).thresholds, onDone: () => guide.afterPractice() })
  registerGuide({ handle, env: studyEnv, store, guide })
  registerRecords({ handle, dataRoot: root })
  registerSubject({ handle, env: studyEnv, queue: digestQueue, store, device })
  registerPlans({ handle, store, dataRoot: root, device, ai, openExternal: (url) => electronShell.openExternal(url) })
  registerFilippo({ handle, dataRoot: root, projects: () => listRegisteredProjects(root), openPath: (p) => electronShell.openPath(p) })
  titoInsights = registerTitoInsights({
    handle,
    store,
    dataRoot: root,
    device,
    notify: (title, body) => new Notification({ title, body, silent: true }).show(),
    showNudge: () => {
      const win = shell?.window
      if (!win || win.isDestroyed()) return
      void win.webContents.executeJavaScript("location.hash = '#nudge'").finally(() => showWindow(win))
    },
    hideWindow: () => {
      if (shell?.window) hideWindow(shell.window)
    },
  })
  command = await startCommand({
    handle,
    store,
    dataRoot: root,
    device,
    ai,
    getMainWindow: () => shell?.window,
    openExternal: (url) => electronShell.openExternal(url),
    devUrl: app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'],
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererIndexPath: join(__dirname, '../renderer/index.html'),
    isPackaged: app.isPackaged,
  })
  phone = await registerPhoneSync({ handle, store, dataRoot: root, device, ai, userDataDir: app.getPath('userData') })
  // Garmin watch (P9): 127.0.0.1:47840 only, exposed by the user through `tailscale serve`.
  watch = await registerWatch({ handle, store, secrets: wiring.secrets })
  if (!app.isPackaged && process.env['AOS_SCREENSHOT']) void devScreenshots(process.env['AOS_SCREENSHOT'])
}

/**
 * Development only: `AOS_SCREENSHOT=<folder>` with `AOS_ROUTES=home,orazio,…` captures each route to a PNG and
 * quits. Used for visual verification of screens; never active in the packaged app.
 */
async function devScreenshots(folder: string): Promise<void> {
  const win = shell?.window
  if (!win) return
  const { mkdir, writeFile } = await import('node:fs/promises')
  await mkdir(folder, { recursive: true })
  const routes = (process.env['AOS_ROUTES'] ?? 'home').split(',').filter(Boolean)
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  await wait(3000)
  for (const route of routes) {
    await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#' + route)}`)
    await wait(1500)
    const image = await win.webContents.capturePage()
    await writeFile(join(folder, `${route.replace(/[^a-z0-9-]/gi, '_')}.png`), image.toPNG())
  }
  app.quit()
}

void app.whenReady().then(start)

let flushed = false
app.on('before-quit', (event) => {
  wiring?.stop()
  briefUpdater?.dispose()
  titoInsights?.stop()
  void phone?.stop()
  void watch?.stop()
  if (flushed || !history) return
  event.preventDefault()
  flushed = true
  void Promise.allSettled([tito?.stop(), history.close()]).finally(() => {
    command?.dispose()
    shell?.dispose()
    app.quit()
  })
})
