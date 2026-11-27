/** Suggestion engine (FR-AL-04, BR-01, BR-02, BR-09): one local-model call, parsed defensively, never applied here. */
import { createHash } from 'node:crypto'
import { concreteBlocks } from '../../shared/rituals'
import { frozenNow } from '../../shared/tasks'
import { overlapsConstraint } from '../../shared/time'
import { suggestionSchema, type Block } from '../../shared/types'
import { addDays } from './clock'
import { baseFields, type RitualsEnv } from './env'
import { runSuggestHooks } from './hooks'
import { currentMissed } from './missed'
import { parseSuggestions, suggestionHash, suggestParts, type SuggestContext } from './prompts'
import { loadFacts, storedReason } from './review'
import { loadState, updateState } from './state'
import type { SuggestResult } from './types'

export interface SuggestOptions {
  /** Missed blocks to plan again (catch-up: they are already archived, so they are passed in). */
  extraMissed?: Block[]
  /** One line the user wrote on the catch-up screen. */
  catchUpNote?: string
  /** Run even when nothing changed since the last run. */
  force?: boolean
}

const inFlight = new Map<string, Promise<SuggestResult>>()

/** `rituals:suggest`. Concurrent calls for the same date share one run. */
export function suggest(env: RitualsEnv, date: string, options: SuggestOptions = {}): Promise<SuggestResult> {
  const running = inFlight.get(date)
  if (running) return running
  const run = doSuggest(env, date, options)
    .then(async (r) => {
      const extra = await runSuggestHooks(env, date)
      return extra > 0 ? { ...r, created: r.created + extra } : r
    })
    .finally(() => inFlight.delete(date))
  inFlight.set(date, run)
  return run
}

const brief = (b: Block): { id: string; title: string; start: string; end: string; goal?: string } => ({
  id: b.id,
  title: b.title,
  start: b.start,
  end: b.end,
  ...(b.goal ? { goal: b.goal } : {}),
})

async function doSuggest(env: RitualsEnv, date: string, options: SuggestOptions): Promise<SuggestResult> {
  const { store } = env
  const [{ missed, window }, goals, allTasks, allBlocks, constraints, thoughts, suggestions, feedback, projects, yesterday, reason] = await Promise.all([
    currentMissed(env),
    store.list('goal').then((l) => l.map((f) => f.frontmatter)),
    store.list('recurring-task').then((l) => l.map((f) => f.frontmatter)),
    store.list('block').then((l) => l.map((f) => f.frontmatter)),
    store.list('constraint').then((l) => l.map((f) => f.frontmatter)),
    store.list('thought').then((l) => l.find((f) => f.frontmatter.date === date)?.frontmatter.thoughts ?? []),
    store.list('suggestion').then((l) => l.map((f) => f.frontmatter)),
    store.list('feedback').then((l) => l.map((f) => f.frontmatter)),
    env.listProjects(),
    loadFacts(env, addDays(date, -1)),
    storedReason(env, addDays(date, -1)),
  ])

  // FR-ORA-21: a task whose group is away right now is never suggested.
  const nowIso = env.now().toISOString()
  const tasks = allTasks.filter((t) => !frozenNow(t, allBlocks, nowIso))
  const todays = concreteBlocks(window.blocks, date, date).filter((b) => b.status !== 'cancelled' && b.allDay !== true)
  const replan = [...missed, ...(options.extraMissed ?? [])]
  const context: SuggestContext = {
    date,
    thoughts: thoughts.filter((t) => t.trim() !== ''),
    ...(options.catchUpNote ? { catchUpNote: options.catchUpNote } : {}),
    yesterday: yesterday.blocks.length > 0 ? { ...yesterday, reason } : null,
    missed: replan.slice(0, 12).map(brief),
    today: todays.slice(0, 12).map(brief),
    recurring: tasks.map((t) => ({ id: t.id, title: t.title })),
    goals: goals.map((g) => ({ id: g.id, title: g.title })),
    projects: projects.map((p) => p.name),
    weather: suggestions.filter((s) => s.state === 'pending' && s.payload['origin'] === 'weather').map((s) => s.reason),
    feedback: feedback.filter((f) => f.target === 'schedule').slice(-8).map((f) => f.text),
    dismissed: suggestions.filter((s) => s.state === 'dismissed').slice(-8).map((s) => s.reason),
  }

  const hasBasis = context.thoughts.length > 0 || context.catchUpNote !== undefined || context.missed.length > 0 || context.yesterday !== null
  if (!hasBasis) return { created: 0, modelAway: false }

  const parts = suggestParts(context)
  const key = createHash('sha1').update(JSON.stringify(parts)).digest('hex')
  if (!options.force) {
    const last = (await loadState(env.stateFile)).lastSuggest
    if (last && last.date === date && last.key === key) return { created: 0, modelAway: false }
  }

  const result = await env.ai.run({ task: 'thoughts-to-suggestions', input: parts })
  if (!result.ok) return { created: 0, modelAway: true }

  const known = {
    blocks: new Set([...todays, ...replan, ...window.blocks].map((b) => b.id)),
    tasks: new Set(tasks.map((t) => t.id)),
    goals: new Set(goals.map((g) => g.id)),
  }
  const seen = new Set(suggestions.map((s) => s.payload['hash']).filter((h): h is string => typeof h === 'string'))
  let created = 0
  for (const draft of parseSuggestions(result.output, known)) {
    const start = draft.payload['start']
    const end = draft.payload['end']
    // FR-ORA-16: planning never places blocks inside constraints.
    if (typeof start === 'string' && typeof end === 'string' && overlapsConstraint(start, end, constraints)) continue
    const hash = suggestionHash(draft.kind, draft.payload, date)
    if (seen.has(hash)) continue
    seen.add(hash)
    const frontmatter = suggestionSchema.parse({
      ...baseFields(env),
      type: 'suggestion',
      kind: draft.kind,
      reason: draft.reason,
      payload: { ...draft.payload, hash, forDate: date },
      state: 'pending',
    })
    await store.write({ frontmatter, body: '' })
    created++
  }
  await updateState(env.stateFile, (s) => ({ ...s, lastSuggest: { date, key } }))
  return { created, modelAway: false }
}
