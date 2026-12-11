/** Practice generation (Umberto step 3): cards, open quizzes, mock exams and the per-lecture starter sets. Code decides how many items each topic gets. */
import { ulid } from 'ulid'
import { z } from 'zod'
import { newCardState, viennaDate } from '../../../shared/plans'
import { extractJson } from '../../../shared/plans/json'
import { quizCardSchema } from '../../../shared/types'
import { allocate, ownQuestionAllowed, type Scope, type ScopeTopic } from '../../../shared/umberto'
import type { AiAttachment, AiInputPart } from '../../ai/AiLayer'
import { readFileOrNull, writeFileAtomic } from '../../wiring/util'
import { resolveInUni, UmbertoError } from '../paths'
import type { MockRecord, PracticeItem, QuizRecord } from '../types'
import { readBrief, serializeBrief, type Brief, type Topic } from './brief'
import { readChat } from './chats'
import { capText } from './context'
import type { StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { chatPathFor, digestPathFor, practiceDirFor } from './paths'
import { courseCards, listPractice, readPractice, savePractice, tagFromPages, type CardStore } from './practice-store'
import { CARDS_FORMAT, MOCK_FORMAT, OWN_QUESTION_CLAUSE, PRACTICE_BASE_INSTRUCTION, QUIZ_FORMAT } from './prompts'
import { readExamInfo, readExamText } from './records'
import { coursePdfs } from './service'
import { topicMaterial, weakTopicIds, withPractice } from './topic-views'

export interface PracticeEnv {
  env: StudyEnv
  store: CardStore
  device: string
}

export const STARTER_CARDS = 6
const CALM_FAIL = 'Umberto could not make these right now'
const baseName = (path: string): string => path.split('/').pop() ?? path
const norm = (q: string): string => q.toLowerCase().replace(/\s+/g, ' ').trim()

export async function briefOrThrow(env: StudyEnv, course: string): Promise<Brief> {
  const brief = await readBrief(env.dataRoot, course)
  if (!brief || brief.topics.length === 0) throw new UmbertoError('Umberto is still reading the lectures')
  return brief
}

export function scopeTopics(brief: Brief): ScopeTopic[] {
  return brief.topics.map((t) => ({ id: t.id, title: t.title, files: t.pages.map((p) => baseName(p.file)) }))
}

/** Questions of existing cards and of the last quizzes and mocks. */
async function askedQuestions(p: PracticeEnv, course: string): Promise<string[]> {
  const out = (await courseCards(p.store, course)).map((c) => c.frontmatter.question)
  for (const kind of ['quiz', 'mock'] as const) {
    for (const { id } of (await listPractice(p.env.dataRoot, course, kind)).slice(0, 10)) {
      const rec = await readPractice(p.env.dataRoot, course, kind, id)
      for (const item of rec?.items ?? []) out.push(item.question)
    }
  }
  return out
}

/** Old exams from Exam info: short PDFs are attached read-only, longer ones sent as text; other files are named only. */
async function oldExams(env: StudyEnv, course: string): Promise<{ attachments: AiAttachment[]; text: string; cleanup: (() => Promise<void>)[] }> {
  const attachments: AiAttachment[] = []
  const cleanup: (() => Promise<void>)[] = []
  const text: string[] = []
  const files = (await readExamInfo(env.dataRoot, course)).files.filter((f) => f.oldExam).slice(0, 3)
  for (const f of files) {
    if (f.kind !== 'pdf') {
      text.push(`Old exam file (not readable here): ${f.name}`)
      continue
    }
    try {
      const { count } = await env.pdfText(f.path, [])
      if (count >= 1 && count <= 10) {
        const staged = await env.splitPdf(resolveInUni(env.dataRoot, f.path), 1, count)
        cleanup.push(staged.cleanup)
        attachments.push({ absPath: staged.absPath, name: `old-exam-${attachments.length + 1}.pdf` })
      }
      const got = await env.pdfText(f.path, Array.from({ length: Math.min(count, 20) }, (_, i) => i + 1))
      text.push(`Old exam ${f.name}:\n${capText([...got.texts.values()].join('\n\n'), 20_000)}`)
    } catch {
      text.push(`Old exam file (could not be read): ${f.name}`)
    }
  }
  return { attachments, text: text.join('\n\n'), cleanup }
}

const rawItem = z.object({
  question: z.string().trim().min(1).max(2000),
  answer: z.string().trim().min(1).max(2000).optional(),
  reference: z.string().trim().min(1).max(4000).optional(),
  points: z.number().positive().max(100).optional().catch(undefined),
  topics: z.array(z.string()).optional().catch(undefined),
  file: z.string().optional().catch(undefined),
  page: z.number().optional().catch(undefined),
  choices: z.array(z.string().trim().min(1)).optional().catch(undefined),
  own: z.boolean().optional().catch(undefined),
})
export type Checked = Omit<z.infer<typeof rawItem>, 'topics' | 'file' | 'page' | 'own'> & { topics: string[]; file: string; page: number; own: boolean }

/** Keeps only usable items and never more per topic than planned, whatever the model returned. */
export async function checkItems(env: StudyEnv, brief: Brief, lectures: string[], plan: Record<string, number>, raw: unknown[], asked: string[], ownSent: boolean): Promise<Checked[]> {
  const left = { ...plan }
  const seen = new Set(asked.map(norm))
  const pages = new Map<string, number>()
  const pageCount = async (file: string): Promise<number> => {
    let n = pages.get(file)
    if (n === undefined) {
      const md = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(file)))
      n = (md === null ? null : parseDigest(md))?.pages ?? 100_000
      pages.set(file, n)
    }
    return n
  }
  const known = new Set(brief.topics.map((t) => t.id))
  const out: Checked[] = []
  let ownUsed = false
  for (const item of raw) {
    const r = rawItem.safeParse(item)
    if (!r.success || seen.has(norm(r.data.question))) continue
    const d = r.data
    let topics = (d.topics ?? []).map((t) => brief.aliases[t] ?? t).filter((t) => known.has(t))
    const named = lectures.find((l) => l === d.file || baseName(l) === baseName(d.file ?? ''))
    const wanted = Math.max(1, Math.round(d.page ?? 1))
    if (topics.length === 0 && named) topics = tagFromPages({ pdfPath: named, page: wanted }, brief.topics)
    const topic = topics.find((t) => (left[t] ?? 0) > 0)
    if (topic === undefined) continue
    const file = named ?? brief.topics.find((t) => t.id === topic)?.pages[0]?.file
    if (file === undefined || !lectures.includes(file)) continue
    const own: boolean = d.own === true && ownSent && !ownUsed
    if (d.own === true && !own) continue
    ownUsed ||= own
    left[topic] = (left[topic] ?? 0) - 1
    seen.add(norm(d.question))
    out.push({ ...d, topics: [topic, ...topics.filter((t) => t !== topic)], file, page: Math.min(wanted, await pageCount(file)), own })
  }
  return out
}

