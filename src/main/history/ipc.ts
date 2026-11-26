import { CHANNELS } from '../../shared/ipc/channels'
import { handle } from '../ipc'
import type { HistoryService } from './HistoryService'
import { assertCommitId, normalizeRel } from './paths'

/** Registers the `history:*` handlers. Paths must be relative to the data folder without `..`; commit ids must be hex. */
export function registerHistory(service: HistoryService): void {
  handle(CHANNELS.history.commitPending, ({ reason }) => service.commitPending(String(reason)))
  handle(CHANNELS.history.fileHistory, ({ path }) => service.fileHistory(normalizeRel(path)))
  handle(CHANNELS.history.diff, ({ path, a, b }) => service.diff(normalizeRel(path), assertCommitId(a), assertCommitId(b)))
  handle(CHANNELS.history.restoreFile, ({ path, version }) => service.restoreFile(normalizeRel(path), assertCommitId(version)))
  handle(CHANNELS.history.restoreAt, ({ scopePath, isoTime }) => service.restoreAt(normalizeRel(scopePath, { allowRoot: true }), String(isoTime)))
  handle(CHANNELS.history.deletedFiles, ({ scopePath }) => service.deletedFiles(normalizeRel(scopePath, { allowRoot: true })))
  handle(CHANNELS.history.backupNow, () => service.backupNow())
  handle(CHANNELS.history.listBackups, () => service.listBackups())
  handle(CHANNELS.history.restoreBackup, ({ id }) => service.restoreBackup(String(id)))
  handle(CHANNELS.history.integrityCheck, () => service.integrityCheck())
}
