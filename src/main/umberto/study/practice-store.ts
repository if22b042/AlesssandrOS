/** Practice records of a course (Umberto step 3): quizzes, mocks, teach sessions and the mistake log, plus card topic tagging. */
import { readdir, rename } from 'node:fs/promises'
import { z } from 'zod'
import type { DataStore } from '../../data/DataStore'
import { readFileOrNull } from '../../wiring/util'
import { courseOfPdf } from '../../../shared/plans'
import { resolveTopic, type MistakeType } from '../../../shared/umberto'
import type { EntityFile, QuizCard } from '../../../shared/types'
import { resolveInUni } from '../paths'
import type { MockRecord, QuizRecord, TeachRecord } from '../types'
import type { Brief, Topic } from './brief'
import { mistakesPathFor, practiceKindDirFor, practiceRecordPathFor, type PracticeKind } from './paths'
import { corruptPath, serialised, writeKeepingCorrupt } from './records'

export type CardStore = Pick<DataStore, 'list' | 'write' | 'read'>

export const MAX_MISTAKES = 2000

// ---------- schemas ----------

const itemSchema = z.object({
  id: z.string().min(1),
  question: z.string(),
  reference: z.string(),
  points: z.number().min(0),
  topics: z.array(z.string()),
  file: z.string(),
  page: z.number().int().min(1),
})

const mistakeTypeSchema = z.enum(['concept', 'calculation', 'misread'])

const answerSchema = z.object({
  itemId: z.string().min(1),
  text: z.string(),
  at: z.string(),
  grade: z
    .object({
      score: z.number().min(0),
      right: z.string(),
      missing: z.string(),
      page: z.number().int().min(1).optional(),
      file: z.string().optional(),
      mistake: mistakeTypeSchema.nullable().optional(),
      provider: z.string(),
    })
    .optional(),
})

const scopeSchema = z.object({
  kind: z.enum(['cards', 'quiz', 'mock']),
  count: z.number().int().min(0),
  difficulty: z.enum(['easy', 'normal', 'hard']),
  only: z.array(z.string()),
  weight: z.array(z.string()),
  lectureRefs: z.record(z.string(), z.array(z.number().int())).optional(),
})

const turnSchema = z.object({
  at: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  page: z.number().int().optional(),
  file: z.string().optional(),
  depth: z.enum(['quick', 'normal', 'deep']).optional(),
  provider: z.string().optional(),
})

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)

const quizSchema = z.object({ id: ulid, course: z.string().min(1), kind: z.literal('quiz'), made: z.string(), scope: scopeSchema, items: z.array(itemSchema), answers: z.array(answerSchema) })
const mockSchema = z.object({
  id: ulid,
  course: z.string().min(1),
  kind: z.literal('mock'),
  made: z.string(),
  durationMin: z.number().min(0),
  format: z.string(),
  items: z.array(itemSchema),
  answers: z.array(answerSchema),
  elapsedSec: z.number().min(0),
  paused: z.boolean(),
  finished: z.string().nullable(),
  result: z.object({ percent: z.number(), grade: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]), costliest: z.string() }).nullable(),
})
const teachSchema = z.object({
  id: ulid,
  course: z.string().min(1),
  topic: z.string(),
  made: z.string(),
  turns: z.array(turnSchema),
  outcome: z.object({ ok: z.boolean(), page: z.number().int().optional(), file: z.string().optional() }).nullable(),
})

const SCHEMAS = { quiz: quizSchema, mock: mockSchema, teach: teachSchema } as const
const isKind = (k: unknown): k is PracticeKind => typeof k === 'string' && Object.hasOwn(SCHEMAS, k)

export type PracticeRecord = QuizRecord | MockRecord | TeachRecord
interface RecordByKind {
  quiz: QuizRecord
  mock: MockRecord
  teach: TeachRecord
}

function parseRecord<K extends PracticeKind>(kind: K, raw: string, course: string, id: string): RecordByKind[K] | null {
  try {
    if (!isKind(kind)) return null
    const r = SCHEMAS[kind].safeParse(JSON.parse(raw))
    // A file must hold the record its name and folder say it holds.
    if (!r.success || r.data.id !== id || r.data.course !== course) return null
    return r.data as unknown as RecordByKind[K]
  } catch {
    return null
  }
}

// ---------- records ----------

export async function savePractice(dataRoot: string, rec: PracticeRecord): Promise<void> {
  // A teach record carries no `kind` field; its shape (`topic`) tells it apart.
  const kind: PracticeKind = 'kind' in rec ? rec.kind : 'teach'
  const abs = resolveInUni(dataRoot, practiceRecordPathFor(rec.course, kind, rec.id))
  const checked = SCHEMAS[kind].parse(rec)
  const text = `${JSON.stringify(checked, null, 2)}\n`
  return serialised(abs, () => writeKeepingCorrupt(abs, text, (r) => parseRecord(kind, r, rec.course, rec.id) !== null, new Date()))
}

export async function readPractice<K extends PracticeKind>(dataRoot: string, course: string, kind: K, id: string): Promise<RecordByKind[K] | null> {
  const abs = resolveInUni(dataRoot, practiceRecordPathFor(course, kind, id))
  const raw = await readFileOrNull(abs)
  if (raw === null) return null
  const rec = parseRecord(kind, raw, course, id)
  if (rec !== null) return rec
  // Unreadable: set it aside (never deleted), unless a save repaired it meanwhile.
  return serialised(abs, async () => {
    const again = await readFileOrNull(abs)
    if (again === null) return null
    const ok = parseRecord(kind, again, course, id)
    if (ok !== null) return ok
    await rename(abs, await corruptPath(abs, new Date()))
    return null
  })
}

