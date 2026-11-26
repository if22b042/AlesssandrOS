import type { EntityByType, EntityFile, EntityType } from '../../shared/types'

/** Owner: B1. Implementation lives in this folder; the interface is the contract. */

export interface ListFilter {
  /** Entity ids to include. */
  ids?: string[]
  /** Inclusive ISO range applied to the entity's main date (block start, thought date, ...). */
  from?: string
  to?: string
  /** Exact-match on top-level frontmatter fields, e.g. { goal: 'half-marathon-2027' }. */
  where?: Record<string, string | number | boolean>
}

export interface DataChange {
  kind: 'added' | 'changed' | 'removed'
  type: EntityType
  id: string
  /** Path relative to the data folder. */
  path: string
}

/** Entity to write; `path` is derived from type + id when omitted (folder layout, SPEC 14.2). */
export type NewEntityFile<T extends EntityType> = Omit<EntityFile<EntityByType[T]>, 'path'> & { path?: string }

export interface DataStore {
  read<T extends EntityType>(type: T, id: string): Promise<EntityFile<EntityByType[T]> | null>
  /** Atomic (temp file + rename); returns the file as stored. */
  write<T extends EntityType>(file: NewEntityFile<T>): Promise<EntityFile<EntityByType[T]>>
  list<T extends EntityType>(type: T, filter?: ListFilter): Promise<EntityFile<EntityByType[T]>[]>
  /** Moves the file to `_trash/` (BR-11); resolves to the trash path. Never hard-deletes. */
  delete(type: EntityType, id: string): Promise<string>
  /** Returns an unsubscribe function. Fires for external edits too (DR-05). */
  watch(listener: (change: DataChange) => void): () => void
  /** Rebuilds the per-device index from the files (DR-04). */
  rebuildIndex(): Promise<void>
}
