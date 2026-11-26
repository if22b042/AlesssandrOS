/** Owner: U4. Global search: matches across entities by title or text. Pure. */
import type { AnyEntity, EntityFile } from '../../shared/types'

export interface SearchHit {
  id: string
  type: string
  title: string
  detail: string
  /** Persona screen that owns this kind of entity. */
  route: string
}

/** Entity types that are searched (private mail and review bodies stay out). */
export const SEARCH_TYPES = ['block', 'milestone', 'goal', 'recurring-task', 'thought', 'workout'] as const

const ROUTES: Record<string, string> = {
  block: 'orazio', milestone: 'orazio', goal: 'orazio', 'recurring-task': 'orazio', thought: 'alessandro', workout: 'carmine',
}
const LABELS: Record<string, string> = {
  block: 'Block', milestone: 'Milestone', goal: 'Goal', 'recurring-task': 'Recurring task', thought: 'Thought', workout: 'Workout',
}

function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

function fields(file: EntityFile<AnyEntity>): { title: string; text: string; detail: string } {
  const e = file.frontmatter as unknown as Record<string, unknown>
  const str = (k: string): string => (typeof e[k] === 'string' ? (e[k] as string) : '')
  if (file.frontmatter.type === 'thought') {
    const thoughts = Array.isArray(e['thoughts']) ? (e['thoughts'] as unknown[]).filter((t): t is string => typeof t === 'string') : []
    return { title: thoughts[0] ?? 'Thought', text: thoughts.join(' '), detail: str('date') }
  }
  const title = str('title')
  return { title, text: `${title} ${str('goal')} ${str('location')} ${file.body}`, detail: str('start') || str('date') || str('targetDate') }
}

/** Every word of the query must appear (accents and case ignored); title hits rank first. */
export function searchEntities(files: readonly EntityFile<AnyEntity>[], query: string, limit = 50): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const hits: { hit: SearchHit; rank: number }[] = []
  for (const file of files) {
    const f = fields(file)
    const title = fold(f.title)
    const all = fold(`${f.title} ${f.text}`)
    if (!words.every((w) => all.includes(w))) continue
    const type = file.frontmatter.type
    hits.push({
      rank: words.every((w) => title.includes(w)) ? 0 : 1,
      hit: { id: file.frontmatter.id, type: LABELS[type] ?? type, title: f.title || '(untitled)', detail: f.detail, route: ROUTES[type] ?? 'home' },
    })
  }
  return hits.sort((a, b) => a.rank - b.rank || b.hit.detail.localeCompare(a.hit.detail)).slice(0, limit).map((h) => h.hit)
}

/** `search?q=run%20km` -> `run km` from a location hash. */
export function queryFromHash(hash: string): string {
  const q = /[?&]q=([^&]*)/.exec(hash)?.[1]
  if (q === undefined) return ''
  try {
    return decodeURIComponent(q)
  } catch {
    return q
  }
}
