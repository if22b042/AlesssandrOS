import { join } from 'node:path'
import { z } from 'zod'
import { normaliseProcess } from '../../shared/rituals'
import type { CategoryMappings } from '../../shared/tito'
import { readFileOrNull, writeFileAtomic } from '../wiring/util'

export const MAPPINGS_FILE = 'tito/categories.json'

const fileSchema = z.object({
  processes: z.record(z.string(), z.string()).default({}),
  sites: z.record(z.string(), z.string()).default({}),
})

export async function loadMappings(dataRoot: string): Promise<CategoryMappings> {
  const raw = await readFileOrNull(join(dataRoot, MAPPINGS_FILE))
  if (!raw) return { processes: {}, sites: {} }
  try {
    return fileSchema.parse(JSON.parse(raw))
  } catch {
    return { processes: {}, sites: {} }
  }
}

export const categoryNameSchema = z.string().trim().min(1).max(40)

/** Sets or (category null) removes one user mapping and returns the new set. */
export async function setMapping(dataRoot: string, kind: 'process' | 'site', name: string, category: string | null): Promise<CategoryMappings> {
  const key = kind === 'process' ? normaliseProcess(name) : name.trim().toLowerCase()
  if (key === '' || key.length > 120) throw new Error('tito:recategorise: invalid name')
  const current = await loadMappings(dataRoot)
  const bucket = { ...(kind === 'process' ? current.processes : current.sites) }
  if (category === null) delete bucket[key]
  else {
    const parsed = categoryNameSchema.parse(category)
    bucket[key] = parsed
  }
  const next: CategoryMappings = kind === 'process' ? { ...current, processes: bucket } : { ...current, sites: bucket }
  await writeFileAtomic(join(dataRoot, MAPPINGS_FILE), JSON.stringify(next, null, 2) + '\n')
  return next
}
