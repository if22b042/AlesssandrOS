import { isAbsolute, normalize, resolve, sep } from 'node:path'
import type { EntityType } from '../../shared/types'

/** Folder per entity type, relative to the data root (SPEC 14.2). The only place folders are defined. */
export const TYPE_FOLDERS: Record<EntityType, string> = {
  block: 'calendar/blocks',
  milestone: 'calendar/milestones',
  'recurring-task': 'calendar/recurring',
  constraint: 'calendar/constraints',
  goal: 'goals',
  thought: 'alessandro/thoughts',
  review: 'alessandro/reviews',
  feedback: 'alessandro/feedback',
  command: 'alessandro/commands',
  suggestion: 'alessandro/suggestions',
  workout: 'carmine/workouts',
  'mail-day': 'emilio/mail',
  settings: 'settings',
  plan: 'plans',
  'quiz-card': 'umberto/quiz',
  'video-pick': 'learning/videos',
}

export const ENTITY_TYPES = Object.keys(TYPE_FOLDERS) as EntityType[]

/** Frontmatter field holding the type's main date (list filter and sort order). */
export const MAIN_DATE_FIELD: Record<EntityType, string> = {
  block: 'start',
  milestone: 'date',
  thought: 'date',
  review: 'rangeStart',
  'recurring-task': 'created',
  constraint: 'created',
  goal: 'created',
  feedback: 'created',
  command: 'created',
  suggestion: 'created',
  workout: 'start',
  'mail-day': 'date',
  settings: 'created',
  plan: 'created',
  'quiz-card': 'due',
  'video-pick': 'week',
}

export const TRASH_DIR = '_trash'

export function isEntityType(value: unknown): value is EntityType {
  return typeof value === 'string' && Object.hasOwn(TYPE_FOLDERS, value)
}

/** Type owning a relative path (`calendar/blocks/x.md`), or undefined if it is not directly inside a type folder. */
export function typeForPath(rel: string): EntityType | undefined {
  const i = rel.lastIndexOf('/')
  if (i < 0) return undefined
  const dir = rel.slice(0, i)
  return ENTITY_TYPES.find((t) => TYPE_FOLDERS[t] === dir)
}

/**
 * Validates a caller-supplied path: relative, inside the root and the type's folder, `.md`, no `..`, not hidden.
 * Returns the normalised relative path (forward slashes) and its absolute path.
 */
export function checkEntityPath(root: string, type: EntityType, input: string): { rel: string; abs: string } {
  const fail = (why: string): never => {
    throw new Error(`Invalid path "${input}": ${why}`)
  }
  if (typeof input !== 'string' || input === '') return fail('empty')
  if (isAbsolute(input) || /^[a-zA-Z]:/.test(input) || input.startsWith('/') || input.startsWith('\\')) return fail('must be relative')
  const unified = input.replace(/\\/g, '/')
  if (unified.split('/').includes('..')) return fail('contains ..')
  const rel = normalize(unified).replace(/\\/g, '/')
  if (rel.split('/').includes('..')) return fail('contains ..')
  if (!rel.endsWith('.md')) return fail('must end in .md')
  const folder = TYPE_FOLDERS[type]
  const slash = rel.lastIndexOf('/')
  if (rel.slice(0, slash) !== folder) return fail(`must be directly inside ${folder}/`)
  if (rel.slice(slash + 1).startsWith('.')) return fail('hidden file name')
  const abs = resolve(root, rel)
  if (!abs.startsWith(resolve(root) + sep)) return fail('outside the data folder')
  return { rel, abs }
}

/** ASCII kebab-case, max 40 chars; falls back to `fallback` when nothing is left. */
export function slugify(text: string, fallback: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return slug || fallback
}
