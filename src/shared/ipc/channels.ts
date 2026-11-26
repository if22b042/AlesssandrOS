/**
 * IPC contract (owner: B0). Request/response via `window.aos.invoke`; one-way main -> renderer events via `window.aos.on`.
 * Channel names are `<module>:<action>`; add a constant, a contract entry, and a handler in the owning module.
 * Type-only imports of service interfaces from src/main are allowed here (no runtime dependency).
 */
import type { AiRequest, AiResult, AiStatus } from '../../main/ai/AiLayer'
import type { ChatOrgData, ChatSession } from '../../main/chats/types'
import type { DataChange, ListFilter, NewEntityFile } from '../../main/data/DataStore'
import type { ManualGame } from '../../main/games/types'
import type { BackupInfo, FileDiff, HistoryEntry, IntegrityReport } from '../../main/history/HistoryService'
import type {
  ActionResult,
  Project,
  ChatsListResponse,
  ChatsOrgRequest,
  CisCounts,
  GamesLaunchRequest,
  GamesListResponse,
  HasSecretName,
  Importance,
  HistoryStatus,
  MailStatus,
  MoodleStatus,
  ProjectsAddRequest,
  ProjectsUpdateRequest,
  ProjectView,
  SecretName,
  SogoStatus,
  WeatherData,
} from '../../main/wiring/types'
import type { TitoSample, TitoState } from '../../tito/TitoRecorder'
import type { AnyEntity, EntityFile, EntityType, Settings } from '../types'

export const CHANNELS = {
  data: {
    read: 'data:read',
    write: 'data:write',
    list: 'data:list',
    delete: 'data:delete',
    rebuildIndex: 'data:rebuild-index',
  },
  history: {
    commitPending: 'history:commit-pending',
    fileHistory: 'history:file-history',
    diff: 'history:diff',
    restoreFile: 'history:restore-file',
    restoreAt: 'history:restore-at',
    deletedFiles: 'history:deleted-files',
    backupNow: 'history:backup-now',
    listBackups: 'history:list-backups',
    restoreBackup: 'history:restore-backup',
    integrityCheck: 'history:integrity-check',
    status: 'history:status',
  },
  ai: {
    run: 'ai:run',
    status: 'ai:status',
  },
  shell: {
    hide: 'shell:hide',
    getSettings: 'shell:get-settings',
    setSettings: 'shell:set-settings',
  },
  secrets: {
    set: 'secrets:set',
    has: 'secrets:has',
  },
  calendar: {
    importCis: 'calendar:import-cis',
  },
  moodle: {
    signIn: 'moodle:sign-in',
    status: 'moodle:status',
    syncNow: 'moodle:sync-now',
  },
  sogo: {
    syncNow: 'sogo:sync-now',
    status: 'sogo:status',
  },
  mail: {
    syncNow: 'mail:sync-now',
    status: 'mail:status',
    correct: 'mail:correct',
  },
  games: {
    list: 'games:list',
    launch: 'games:launch',
    addManual: 'games:add-manual',
    removeManual: 'games:remove-manual',
  },
  chats: {
    list: 'chats:list',
    org: 'chats:org',
    resume: 'chats:resume',
  },
  projects: {
    list: 'projects:list',
    add: 'projects:add',
    update: 'projects:update',
    remove: 'projects:remove',
    start: 'projects:start',
    stop: 'projects:stop',
    updateStatus: 'projects:update-status',
    addTodo: 'projects:add-todo',
    openFolder: 'projects:open-folder',
    openEditor: 'projects:open-editor',
    startClaude: 'projects:start-claude',
    chats: 'projects:chats',
  },
  tito: {
    state: 'tito:state',
    pause: 'tito:pause',
    resume: 'tito:resume',
    segments: 'tito:segments',
  },
  weather: {
    get: 'weather:get',
  },
} as const

export interface IpcContract {
  'data:read': { request: { type: EntityType; id: string }; response: EntityFile<AnyEntity> | null }
  'data:write': { request: NewEntityFile<EntityType>; response: EntityFile<AnyEntity> }
  'data:list': { request: { type: EntityType; filter?: ListFilter }; response: EntityFile<AnyEntity>[] }
  'data:delete': { request: { type: EntityType; id: string }; response: string }
  'data:rebuild-index': { request: undefined; response: void }

