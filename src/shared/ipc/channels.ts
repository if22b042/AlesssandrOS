/**
 * IPC contract (owner: B0). Renderer -> main only, request/response via `window.aos.invoke`.
 * Channel names are `<module>:<action>`; add a constant, a contract entry, and a handler in the owning module.
 * Type-only imports of service interfaces from src/main are allowed here (no runtime dependency).
 */
import type { AiRequest, AiResult, AiStatus } from '../../main/ai/AiLayer'
import type { ListFilter, NewEntityFile } from '../../main/data/DataStore'
import type { BackupInfo, FileDiff, HistoryEntry, IntegrityReport } from '../../main/history/HistoryService'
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

  'ai:run': { request: AiRequest; response: AiResult }
  'ai:status': { request: undefined; response: AiStatus }

  'shell:hide': { request: undefined; response: void }
  'shell:get-settings': { request: undefined; response: Settings }
  'shell:set-settings': { request: Partial<Omit<Settings, 'id' | 'type' | 'created' | 'updated' | 'device'>>; response: Settings }
}

export type IpcChannel = keyof IpcContract
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['request']
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response']

/** Whitelist used by the preload bridge; derived from CHANNELS so the two cannot drift. */
export const ALL_CHANNELS: readonly string[] = Object.values(CHANNELS).flatMap((group) => Object.values(group))

/** The only object the preload exposes on `window.aos`. */
export interface AosApi {
  invoke<C extends IpcChannel>(channel: C, payload?: IpcRequest<C>): Promise<IpcResponse<C>>
}
