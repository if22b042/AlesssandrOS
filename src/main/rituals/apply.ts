/** Accept / dismiss (FR-AL-07, BR-01): only here does a suggestion change anything, and only on the user's click. */
import { blockKindSchema, blockSchema, suggestionSchema, thoughtDaySchema, type Block, type Suggestion } from '../../shared/types'
import { overlapsConstraint } from '../../shared/time'
import { patchBlock } from './blocks'
import { viennaDate } from './clock'
import { baseFields, stamp, type RitualsEnv } from './env'
import type { ApplyResult } from './types'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)

async function setState(env: RitualsEnv, s: Suggestion, state: Suggestion['state']): Promise<void> {
  const file = await env.store.read('suggestion', s.id)
  await env.store.write({
    frontmatter: suggestionSchema.parse({ ...s, state, updated: stamp(env) }),
    body: file?.body ?? '',
    ...(file ? { path: file.path } : {}),
  })
}

/** A new-block payload from the rituals shape or from a mail reservation (`payload.block`). */
export function newBlockOf(payload: Record<string, unknown>): { title: string; start: string; end: string; kind: Block['kind']; location?: string; goal?: string } | null {
  const raw = (payload['block'] && typeof payload['block'] === 'object' ? payload['block'] : payload) as Record<string, unknown>
  const title = str(raw['title'])
  const start = str(raw['start'])
  if (title === undefined || start === undefined || Number.isNaN(Date.parse(start))) return null
  const end = str(raw['end']) ?? new Date(Date.parse(start) + 3_600_000).toISOString()
  if (Date.parse(end) <= Date.parse(start)) return null
  const kind = blockKindSchema.safeParse(raw['blockKind'] ?? raw['kind'])
  const location = str(raw['location'])
  const goal = str(raw['goal'])
  return { title, start, end, kind: kind.success ? kind.data : 'other', ...(location ? { location } : {}), ...(goal ? { goal } : {}) }
}

async function appendThoughtNote(env: RitualsEnv, date: string, line: string): Promise<void> {
  const file = (await env.store.list('thought')).find((f) => f.frontmatter.date === date)
  const at = stamp(env)
  const frontmatter = file
    ? thoughtDaySchema.parse({ ...file.frontmatter, updated: at })
    : thoughtDaySchema.parse({ ...baseFields(env), type: 'thought', date, thoughts: [] })
  const body = file?.body ? `${file.body.trimEnd()}\n${line}\n` : `${line}\n`
  await env.store.write({ frontmatter, body, ...(file ? { path: file.path } : {}) })
}

async function insideConstraint(env: RitualsEnv, start: string, end: string): Promise<boolean> {
  const constraints = (await env.store.list('constraint')).map((f) => f.frontmatter)
  return overlapsConstraint(start, end, constraints)
}

async function perform(env: RitualsEnv, s: Suggestion): Promise<ApplyResult> {
  const p = s.payload
  switch (s.kind) {
    case 'new-block': {
      const nb = newBlockOf(p)
      if (!nb) return { ok: false, message: 'This suggestion has no usable time. Add the block in Orazio.' }
      if (await insideConstraint(env, nb.start, nb.end)) return { ok: false, message: 'That time falls inside one of your fixed windows (sleep, meals). Add the block in Orazio instead.' }
      const block = blockSchema.parse({
        ...baseFields(env),
        type: 'block',
        title: nb.title,
        start: nb.start,
        end: nb.end,
        kind: nb.kind,
        outdoor: false,
        source: 'plan',
        status: 'planned',
        ...(nb.goal ? { goal: nb.goal } : {}),
        ...(nb.location ? { location: nb.location } : {}),
      })
      await env.store.write({ frontmatter: block, body: '' })
      return { ok: true, message: `Added ${nb.title}.` }
    }
    case 'calendar-change': {
      const blockId = str(p['blockId'])
      const start = str(p['start'])
      const end = str(p['end'])
      if (blockId === undefined || start === undefined || end === undefined || Date.parse(end) <= Date.parse(start)) {
        return { ok: false, message: 'This suggestion needs a new time. Move the block in Orazio.' }
      }
      if (await insideConstraint(env, start, end)) return { ok: false, message: 'That time falls inside one of your fixed windows (sleep, meals). Move the block in Orazio instead.' }
      const written = await patchBlock(env, blockId, { start, end })
      return written ? { ok: true, message: `Moved ${written.title}.` } : { ok: false, message: 'That block no longer exists.' }
    }
    case 'todo': {
      const project = str(p['project'])
      const text = str(p['text'])
      if (project === undefined || text === undefined) return { ok: false, message: 'This to-do is incomplete.' }
      const match = (await env.listProjects()).find((x) => x.id === project || x.name.toLowerCase() === project.toLowerCase())
      if (match) {
        await env.addTodo(match, text)
        return { ok: true, message: `Added to the to-dos of ${match.name}.` }
      }
      await appendThoughtNote(env, viennaDate(env.now().getTime()), `- To-do for ${project}: ${text}`)
      return { ok: true, message: `Saved as a note: ${project} is not in Fabio.` }
    }
    case 'recurring-reset': {
      const taskId = str(p['taskId'])
      const file = taskId ? await env.store.read('recurring-task', taskId) : null
      if (!file) return { ok: false, message: 'That recurring task no longer exists.' }
      const at = stamp(env)
      await env.store.write({ frontmatter: { ...file.frontmatter, lastReset: at, updated: at }, body: file.body, path: file.path })
      return { ok: true, message: `Reset ${file.frontmatter.title}.` }
    }
  }
}

export async function applySuggestion(env: RitualsEnv, id: string): Promise<ApplyResult> {
  const file = await env.store.read('suggestion', id)
  if (!file) return { ok: false, message: 'That suggestion is gone.' }
  if (file.frontmatter.state !== 'pending') return { ok: false, message: 'That suggestion was already handled.' }
  const result = await perform(env, file.frontmatter)
  if (result.ok) await setState(env, file.frontmatter, 'accepted')
  return result
}

/** Kept (not deleted) so future suggestions learn from it (FR-AL-07). */
export async function dismissSuggestion(env: RitualsEnv, id: string): Promise<void> {
  const file = await env.store.read('suggestion', id)
  if (file && file.frontmatter.state === 'pending') await setState(env, file.frontmatter, 'dismissed')
}