interface Made {
  items: Checked[]
  provider: string
  json: Record<string, unknown>
}

async function ask(p: PracticeEnv, course: string, scope: Scope, format: string): Promise<Made> {
  const { env, store } = p
  const brief = await briefOrThrow(env, course)
  const lectures = await coursePdfs(env, course)
  const inScope = brief.topics.filter((t) => scope.only.length === 0 || scope.only.includes(t.id))
  if (inScope.length === 0) throw new UmbertoError('Nothing in that scope')
  const boost = Object.fromEntries((await weakTopicIds(env, store, course, brief)).map((id) => [id, 1]))
  const count = scope.kind === 'mock' ? Math.min(8, Math.max(5, inScope.length)) : scope.count
  const plan = allocate(
    count,
    inScope.map((t) => t.id),
    scope.weight.filter((w) => inScope.some((t) => t.id === w)),
    boost,
  )
  const planned: Topic[] = inScope.filter((t) => (plan[t.id] ?? 0) > 0)
  const planLines = planned.map((t) => `- ${t.id} "${t.title}": ${plan[t.id]} item${plan[t.id] === 1 ? '' : 's'}`)

  const asked = await askedQuestions(p, course)
  const cards = await courseCards(store, course)
  const ownCards = cards.filter((c) => c.frontmatter.source === 'own').length
  const questions = ownQuestionAllowed(ownCards, cards.length)
    ? (await readChat(env.dataRoot, chatPathFor(course, 'reader'))).turns
        .filter((t) => t.role === 'user')
        .map((t) => t.text.slice(0, 400))
        .slice(-30)
    : []
  // A few different ones each time, so the same question does not keep coming back.
  const picked = [...questions].sort(() => Math.random() - 0.5).slice(0, 3)

  const material: string[] = []
  for (const t of planned) material.push(`## ${t.id} ${t.title}\n${t.summary}\n\n${await topicMaterial(env, t)}`)
  const input: AiInputPart[] = [
    { source: 'instruction', text: `${PRACTICE_BASE_INSTRUCTION}\n\n${format}\n\nDifficulty: ${scope.difficulty}.\nPer-topic plan:\n${planLines.join('\n')}` },
    { source: 'course-material', text: `Subject brief:\n${serializeBrief({ ...(await withPractice(env, store, course, brief)), examInfo: '' })}` },
    { source: 'course-material', text: capText(`Lecture files: ${lectures.join(', ')}\n\n${material.join('\n\n')}`) },
  ]
  if (asked.length > 0) input.push({ source: 'uni-study', text: capText(`Already asked, do not repeat:\n${asked.map((q) => `- ${q}`).join('\n')}`, 30_000) })
  const exam = await readExamText(env.dataRoot, course)
  if (exam !== null && exam.trim() !== '') input.push({ source: 'uni-study', text: `Exam info:\n\n${capText(exam, 20_000)}` })
  if (picked.length > 0) input.push({ source: 'uni-study', text: `${OWN_QUESTION_CLAUSE}\n${picked.map((q) => `- ${q}`).join('\n')}` })
  const old = scope.kind === 'mock' ? await oldExams(env, course) : { attachments: [], text: '', cleanup: [] }
  if (old.text !== '') input.push({ source: 'uni-study', text: old.text })

  try {
    const res = await env.ai.run({ task: 'umberto-practice', input, retry: false, ...(old.attachments.length > 0 ? { attachments: old.attachments } : {}) })
    const json = extractJson(res.output)
    const obj = typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
    const list = Array.isArray(json) ? (json as unknown[]) : Array.isArray(obj['items']) ? (obj['items'] as unknown[]) : []
    const items = res.ok ? await checkItems(env, brief, lectures, plan, list, asked, picked.length > 0) : []
    if (items.length === 0) throw new UmbertoError(CALM_FAIL)
    return { items, provider: res.provider, json: obj }
  } finally {
    for (const done of old.cleanup) await done().catch(() => {})
  }
}