  'history:commit-pending': { request: { reason: string }; response: string | null }
  'history:file-history': { request: { path: string }; response: HistoryEntry[] }
  'history:diff': { request: { path: string; a: string; b: string }; response: FileDiff }
  'history:restore-file': { request: { path: string; version: string }; response: string }
  'history:restore-at': { request: { scopePath: string; isoTime: string }; response: string }
  'history:deleted-files': { request: { scopePath: string }; response: { path: string; deletedIn: string; time: string }[] }
  'history:backup-now': { request: undefined; response: BackupInfo }
  'history:list-backups': { request: undefined; response: BackupInfo[] }
  'history:restore-backup': { request: { id: string }; response: string }
  'history:integrity-check': { request: undefined; response: IntegrityReport }
  'history:status': { request: undefined; response: HistoryStatus }

  'ai:run': { request: AiRequest; response: AiResult }
  'ai:status': { request: undefined; response: AiStatus }

  'shell:hide': { request: undefined; response: void }
  'shell:get-settings': { request: undefined; response: Settings }
  'shell:set-settings': { request: Partial<Omit<Settings, 'id' | 'type' | 'created' | 'updated' | 'device'>>; response: Settings }

  /** Secrets are write-only from the renderer (no `secrets:get`). `moodle.password` is used once for sign-in, never stored. */
  'secrets:set': { request: { name: SecretName; value: string }; response: void }
  'secrets:has': { request: { name: HasSecretName }; response: boolean }

  'calendar:import-cis': { request: { text: string }; response: CisCounts }

  'moodle:sign-in': { request: { user: string; password: string }; response: MoodleStatus }
  'moodle:status': { request: undefined; response: MoodleStatus }
  'moodle:sync-now': { request: undefined; response: MoodleStatus }

  'sogo:sync-now': { request: undefined; response: SogoStatus }
  'sogo:status': { request: undefined; response: SogoStatus }

  'mail:sync-now': { request: undefined; response: MailStatus }
  'mail:status': { request: undefined; response: MailStatus }
  'mail:correct': { request: { date: string; messageId: string; importance: Importance }; response: void }

  'games:list': { request: undefined; response: GamesListResponse }
  'games:launch': { request: GamesLaunchRequest; response: void }
  'games:add-manual': { request: { name: string; exePath: string; cover?: string }; response: ManualGame }
  'games:remove-manual': { request: { id: string }; response: boolean }

  'chats:list': { request: { refresh?: boolean; query?: string } | undefined; response: ChatsListResponse }
  'chats:org': { request: ChatsOrgRequest; response: ChatOrgData }
  'chats:resume': { request: { id: string }; response: void }

  'projects:list': { request: undefined; response: ProjectView[] }
  'projects:add': { request: ProjectsAddRequest; response: Project }
  'projects:update': { request: ProjectsUpdateRequest; response: Project }
  'projects:remove': { request: { id: string }; response: boolean }
  'projects:start': { request: { id: string }; response: ActionResult }
  'projects:stop': { request: { id: string }; response: ActionResult }
  'projects:update-status': { request: { id: string }; response: ActionResult }
  'projects:add-todo': { request: { id: string; text: string }; response: void }
  'projects:open-folder': { request: { id: string }; response: ActionResult }
  'projects:open-editor': { request: { id: string }; response: ActionResult }
  'projects:start-claude': { request: { id: string }; response: ActionResult }
  'projects:chats': { request: { id: string }; response: ChatSession[] }

  'tito:state': { request: undefined; response: TitoState }
  'tito:pause': { request: undefined; response: TitoState }
  'tito:resume': { request: undefined; response: TitoState }
  'tito:segments': { request: { date: string }; response: TitoSample[] }

  'weather:get': { request: { refresh?: boolean } | undefined; response: WeatherData | null }
}

export type IpcChannel = keyof IpcContract
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['request']
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response']

/** Whitelist used by the preload bridge; derived from CHANNELS so the two cannot drift. */
export const ALL_CHANNELS: readonly string[] = Object.values(CHANNELS).flatMap((group) => Object.values(group))

/** One-way events, main -> renderer (`webContents.send`). */
export const EVENTS = {
  dataChanged: 'data:changed',
} as const

export interface EventContract {
  'data:changed': DataChange
}
export type AosEvent = keyof EventContract

/** Allow-list used by the preload bridge. */
export const ALL_EVENTS: readonly string[] = Object.values(EVENTS)

/** The only object the preload exposes on `window.aos`. */
export interface AosApi {
  invoke<C extends IpcChannel>(channel: C, payload?: IpcRequest<C>): Promise<IpcResponse<C>>
  /** Subscribes to a main-process event; returns the unsubscribe function. */
  on<E extends AosEvent>(event: E, callback: (payload: EventContract[E]) => void): () => void
}