export async function listPractice(
  dataRoot: string,
  course: string,
  kind: PracticeKind,
): Promise<{ id: string; made: string; finished?: string | null; grade?: number | null; topic?: string }[]> {
  const dirAbs = resolveInUni(dataRoot, practiceKindDirFor(course, kind))
  let names: string[]
  try {
    names = await readdir(dirAbs)
  } catch {
    return []
  }
  const out: { id: string; made: string; finished?: string | null; grade?: number | null; topic?: string }[] = []
  for (const name of names) {
    const m = /^([0-9A-HJKMNP-TV-Z]{26})\.json$/.exec(name)
    if (!m?.[1]) continue
    const id = m[1]
    const raw = await readFileOrNull(resolveInUni(dataRoot, practiceRecordPathFor(course, kind, id)))
    const rec = raw === null ? null : parseRecord(kind, raw, course, id)
    if (rec === null) continue
    if ('finished' in rec) out.push({ id, made: rec.made, finished: rec.finished, grade: rec.result?.grade ?? null })
    else if ('topic' in rec) out.push({ id, made: rec.made, topic: rec.topic })
    else out.push({ id, made: rec.made })
  }
  return out.sort((a, b) => (a.made < b.made ? 1 : a.made > b.made ? -1 : a.id < b.id ? 1 : -1))
}

// ---------- mistakes ----------

const mistakeSchema = z.object({ at: z.string(), type: mistakeTypeSchema, topic: z.string() })
const mistakesFileSchema = z.object({ version: z.literal(1), items: z.array(mistakeSchema) })

function parseMistakes(raw: string): { at: string; type: MistakeType; topic: string }[] | null {
  try {
    const r = mistakesFileSchema.safeParse(JSON.parse(raw))
    return r.success ? r.data.items : null
  } catch {
    return null
  }
}

export async function readMistakes(dataRoot: string, course: string): Promise<{ at: string; type: MistakeType; topic: string }[]> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, mistakesPathFor(course)))
  return raw === null ? [] : (parseMistakes(raw) ?? [])
}

/** Adds typed mistakes to the course's log (the last 2000 are kept). A corrupt file is renamed aside and a fresh one started. */
export async function appendMistakes(dataRoot: string, course: string, items: { at: string; type: MistakeType; topic: string }[]): Promise<void> {
  const abs = resolveInUni(dataRoot, mistakesPathFor(course))
  const checked = z.array(mistakeSchema).parse(items)
  return serialised(abs, async () => {
    const raw = await readFileOrNull(abs)
    const current = raw === null ? [] : (parseMistakes(raw) ?? [])
    const next = [...current, ...checked].slice(-MAX_MISTAKES)
    await writeKeepingCorrupt(abs, `${JSON.stringify({ version: 1, items: next }, null, 2)}\n`, (r) => parseMistakes(r) !== null, new Date())
  })
}

// ---------- cards ----------

/** Cards of a course: by their `course` field, else by the course of their PDF path. */
export async function courseCards(store: Pick<DataStore, 'list'>, course: string): Promise<EntityFile<QuizCard>[]> {
  const all = await store.list('quiz-card')
  const norm = (s: string): string => s.replaceAll('\\', '/')
  return all.filter((f) => norm(f.frontmatter.course ?? courseOfPdf(norm(f.frontmatter.pdfPath))) === norm(course))
}

/** Ids of the topics whose pages hold the card's page of its PDF. */
export function tagFromPages(card: { pdfPath: string; page: number }, topics: Topic[]): string[] {
  const pdf = card.pdfPath.replaceAll('\\', '/')
  return topics.filter((t) => t.pages.some((p) => p.file.replaceAll('\\', '/') === pdf && p.pages.includes(card.page))).map((t) => t.id)
}

/** Resolves ids through the brief's aliases; order kept, duplicates dropped. */
function resolveAll(ids: string[], aliases: Record<string, string>): string[] {
  return [...new Set(ids.map((id) => resolveTopic(id, aliases)))]
}

/**
 * Legacy tagging after a brief update: cards without topics get `tagFromPages` (and `source: 'legacy'` when they had
 * none); cards whose topic ids merged away are rewritten through the brief's aliases. Returns how many cards were written.
 */
export async function tagCourseCards(store: CardStore, course: string, brief: Brief): Promise<number> {
  let written = 0
  for (const listed of await courseCards(store, course)) {
    try {
      // The listing may be stale (a review can have rescheduled the card): change only topics/source/course on a fresh copy.
      const file = await store.read('quiz-card', listed.frontmatter.id)
      if (!file) continue
      const f = file.frontmatter
      let topics: string[]
      if (f.topics === undefined || f.topics.length === 0) {
        topics = tagFromPages(f, brief.topics)
        if (topics.length === 0) continue
      } else {
        topics = resolveAll(f.topics, brief.aliases)
        if (topics.length === f.topics.length && topics.every((t, i) => t === f.topics?.[i])) continue
      }
      await store.write<'quiz-card'>({ frontmatter: { ...f, topics, course: f.course ?? course, source: f.source ?? 'legacy' }, body: file.body })
      written++
    } catch {
      console.error('[umberto] could not tag a card')
    }
  }
  return written
}
