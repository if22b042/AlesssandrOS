import { ulid } from 'ulid'
import type { Block, EntityFile, Workout } from '../../shared/types'
import { blockAsDone } from './model'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export interface SaveOutcome {
  /** Set when the workout was stored but its block could not be marked done. */
  blockError: string | null
}

/**
 * Stores the workout, then (FR-CAR-08) marks its linked block done, keeping every other field.
 * `block` is the stored file of a real block, or the bare occurrence of a recurring series, which becomes its own
 * block; the workout then links to that new block.
 */
export async function saveWorkout(workout: Workout, block: EntityFile<Block> | Block | undefined): Promise<SaveOutcome> {
  const instanceId = block && !('frontmatter' in block) ? ulid() : null
  await window.aos.invoke('data:write', {
    frontmatter: instanceId === null ? workout : { ...workout, blockId: instanceId },
    body: '',
  })
  if (!block) return { blockError: null }
  try {
    const now = new Date().toISOString()
    if ('frontmatter' in block) {
      await window.aos.invoke('data:write', {
        frontmatter: blockAsDone(block.frontmatter, ulid(), now),
        body: block.body,
        path: block.path,
      })
    } else {
      await window.aos.invoke('data:write', { frontmatter: blockAsDone(block, instanceId ?? ulid(), now), body: '' })
    }
    return { blockError: null }
  } catch (e) {
    return { blockError: message(e) }
  }
}
