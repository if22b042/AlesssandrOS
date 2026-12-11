/** Grading of open answers and mocks, and teach-back (Umberto step 3). Results become topic evidence and mistake types. */
import { ulid } from 'ulid'
import { z } from 'zod'
import { extractJson } from '../../../shared/plans/json'
import { gradeFromPercent, GRADE_THRESHOLDS, type Evidence, type MistakeType } from '../../../shared/umberto'
import type { AiInputPart } from '../../ai/AiLayer'
import { readFileOrNull } from '../../wiring/util'
import { resolveInUni, UmbertoError } from '../paths'
import type { MockRecord, PracticeAnswer, PracticeItem, QuizRecord, TeachRecord } from '../types'
import { capText } from './context'
import type { StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { briefOrThrow } from './generate'
import { digestPathFor } from './paths'
import { appendMistakes, readPractice, savePractice } from './practice-store'
import { GRADE_INSTRUCTION, TEACH_INSTRUCTION } from './prompts'
import { appendEvidence } from './records'
import { topicMaterial } from './topic-views'

export interface GradeDeps {
  env: StudyEnv
  /** Grade thresholds of a course; the default scale when absent. */
  thresholds?: (course: string) => Promise<readonly number[]>
  /** Called after a finished quiz, mock or teach session. */
  onDone?: (course: string) => void
}

export const CORRECT_SHARE = 0.7
const MAX_ANSWER = 20_000

const gradeSchema = z.object({
  score: z.number(),
  right: z.string().catch(''),
  missing: z.string().catch(''),
  page: z.number().int().min(1).optional().catch(undefined),
  mistake: z.enum(['concept', 'calculation', 'misread']).nullable().catch(null),
})

async function pageMaterial(env: StudyEnv, file: string, page: number): Promise<string> {
  const md = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(file)))
  const digest = md === null ? null : parseDigest(md)
  return (digest?.items ?? [])
    .filter((p) => Math.abs(p.page - page) <= 1)
    .map((p) => `Page ${p.page}:\n${p.text}\n${p.formulas.join('; ')}`)
    .join('\n\n')
}

/** One graded answer, or null when Claude and the backup are away (the answer stays, to be graded later). */
async function gradeOne(env: StudyEnv, item: PracticeItem, text: string): Promise<NonNullable<PracticeAnswer['grade']> | null> {
  if (text.trim() === '') return { score: 0, right: '', missing: 'No answer given.', page: item.page, file: item.file, mistake: null, provider: 'none' }
  const input: AiInputPart[] = [
    { source: 'instruction', text: GRADE_INSTRUCTION },
    { source: 'course-material', text: `Question (${item.points} points):\n${item.question}\n\nModel answer:\n${item.reference}\n\nLecture ${item.file}:\n${capText(await pageMaterial(env, item.file, item.page), 20_000)}` },
    { source: 'uni-study', text: `Student answer:\n${text}` },
  ]
  try {
    const res = await env.ai.run({ task: 'umberto-grade', input, retry: false })
    const parsed = gradeSchema.safeParse(extractJson(res.output))
    if (!res.ok || !parsed.success) return null
    const g = parsed.data
    const score = Math.min(item.points, Math.max(0, g.score))
    return { score, right: g.right.slice(0, 600), missing: g.missing.slice(0, 600), page: g.page ?? item.page, file: item.file, mistake: score >= item.points ? null : g.mistake, provider: res.provider }
  } catch {
    return null
  }
}

async function record(env: StudyEnv, course: string, kind: 'open' | 'mock', item: PracticeItem, grade: NonNullable<PracticeAnswer['grade']>): Promise<void> {
  // A question left empty says nothing about understanding.
  if (grade.provider === 'none') return
  const at = env.now().toISOString()
  const ok = grade.score >= CORRECT_SHARE * item.points
  const evidence: Evidence[] = item.topics.map((topic) => ({ at, topic, kind, ok }))
  await appendEvidence(env.dataRoot, course, evidence)
  const type = grade.mistake
  if (type) await appendMistakes(env.dataRoot, course, item.topics.slice(0, 1).map((topic) => ({ at, type, topic })))
}

