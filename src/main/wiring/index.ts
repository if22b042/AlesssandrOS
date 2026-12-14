import { join } from 'node:path'
import { createSecretStore, type SecretStore } from '../secrets'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import type { HistoryService } from '../history/HistoryService'
import { listRegisteredProjects } from '../filippo'
import type { TitoRecorder } from '../../tito/TitoRecorder'
import { registerCalendar } from './calendar'
import { registerChats } from './chats'
import { registerClaudio } from './claudio'
import { registerConflicts } from './conflicts'
import { registerExternal } from './external'
import { registerGames } from './games'
import { registerHistoryStatus } from './history'
import { registerMail } from './mail'
import { registerCis } from './cis'
import { registerMoodle } from './moodle'
import { registerProjects } from './projects'
import { registerSecrets, safeStorageCrypto, type SafeStorageLike } from './secrets'
import { loadSettings } from './settings'
import { registerSogo } from './sogo'
import { registerTito } from './tito'
import { registerWeather } from './weather'
import type { Handle } from './util'

export { migrateSettings } from './settings'
export { safeStorageCrypto } from './secrets'

export interface WiringDeps {
  handle: Handle
  store: DataStore
  /** Data folder. */
  dataRoot: string
  /** Electron `app.getPath('userData')`: secrets, mail state, weather cache. */
  userDataDir: string
  /** `~/.claude/projects`. */
  claudeProjectsRoot: string
  /** `~/.claude` (defaults to the real one; tests pass a temp folder). */
  claudeHome?: string
  device: string
  ai: Pick<AiLayer, 'run'>
  tito?: Pick<TitoRecorder, 'state' | 'pause' | 'resume'>
  history?: HistoryService
  safeStorage: SafeStorageLike
  openExternal: (url: string) => Promise<void>
  now?: () => Date
  /** Called after each finished Moodle sync (Umberto scans for new lectures to digest). */
  afterSync?: () => void | Promise<void>
}

export interface WiringHandle {
  secrets: SecretStore
  /** Stops every scheduler (call on quit). */
  stop(): void
}

/** Registers every back end's IPC channels and starts the schedulers (each also runs once at start). */
export function registerWiring(deps: WiringDeps): WiringHandle {
  const { handle, store, dataRoot, userDataDir, device } = deps
  const settings = (): ReturnType<typeof loadSettings> => loadSettings(store)
  const now = deps.now

  const secrets = createSecretStore({ filePath: join(userDataDir, 'secrets.json'), crypto: safeStorageCrypto(deps.safeStorage) })
  const moodle = registerMoodle({ handle, store, secrets, dataRoot, settings, ai: deps.ai, ...(now ? { now } : {}), ...(deps.afterSync ? { afterSync: deps.afterSync } : {}) })
  registerCis({ handle, secrets, dataRoot, ...(now ? { now } : {}) })
  registerSecrets({ handle, secrets, transient: { 'moodle.password': (pw) => moodle.signInWithConfiguredUser(pw) } })
  registerCalendar({ handle, store, ...(now ? { now } : {}) })
  const sogo = registerSogo({ handle, store, secrets, settings, ...(now ? { now } : {}) })
  const mail = registerMail({ handle, store, secrets, ai: deps.ai, settings, userDataDir, device, ...(now ? { now } : {}) })
  registerExternal({ handle, openExternal: deps.openExternal, projectUrls: async () => (await listRegisteredProjects(dataRoot)).flatMap((p) => (p.url ? [p.url] : [])) })
  registerGames({ handle, dataRoot, openExternal: deps.openExternal })
  const chats = registerChats({ handle, dataRoot, claudeProjectsRoot: deps.claudeProjectsRoot, ...(now ? { now } : {}) })
  registerProjects({ handle, dataRoot, userDataDir, sessions: chats.sessions })
  registerConflicts({ handle, dataRoot, ...(now ? { now } : {}) })
  registerHistoryStatus({ handle, ...(deps.history ? { history: deps.history } : {}), ...(now ? { now } : {}) })
  const weather = registerWeather({ handle, store, userDataDir, settings, device, ...(now ? { now } : {}) })
  if (deps.tito) registerTito({ handle, dataRoot, tito: deps.tito })
  registerClaudio({ handle, dataRoot, userDataDir, claudeProjectsRoot: deps.claudeProjectsRoot, ai: deps.ai, ...(deps.claudeHome ? { claudeHome: deps.claudeHome } : {}), ...(now ? { now } : {}) })

  const jobs = [moodle.job, sogo.job, mail.job, weather.job]
  for (const job of jobs) job.start()
  return { secrets, stop: () => jobs.forEach((j) => j.stop()) }
}
