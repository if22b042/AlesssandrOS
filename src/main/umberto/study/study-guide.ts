/** The study guide across upcoming exams and the review page of one exam (Umberto step 4). */
import { z } from 'zod'
import { daysBetween, viennaDate } from '../../../shared/plans'
import { extractJson } from '../../../shared/plans/json'
import { clampHours, gradePosition, rankExams, type GradePosition, type Toughness } from '../../../shared/umberto'
import type { AiInputPart } from '../../ai/AiLayer'
import { readFileOrNull, writeFileAtomic } from '../../wiring/util'
import { resolveInUni, UmbertoError } from '../paths'
import type { Guide, GuideExam, ReviewView } from '../types'
import { readBrief } from './brief'
import { capText } from './context'
import type { StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { digestPathFor, sheetPathFor } from './paths'
import { courseCards, type CardStore } from './practice-store'
import { GUIDE_INSTRUCTION } from './prompts'
import { readExamText } from './records'
import { coursePdfs } from './service'
import { minutesDone, mockPercents, readGrades } from './study-records'
import { topicViews, weakTopicIds } from './topic-views'

const HOUR_MS = 3_600_000
const PAGES_PER_HOUR = 12

const cacheSchema = z.object({
  made: z.string(),
  provider: z.string(),
  exams: z.array(
    z.object({
      milestoneId: z.string(),
      toughness: z.enum(['easy', 'medium', 'hard']),
      /** Total hours: what was done when the guide was made plus what was still deserved. */
      hours: z.number(),
      weak: z.array(z.string()),
      reason: z.string(),
    }),
  ),
})
type Cache = z.infer<typeof cacheSchema>

const answerSchema = z.object({
  id: z.string(),
  toughness: z.enum(['easy', 'medium', 'hard']).catch('medium'),
  hours: z.number().catch(0),
  weak: z.array(z.string()).catch([]),
  reason: z.string().catch(''),
})

type Exam = Awaited<ReturnType<StudyEnv['exams']>>[number] & { milestoneId: string; title: string }

const courseName = (course: string): string => course.split('/').pop() ?? course

export function createGuide(env: StudyEnv, store: Pick<CardStore, 'list'>) {
  const file = (): string => resolveInUni(env.dataRoot, 'study/guide.json')
  let running: Promise<Guide> | null = null
  let lastFailed = false

  async function readCache(): Promise<Cache | null> {
    try {
      const raw = await readFileOrNull(file())
      return raw === null ? null : cacheSchema.parse(JSON.parse(raw))
    } catch {
      return null
    }
  }

  async function exams(): Promise<Exam[]> {
    return (await env.exams()).filter((e): e is Exam => e.milestoneId !== undefined && e.date >= viennaDate(env.now().getTime())).map((e) => ({ ...e, title: e.title ?? courseName(e.course) }))
  }

  async function pageCount(course: string): Promise<{ lectures: number; pages: number }> {
    const pdfs = await coursePdfs(env, course)
    let pages = 0
    for (const pdf of pdfs) {
      const md = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(pdf)))
      pages += (md === null ? null : parseDigest(md))?.pages ?? 0
    }
    return { lectures: pdfs.length, pages }
  }

  async function position(course: string): Promise<{ grade: GradePosition | null; mocks: Awaited<ReturnType<typeof mockPercents>> }> {
    const setup = await readGrades(env.dataRoot, course)
    const mocks = await mockPercents(env.dataRoot, course)
    return { grade: setup.components.length > 0 ? gradePosition(setup, mocks.map((m) => m.percent)) : null, mocks }
  }

  /** The cached judgement plus everything code can work out now. No AI call. */
  async function get(): Promise<Guide> {
    const cache = await readCache()
    const today = viennaDate(env.now().getTime())
    const rows: (GuideExam & { done: number })[] = []
    for (const exam of await exams()) {
      const entry = cache?.exams.find((e) => e.milestoneId === exam.milestoneId)
      const daysLeft = daysBetween(today, exam.date)
      const done = Math.round((await minutesDone(env.dataRoot, exam.course)) / 6) / 10
      const { grade } = await position(exam.course)
      const hours = entry?.hours ?? clampHours((await pageCount(exam.course)).pages / PAGES_PER_HOUR, daysLeft)
      rows.push({
        course: exam.course,
        name: courseName(exam.course),
        milestoneId: exam.milestoneId,
        title: exam.title,
        date: exam.date,
        daysLeft,
        toughness: entry?.toughness ?? 'medium',
        hours,
        doneHours: done,
        done,
        weak: entry?.weak ?? [],
        reason: entry?.reason ?? 'Estimated from the slides',
        grade,
        estimated: entry === undefined,
      })
    }
    const ranked = rankExams(rows).map(({ done: _done, ...row }) => row)
    const made = cache?.made ?? null
    return {
      made,
      exams: ranked,
      toughest: ranked[0]?.milestoneId ?? null,
      stale: made === null || env.now().getTime() - Date.parse(made) >= HOUR_MS,
      backup: cache?.provider === 'opencode',
    }
  }

  async function ask(): Promise<Guide> {
    const upcoming = await exams()
    if (upcoming.length === 0) return get()
    const today = viennaDate(env.now().getTime())
    const input: AiInputPart[] = [{ source: 'instruction', text: GUIDE_INSTRUCTION }]
    const minutes = new Map<string, number>()
    for (const exam of upcoming) {
      const brief = await readBrief(env.dataRoot, exam.course)
      const topics = brief ? await topicViews(env, store, exam.course, brief) : []
      const size = await pageCount(exam.course)
      const { grade, mocks } = await position(exam.course)
      const done = await minutesDone(env.dataRoot, exam.course)
      minutes.set(exam.milestoneId, done)
      input.push({
        source: 'course-material',
        text: `Exam id ${exam.milestoneId}: ${courseName(exam.course)}, in ${daysBetween(today, exam.date)} days.\n${size.lectures} lectures, ${size.pages} pages.\nTopics: ${topics.map((t) => `${t.title} (${t.state}${t.refresh ? ', refresh' : ''})`).join('; ') || 'not read yet'}`,
      })
      const info = await readExamText(env.dataRoot, exam.course)
      input.push({
        source: 'uni-study',
        text: [
          `About exam ${exam.milestoneId}:`,
          `Study time so far: ${Math.round(done / 60)} h.`,
          mocks.length > 0 ? `Mock results: ${mocks.slice(-3).map((m) => `${m.percent}%`).join(', ')}.` : 'No mock yet.',
          grade ? `Grade needs: ${grade.needs.filter((n) => n.grade < 5).map((n) => `grade ${n.grade} ${n.state === 'open' ? `${n.needed}%` : n.state}`).join(', ')}.` : '',
          info ? `Exam info:\n${capText(info, 4000)}` : '',
        ].join('\n'),
      })
    }
    const res = await env.ai.run({ task: 'umberto-guide', input, retry: false })
    const json = res.ok ? extractJson(res.output) : null
    const list = typeof json === 'object' && json !== null ? (json as { exams?: unknown }).exams : null
    const answers = (Array.isArray(list) ? list : []).flatMap((x) => {
      const r = answerSchema.safeParse(x)
      return r.success ? [r.data] : []
    })
    const entries: Cache['exams'] = upcoming.flatMap((exam) => {
      const a = answers.find((x) => x.id === exam.milestoneId)
      if (!a) return []
      const left = clampHours(a.hours, daysBetween(today, exam.date))
      return [{ milestoneId: exam.milestoneId, toughness: a.toughness as Toughness, hours: Math.round(left + (minutes.get(exam.milestoneId) ?? 0) / 60), weak: a.weak.slice(0, 3).map((w) => w.slice(0, 120)), reason: a.reason.slice(0, 200) }]
    })
    if (entries.length === 0) throw new UmbertoError('The guide could not be updated right now')
    const cache: Cache = { made: env.now().toISOString(), provider: res.provider, exams: entries }
    await writeFileAtomic(file(), `${JSON.stringify(cache, null, 2)}\n`)
    return get()
  }

  /** At most once an hour; sooner after a failed try, or when the backup model made it and Claude is back. */
  async function refresh(): Promise<Guide> {
    if (running) return running
    const cache = await readCache()
    const recent = cache !== null && env.now().getTime() - Date.parse(cache.made) < HOUR_MS
    const redoBackup = cache?.provider === 'opencode' && !env.fallbackActive()
    if (recent && !redoBackup && !lastFailed) return get()
    running = ask()
      .then(
        (guide) => {
          lastFailed = false
          return guide
        },
        (error: unknown) => {
          lastFailed = true
          throw error
        },
      )
      .finally(() => {
        running = null
      })
    return running
  }

  /** What is down and what to repeat, from the records alone. */
  async function review(course: string, milestoneId: string): Promise<ReviewView> {
    const exam = (await exams()).find((e) => e.milestoneId === milestoneId && e.course === course)
    if (!exam) throw new UmbertoError('That exam is no longer there')
    const brief = await readBrief(env.dataRoot, course)
    const topics = brief ? await topicViews(env, store, course, brief) : []
    const weak = new Set(brief ? await weakTopicIds(env, store, course, brief) : [])
    const cards = await courseCards(store, course)
    const down = topics.filter((t) => t.state === 'exam-ready' && !t.refresh && !weak.has(t.id))
    const rank = (t: (typeof topics)[number]): number => (weak.has(t.id) && !t.refresh ? 0 : t.refresh ? 1 : 2)
    const raw = await readFileOrNull(resolveInUni(env.dataRoot, sheetPathFor(course)))
    return {
      exam: { milestoneId, title: exam.title, date: exam.date, daysLeft: daysBetween(viennaDate(env.now().getTime()), exam.date) },
      down: { topics: down, mocks: await mockPercents(env.dataRoot, course), sheet: raw === null ? null : raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim() },
      repeat: topics
        .filter((t) => !down.includes(t))
        .sort((a, b) => rank(a) - rank(b))
        .map((t) => ({ topic: t, cards: cards.filter((c) => (c.frontmatter.topics ?? []).includes(t.id)).length, weak: weak.has(t.id) })),
    }
  }

  const quietly = (): void => void refresh().catch(() => console.error('[umberto] guide not updated'))

  return { get, refresh, review, afterSync: quietly, afterPractice: quietly }
}
