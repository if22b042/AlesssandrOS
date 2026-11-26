/**
 * Block writes for suggestions and catch-up. A virtual occurrence (`<series>@<date>`) is materialised as its own
 * block with `seriesId`; if it moves to another day the date joins the series' exceptions (docs/ARCHITECTURE.md).
 */
import { ulid } from 'ulid'
import { concreteBlocks } from '../../shared/rituals'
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

/** Applies `patch` to a block id, materialising a virtual occurrence first. Returns the written block, or null if unknown. */
export async function patchBlock(env: RitualsEnv, id: string, patch: BlockPatch): Promise<Block | null> {
  const own = await env.store.read('block', id)
  if (own) return writeBlock(env, { ...own.frontmatter, ...patch })

  const occurrence = parseOccurrenceId(id)
  if (!occurrence) return null
  const series = (await env.store.read('block', occurrence.seriesId))?.frontmatter
  if (!series?.recurrence) return null
  const virtual = concreteBlocks([series], occurrence.date, occurrence.date).find((b) => b.id === id)
  if (!virtual) return null

  const instance: Block = { ...virtual, id: ulid(), seriesId: series.id, ...patch }
  delete instance.recurrence
  const written = await writeBlock(env, instance)
  const movedDay = patch.start !== undefined && viennaDate(Date.parse(patch.start)) !== occurrence.date
  if (movedDay && !series.recurrence.exceptions.includes(occurrence.date)) {
    const exceptions = [...series.recurrence.exceptions, occurrence.date].sort()
    await writeBlock(env, { ...series, recurrence: { ...series.recurrence, exceptions } })
  }
  return written
}
