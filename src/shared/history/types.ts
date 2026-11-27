/** Pure types for the history screens (U10). No runtime imports: the renderer imports them type-only. */

/** What "restore everything as of a time" would do; computed without writing anything. */
export interface RestorePreview {
  /** The version (commit id) that matches the requested time. */
  commit: string
  /** ISO time of that version. */
  versionTime: string
  /** Files that are missing now and would come back. */
  comeBack: string[]
  /** Files that did not exist at that time and would move to `_trash/`. */
  toTrash: string[]
  /** Files that exist both times with different content. */
  change: string[]
}

export interface SyncConflict {
  /** The `*.sync-conflict-*` file, relative to the data folder. */
  conflictPath: string
  /** The file it conflicts with, relative to the data folder. */
  originalPath: string
  originalExists: boolean
  /** Text of each side, or null when the file is not readable text (binary or too large). */
  conflictText: string | null
  originalText: string | null
  /** ISO times of last modification. */
  conflictModified: string
  originalModified: string | null
}

export type ConflictKeep = 'original' | 'conflict'
