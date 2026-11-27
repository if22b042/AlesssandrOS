import type { RestorePreview } from '../../shared/history/types'

/** Owner: B2. Every restore is itself a commit and returns the new commit id (FR-SYN-14). */

export interface HistoryEntry {
  commit: string
  /** ISO 8601 with offset. */
  time: string
  reason: string
  /** Device that made the version, when recorded. */
  device?: string
}

export interface FileDiff {
  path: string
  a: string
  b: string
  /** Unified diff text. */
  patch: string
}

export interface BackupInfo {
  id: string
  /** ISO 8601 with offset. */
  time: string
  sizeBytes: number
}

export interface IntegrityReport {
  ok: boolean
  problems: string[]
}

export interface DeletedFile {
  /** Path relative to the data folder. */
  path: string
  /** Commit that removed the file. */
  deletedIn: string
  /** ISO 8601 with offset. */
  time: string
}

export interface HistoryService {
  /** What `restoreAt` would change, without writing anything. Rejects when no version exists at or before `isoTime`. */
  restorePreview(scopePath: string, isoTime: string): Promise<RestorePreview>
  /** Commits all pending changes in the data folder; resolves to the commit id, or null if nothing changed. */
  commitPending(reason: string): Promise<string | null>
  fileHistory(path: string): Promise<HistoryEntry[]>
  /** `a` and `b` are commit ids. */
  diff(path: string, a: string, b: string): Promise<FileDiff>
  /** Restores one file to `version` (commit id). Resolves to the new commit id. */
  restoreFile(path: string, version: string): Promise<string>
  /** Files under `scopePath` (folder or `.`) that were removed (also outside the app) and no longer exist; newest deletion first (FR-SYN-15). */
  deletedFiles(scopePath: string): Promise<DeletedFile[]>
  /** Restores everything under `scopePath` to its state at `isoTime`. Resolves to the new commit id. */
  restoreAt(scopePath: string, isoTime: string): Promise<string>
  backupNow(): Promise<BackupInfo>
  listBackups(): Promise<BackupInfo[]>
  /** Resolves to the new commit id. */
  restoreBackup(id: string): Promise<string>
  integrityCheck(): Promise<IntegrityReport>
  /** The newest commit of the data folder, or null when there is none. */
  lastCommit(): Promise<HistoryEntry | null>
}
