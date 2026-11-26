/** Orazio's data access: writes through `window.aos`, ids and stamps, and the undoable block edit. */
import { ulid } from 'ulid'
import type { AnyEntity, Block, EntityFile, EntityType } from '../../shared/types'
import { nowIso } from './dates'
import type { EditPlan } from './recurrence'
import type { Change, Edit } from './undo'

export type Stored = EntityFile<AnyEntity>

export function newId(): string {
  return ulid()
}

/** Fields every new entity carries; the data store overwrites `updated` and `device` when it writes. */
export function baseFields(): { id: string; created: string; updated: string; device: string } {
  const stamp = nowIso()
  return { id: newId(), created: stamp, updated: stamp, device: 'renderer' }
}

export async function writeEntity(frontmatter: AnyEntity, body = '', path?: string): Promise<Stored> {
  return window.aos.invoke('data:write', path === undefined ? { frontmatter, body } : { frontmatter, body, path })
}

export async function deleteEntity(type: EntityType, id: string): Promise<void> {
  await window.aos.invoke('data:delete', { type, id })
}

/** Writes or removes one entity so it matches `value` (null = removed). */
async function restore(type: EntityType, id: string, value: Stored | null): Promise<Stored | null> {
  if (value === null) {
    await deleteEntity(type, id)
    return null
  }
  return writeEntity(value.frontmatter, value.body, value.path)
}

/** Applies an edit plan to the store and returns the undoable record of what changed. */
export async function applyPlan(
  label: string,
  plan: EditPlan,
  existing: ReadonlyMap<string, Stored>,
  /** Notes (the Markdown body) for the first block of the plan; other blocks keep theirs. */
  notes?: string,
): Promise<Edit<Stored>> {
  const changes: Change<Stored>[] = []
  for (const [index, block] of plan.put.entries()) {
    const before = existing.get(block.id) ?? null
    const body = index === 0 && notes !== undefined ? notes : (before?.body ?? '')
    const after = await writeEntity(block satisfies Block, body, before?.path)
    changes.push({ type: 'block', id: block.id, before, after })
  }
  for (const id of plan.remove) {
    const before = existing.get(id) ?? null
    if (before === null) continue
    await deleteEntity('block', id)
    changes.push({ type: 'block', id, before, after: null })
  }
  return { label, changes }
}

/** Restores every change of an edit to its `before` (undo) or `after` (redo) state. */
export async function replay(edit: Edit<Stored>, direction: 'undo' | 'redo'): Promise<void> {
  const ordered = direction === 'undo' ? [...edit.changes].reverse() : edit.changes
  for (const change of ordered) {
    await restore(change.type as EntityType, change.id, direction === 'undo' ? change.before : change.after)
  }
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