export async function generateCards(p: PracticeEnv, course: string, scope: Scope, source: 'chat' | 'starter' = 'chat'): Promise<{ created: number; provider: string }> {
  const made = await ask(p, course, scope, CARDS_FORMAT)
  const today = viennaDate(p.env.now().getTime())
  const at = p.env.now().toISOString()
  let created = 0
  for (const d of made.items) {
    if (d.answer === undefined) continue
    const choices = d.choices && d.choices.length >= 2 && d.choices.length <= 6 && d.choices.includes(d.answer) ? d.choices : undefined
    await p.store.write<'quiz-card'>({
      frontmatter: quizCardSchema.parse({
        id: ulid(),
        type: 'quiz-card',
        created: at,
        updated: at,
        device: p.device,
        pdfPath: d.file,
        page: d.page,
        question: d.question,
        answer: d.answer,
        ...(choices ? { choices } : {}),
        ...newCardState(today),
        course,
        topics: d.topics,
        source: d.own ? 'own' : source,
      }),
      body: '',
    })
    created++
  }
  return { created, provider: made.provider }
}

const toItems = (items: Checked[]): PracticeItem[] =>
  items.filter((d) => d.reference !== undefined).map((d) => ({ id: ulid(), question: d.question, reference: d.reference ?? '', points: d.points ?? 10, topics: d.topics, file: d.file, page: d.page }))

export async function generateQuiz(p: PracticeEnv, course: string, scope: Scope): Promise<QuizRecord> {
  const made = await ask(p, course, scope, QUIZ_FORMAT)
  const items = toItems(made.items)
  if (items.length === 0) throw new UmbertoError(CALM_FAIL)
  const rec: QuizRecord = { id: ulid(), course, kind: 'quiz', made: p.env.now().toISOString(), scope, items, answers: [] }
  await savePractice(p.env.dataRoot, rec)
  return rec
}

export async function generateMock(p: PracticeEnv, course: string, scope: Scope): Promise<MockRecord> {
  const made = await ask(p, course, scope, MOCK_FORMAT)
  const items = toItems(made.items)
  if (items.length === 0) throw new UmbertoError(CALM_FAIL)
  const info = await readExamInfo(p.env.dataRoot, course)
  const described = info.text.trim() !== '' || info.files.some((f) => f.oldExam)
  const duration = made.json['durationMin']
  const format = made.json['format']
  const rec: MockRecord = {
    id: ulid(),
    course,
    kind: 'mock',
    made: p.env.now().toISOString(),
    durationMin: typeof duration === 'number' && duration >= 10 && duration <= 300 ? Math.round(duration) : 90,
    format: described && typeof format === 'string' && format.trim() !== '' ? format.trim().slice(0, 300) : 'Estimated from the slides',
    items,
    answers: [],
    elapsedSec: 0,
    paused: false,
    finished: null,
    result: null,
  }
  await savePractice(p.env.dataRoot, rec)
  return rec
}

const starterSchema = z.record(z.string(), z.string())

/** A small card set for every lecture that has a digest; redone only when the lecture changes. */
export async function makeStarterCards(p: PracticeEnv, course: string): Promise<void> {
  const brief = await readBrief(p.env.dataRoot, course)
  if (!brief) return
  const path = resolveInUni(p.env.dataRoot, `${practiceDirFor(course)}/starter.json`)
  let done: Record<string, string> = {}
  try {
    done = starterSchema.parse(JSON.parse((await readFileOrNull(path)) ?? '{}'))
  } catch {
    /* unreadable marker: duplicates are still refused by the "already asked" rule */
  }
  for (const file of await coursePdfs(p.env, course)) {
    const md = await readFileOrNull(resolveInUni(p.env.dataRoot, digestPathFor(file)))
    const hash = md === null ? undefined : parseDigest(md)?.hash
    if (hash === undefined || done[file] === hash) continue
    const only = brief.topics.filter((t) => t.pages.some((x) => x.file === file)).map((t) => t.id)
    if (only.length === 0) continue
    try {
      await generateCards(p, course, { kind: 'cards', count: STARTER_CARDS, difficulty: 'normal', only, weight: [] }, 'starter')
    } catch {
      console.error('[umberto] starter cards not made yet')
      return
    }
    done = { ...done, [file]: hash }
    await writeFileAtomic(path, `${JSON.stringify(done, null, 2)}\n`)
  }
}