export function createGrading(deps: GradeDeps) {
  const { env } = deps
  const chains = new Map<string, Promise<unknown>>()
  /** Edits of one record never overlap. */
  function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const result = (chains.get(id) ?? Promise.resolve()).then(fn, fn)
    chains.set(
      id,
      result.catch(() => undefined),
    )
    return result
  }

  const gone = (): never => {
    throw new UmbertoError('That practice session is gone')
  }
  const quiz = async (course: string, id: string): Promise<QuizRecord> => (await readPractice(env.dataRoot, course, 'quiz', id)) ?? gone()
  const mock = async (course: string, id: string): Promise<MockRecord> => (await readPractice(env.dataRoot, course, 'mock', id)) ?? gone()

  function putAnswer<R extends QuizRecord | MockRecord>(rec: R, itemId: string, text: string): R {
    if (!rec.items.some((i) => i.id === itemId)) throw new UmbertoError('Unknown question')
    const answer: PracticeAnswer = { itemId, text: text.slice(0, MAX_ANSWER), at: env.now().toISOString() }
    return { ...rec, answers: [...rec.answers.filter((a) => a.itemId !== itemId), answer] }
  }

  /** Grades every ungraded answer of a record, saving after each one. */
  async function gradeAll<R extends QuizRecord | MockRecord>(rec: R): Promise<R> {
    let next = rec
    for (const answer of rec.answers.filter((a) => !a.grade)) {
      const item = rec.items.find((i) => i.id === answer.itemId)
      if (!item) continue
      const grade = await gradeOne(env, item, answer.text)
      if (!grade) continue
      next = { ...next, answers: next.answers.map((a) => (a.itemId === answer.itemId ? { ...a, grade } : a)) }
      await savePractice(env.dataRoot, next)
      await record(env, rec.course, rec.kind === 'mock' ? 'mock' : 'open', item, grade)
    }
    return next
  }

  async function scoreMock(rec: MockRecord): Promise<MockRecord> {
    if (rec.finished === null || rec.answers.some((a) => !a.grade)) return rec
    const total = rec.items.reduce((n, i) => n + i.points, 0)
    const lost = new Map<string, { points: number; types: MistakeType[] }>()
    let got = 0
    for (const item of rec.items) {
      const grade = rec.answers.find((a) => a.itemId === item.id)?.grade
      got += grade?.score ?? 0
      const key = item.topics[0] ?? ''
      const row = lost.get(key) ?? { points: 0, types: [] }
      row.points += item.points - (grade?.score ?? 0)
      if (grade?.mistake) row.types.push(grade.mistake)
      lost.set(key, row)
    }
    const percent = total > 0 ? Math.round((got / total) * 1000) / 10 : 0
    const worst = [...lost].sort((a, b) => b[1].points - a[1].points)[0]
    const brief = await briefOrThrow(env, rec.course).catch(() => null)
    const title = brief?.topics.find((t) => t.id === worst?.[0])?.title ?? 'one topic'
    const kind = worst?.[1].types[0]
    const label = kind === 'calculation' ? ' (calculation slips)' : kind === 'misread' ? ' (misread questions)' : kind === 'concept' ? ' (concept gaps)' : ''
    const costliest = worst && worst[1].points > 0 ? `Most points went to ${title}${label}.` : 'Nothing major cost you points.'
    const thresholds = (await deps.thresholds?.(rec.course)) ?? GRADE_THRESHOLDS
    return { ...rec, result: { percent, grade: gradeFromPercent(percent, thresholds), costliest } }
  }

  /** Scores a finished mock once every answer is graded. */
  async function settle(rec: MockRecord): Promise<MockRecord> {
    const done = await scoreMock(await gradeAll(rec))
    await savePractice(env.dataRoot, done)
    if (done.result && !rec.result) deps.onDone?.(rec.course)
    return done
  }

  const allGraded = (rec: QuizRecord): boolean => rec.items.every((i) => rec.answers.find((a) => a.itemId === i.id)?.grade)

  return {
    answerQuiz(course: string, id: string, itemId: string, text: string): Promise<QuizRecord> {
      return locked(id, async () => {
        const rec = putAnswer(await quiz(course, id), itemId, text)
        await savePractice(env.dataRoot, rec)
        const graded = await gradeAll(rec)
        if (allGraded(graded)) deps.onDone?.(course)
        return graded
      })
    },
    answerMock(course: string, id: string, itemId: string, text: string, elapsedSec: number): Promise<MockRecord> {
      return locked(id, async () => {
        const current = await mock(course, id)
        if (current.finished !== null) return current
        const rec = { ...putAnswer(current, itemId, text), elapsedSec }
        await savePractice(env.dataRoot, rec)
        return rec
      })
    },
    pauseMock(course: string, id: string, elapsedSec: number, paused: boolean): Promise<MockRecord> {
      return locked(id, async () => {
        const current = await mock(course, id)
        if (current.finished !== null) return current
        const rec = { ...current, elapsedSec, paused }
        await savePractice(env.dataRoot, rec)
        return rec
      })
    },
    finishMock(course: string, id: string, elapsedSec: number): Promise<MockRecord> {
      return locked(id, async () => {
        const current = await mock(course, id)
        if (current.finished !== null) return settle(current)
        // Every question gets an answer record, so unanswered ones count as zero.
        const at = env.now().toISOString()
        const missing = current.items.filter((i) => !current.answers.some((a) => a.itemId === i.id))
        const filled: MockRecord = { ...current, answers: [...current.answers, ...missing.map((i) => ({ itemId: i.id, text: '', at }))], elapsedSec, paused: false, finished: at }
        await savePractice(env.dataRoot, filled)
        return settle(filled)
      })
    },
    gradePending(course: string, kind: 'quiz' | 'mock', id: string): Promise<QuizRecord | MockRecord> {
      return locked(id, async () => {
        if (kind === 'quiz') return gradeAll(await quiz(course, id))
        const rec = await mock(course, id)
        return rec.finished === null ? rec : settle(rec)
      })
    },
    async startTeach(course: string, topicId: string): Promise<TeachRecord> {
      const brief = await briefOrThrow(env, course)
      const topic = brief.topics.find((t) => t.id === topicId)
      if (!topic) throw new UmbertoError('Unknown topic')
      const at = env.now().toISOString()
      const rec: TeachRecord = {
        id: ulid(),
        course,
        topic: topic.id,
        made: at,
        turns: [{ at, role: 'assistant', text: `Okay, I'm lost on "${topic.title}". Can you explain it to me, in your own words, from the start?` }],
        outcome: null,
      }
      await savePractice(env.dataRoot, rec)
      return rec
    },
    teachTurn(course: string, id: string, text: string): Promise<TeachRecord> {
      return locked(id, async () => {
        const rec = (await readPractice(env.dataRoot, course, 'teach', id)) ?? gone()
        if (rec.outcome) return rec
        const brief = await briefOrThrow(env, course)
        const topic = brief.topics.find((t) => t.id === (brief.aliases[rec.topic] ?? rec.topic))
        if (!topic) throw new UmbertoError('Unknown topic')
        const said = [...rec.turns, { at: env.now().toISOString(), role: 'user' as const, text: text.slice(0, MAX_ANSWER) }]
        const talk = said
          .slice(-20)
          .map((t) => `${t.role === 'user' ? 'Student' : 'You'}: ${t.text}`)
          .join('\n\n')
        const res = await env.ai.run({
          task: 'umberto-teach',
          input: [
            { source: 'instruction', text: TEACH_INSTRUCTION },
            { source: 'course-material', text: capText(`Topic: ${topic.title}\n${topic.summary}\n\n${await topicMaterial(env, topic)}`) },
            { source: 'uni-study', text: `Conversation so far:\n\n${talk}` },
          ],
          retry: false,
        })
        const out = res.output?.trim() ?? ''
        if (!res.ok || out === '') throw new UmbertoError('Umberto could not answer right now')
        const verdict = /^VERDICT:[ \t]*(got-it|reread[ \t]+(.+?)[ \t]+p\.?[ \t]*(\d+))[ \t]*$/im.exec(out)
        const shown = (verdict ? out.slice(0, verdict.index) : out).trim() || 'That clicked.'
        let outcome: TeachRecord['outcome'] = null
        if (verdict) {
          const ok = verdict[1] === 'got-it'
          const named = verdict[2]?.split('/').pop()
          const file = topic.pages.find((p) => named !== undefined && p.file.endsWith(named))?.file ?? topic.pages[0]?.file
          outcome = ok ? { ok } : { ok, page: Math.max(1, Number(verdict[3])), ...(file ? { file } : {}) }
          await appendEvidence(env.dataRoot, course, [{ at: env.now().toISOString(), topic: topic.id, kind: 'teach', ok }])
        }
        const next: TeachRecord = { ...rec, turns: [...said, { at: env.now().toISOString(), role: 'assistant', text: shown, provider: res.provider }], outcome }
        await savePractice(env.dataRoot, next)
        if (outcome) deps.onDone?.(course)
        return next
      })
    },
  }
}
