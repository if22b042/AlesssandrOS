/**
 * Block writes for suggestions and catch-up. A virtual occurrence (`<series>@<date>`) is materialised as its own
 * block with `seriesId`; if it moves to another day the date joins the series' exceptions (docs/ARCHITECTURE.md).
 */
import { ulid } from 'ulid'
import { concreteBlocks } from '../../shared/rituals'
import { isDoneStatus } from '../../shared/tasks'
import type { Block } from '../../shared/types'
import { viennaDate } from './clock'
import { stamp, type RitualsEnv } from './env'

export interface BlockPatch {
  start?: string
  end?: string
  status?: Block['status']
}

export function parseOccurrenceId(id: string): { seriesId: string; date: string } | null {
  const at = id.indexOf('@')
  return at > 0 ? { seriesId: id.slice(0, at), date: id.slice(at + 1) } : null
}

async function writeBlock(env: RitualsEnv, block: Block): Promise<Block> {
  const existing = await env.store.read('block', block.id)
  const written = await env.store.write<'block'>({ frontmatter: { ...block, updated: stamp(env) }, body: existing?.body ?? '', ...(existing ? { path: existing.path } : {}) })
  return written.frontmatter
}

/** FR-ORA-19: a done block that was scheduled from a recurring task resets that task's countdown to the block's end. */
async function resetLinkedTask(env: RitualsEnv, block: Block): Promise<void> {
  if (block.taskId === undefined || !isDoneStatus(block.status)) return
  const file = await env.store.read('recurring-task', block.taskId)
  if (!file || Date.parse(block.end) <= Date.parse(file.frontmatter.lastReset)) return
  await env.store.write({ frontmatter: { ...file.frontmatter, lastReset: block.end, updated: stamp(env) }, body: file.body, path: file.path })
}

async function writePatched(env: RitualsEnv, block: Block, patch: BlockPatch): Promise<Block> {
  const written = await writeBlock(env, block)
  if (patch.status !== undefined) await resetLinkedTask(env, written)
  return written
}

/** Applies `patch` to a block id, materialising a virtual occurrence first. Returns the written block, or null if unknown. */
export async function patchBlock(env: RitualsEnv, id: string, patch: BlockPatch): Promise<Block | null> {
  const own = await env.store.read('block', id)
  if (own) return writePatched(env, { ...own.frontmatter, ...patch }, patch)

  const occurrence = parseOccurrenceId(id)
  if (!occurrence) return null
  const series = (await env.store.read('block', occurrence.seriesId))?.frontmatter
  if (!series?.recurrence) return null
  const virtual = concreteBlocks([series], occurrence.date, occurrence.date).find((b) => b.id === id)
  if (!virtual) return null

  const instance: Block = { ...virtual, id: ulid(), seriesId: series.id, ...patch }
  delete instance.recurrence
  const written = await writePatched(env, instance, patch)
  const movedDay = patch.start !== undefined && viennaDate(Date.parse(patch.start)) !== occurrence.date
  if (movedDay && !series.recurrence.exceptions.includes(occurrence.date)) {
    const exceptions = [...series.recurrence.exceptions, occurrence.date].sort()
    await writeBlock(env, { ...series, recurrence: { ...series.recurrence, exceptions } })
  }
  return written
}
