import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiInputPart, AiRequest, AiResult } from '../../../src/main/ai/AiLayer'
import { isPrivateSource } from '../../../src/main/ai/privacyGate'
import { ROUTING } from '../../../src/main/ai/routing'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import { createPlansEnv, registerPlans, runWeeklyJobs } from '../../../src/main/plans'
import type { PlansEnv } from '../../../src/main/plans/env'
import { generateQuiz, answerCard, quizSession, quizStats } from '../../../src/main/plans/quiz'
import { planSuggestions, weeklyReplan } from '../../../src/main/plans/replan'
import { applyPlan, discardPlan, listPlans } from '../../../src/main/plans/store'
import { previewReview, previewStudy, previewTraining } from '../../../src/main/plans/generate'
import { predictRace } from '../../../src/main/plans/prediction'
import { listVideos, refreshVideos, setVideoFeedback } from '../../../src/main/plans/videos'
import { registerSuggestHook } from '../../../src/main/rituals/hooks'
import { suggest } from '../../../src/main/rituals/suggest'
import type { Block, Constraint, Goal, Milestone, Workout } from '../../../src/shared/types'

/** Thursday 2026-11-26, 09:00 in Vienna. */
const THU = new Date('2026-11-26T08:00:00Z')
/** Sunday 2026-11-29, 10:00 in Vienna. */
const SUN = new Date('2026-11-29T09:00:00Z')
const stampBase = { created: '2026-11-01T00:00:00+01:00', updated: '2026-11-01T00:00:00+01:00', device: 'pc' }

interface FakeAi {
  requests: AiRequest[]
  reply: (r: AiRequest) => string
  down: boolean
  run: (r: AiRequest) => Promise<AiResult>
}

function fakeAi(reply: (r: AiRequest) => string = () => '{}'): FakeAi {
  const ai: FakeAi = {
    requests: [],
    reply,
    down: false,
    run: async (r) => {
      ai.requests.push(r)
      if (ai.down) return { ok: false, provider: ROUTING[r.task], error: 'away', queued: true, durationMs: 1 }
      return { ok: true, provider: ROUTING[r.task], output: ai.reply(r), durationMs: 1 }
    },
  }
  return ai
}

const parts = (r: AiRequest): string => r.input.map((p) => p.text).join('\n')
const byTask = (ai: FakeAi, task: string): AiRequest[] => ai.requests.filter((r) => r.task === task)

/** Every part that carries `secret` must be tagged with a private source (the gate then reduces it, BR-02). */
function expectOnlyPrivateParts(r: AiRequest, secret: string): void {
  const carrying = r.input.filter((p: AiInputPart) => p.text.includes(secret))
  expect(carrying.length).toBeGreaterThan(0)
  for (const p of carrying) expect(isPrivateSource(p.source), `source ${p.source}`).toBe(true)
}

let dir: string
let root: string
let store: FileDataStore
let ai: FakeAi
let env: PlansEnv
let now: Date

function makeEnv(over: Partial<Parameters<typeof createPlansEnv>[0]> = {}): PlansEnv {
  return createPlansEnv({ store, dataRoot: root, device: 'pc', ai, now: () => now, schedule: false, ...over })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aos-plans-'))
  root = join(dir, 'data')
  store = await createDataStore({ root, device: 'pc', watch: false })
  ai = fakeAi()
  now = THU
  env = makeEnv()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const put = async (frontmatter: object, body = ''): Promise<void> => {
  await store.write({ frontmatter: frontmatter as never, body })
}

const goal = (over: Partial<Goal> = {}): Goal => ({ ...stampBase, id: ulid(), type: 'goal', title: 'Algorithms', colour: 'goal-2', goalType: 'study', startDate: '2026-11-01', ...over })
const milestone = (over: Partial<Milestone> = {}): Milestone => ({ ...stampBase, id: ulid(), type: 'milestone', title: 'Algorithms exam', date: '2026-12-18', ...over })
const block = (over: Partial<Block> = {}): Block => ({
  ...stampBase,
  id: ulid(),
  type: 'block',
  title: 'Study',
  start: '2026-11-25T09:00:00+01:00',
  end: '2026-11-25T11:00:00+01:00',
  kind: 'study',
  outdoor: false,
  source: 'manual',
  status: 'planned',
  ...over,
})
const sleep: Constraint = { ...stampBase, id: ulid(), type: 'constraint', label: 'Sleep', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep' }
const run = (start: string, km: number, sec: number): Workout => ({
  ...stampBase,
  id: ulid(),
  type: 'workout',
  sport: 'running',
  title: 'Run',
  start,
  sets: [],
  splits: [{ distanceKm: km, durationSec: sec }],
  private: true,
})

const blocksOf = async (): Promise<Block[]> => (await store.list('block')).map((f) => f.frontmatter)

describe('study plan', () => {
  it('previews validated sessions, adds revision, and writes no blocks (BR-01)', async () => {
    const g = goal()
    const m = milestone({ goal: g.id })
    await put(g)
    await put(m)
    await put(sleep)
    await put(block({ start: '2026-11-27T09:00:00+01:00', end: '2026-11-27T10:00:00+01:00', kind: 'lecture', title: 'Lecture' }))
    ai.reply = () =>
      JSON.stringify({
        sessions: [
          { title: 'Chapter 1', start: '2026-11-27T10:30', end: '2026-11-27T12:00', pages: '1-20' },
          { title: 'Overlaps the lecture', start: '2026-11-27T09:30', end: '2026-11-27T10:30' },
          { title: 'During sleep', start: '2026-11-28T23:30', end: '2026-11-29T01:00' },
          { title: 'After the exam', start: '2026-12-18T09:00', end: '2026-12-18T11:00' },
          { title: 'Chapter 2', start: '2026-12-01T14:00', end: '2026-12-01T16:00' },
        ],
      })
    const res = await previewStudy(env, { kind: 'study', goalId: g.id, milestoneId: m.id })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const titles = res.plan.blocks.map((b) => b.title)
    expect(titles).toContain('Chapter 1')
    expect(titles).toContain('Chapter 2')
    expect(titles.filter((t) => /^Revision/.test(t)).length).toBeGreaterThanOrEqual(3)
    expect(titles).not.toContain('Overlaps the lecture')
    expect(titles).not.toContain('During sleep')
    expect(titles).not.toContain('After the exam')
    expect(res.plan.blocks.every((b) => b.start < '2026-12-18' && b.goal === g.id && b.kind === 'study')).toBe(true)
    expect(res.plan.notes[0]).toMatch(/left out/)
    // Nothing reached the calendar; the plan is kept as a preview.
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(0)
    expect((await listPlans(env, 'preview'))[0]?.planId).toBe(res.plan.planId)
  })

  it('routes the task to Claude, sends the schedule feedback only as a private part, course files as course material', async () => {
    const g = goal()
    const m = milestone({ goal: g.id })
    await put(g)
    await put(m)
    await put({ ...stampBase, id: ulid(), type: 'feedback', target: 'schedule', text: 'I feel exhausted after the late Sunday sessions', private: true })
    ai.reply = (r) => (r.task === 'schedule-feedback-summary' ? '{}' : '{"sessions":[]}')
    const course = join(root, 'uni', 'WS2026', 'algorithms')
    await mkdir(course, { recursive: true })
    const withFiles = makeEnv({})
    withFiles.listCoursePdfs = async () => [{ name: 'slides-week1.pdf', path: 'WS2026/algorithms/slides-week1.pdf' }]
    await previewStudy(withFiles, { kind: 'study', goalId: g.id, milestoneId: m.id, courseId: 'WS2026/algorithms' })
    const req = byTask(ai, 'plan-generation')[0]!
    expect(ROUTING['plan-generation']).toBe('claude')
    expectOnlyPrivateParts(req, 'exhausted after the late Sunday')
    const material = req.input.find((p) => p.source === 'course-material')
    expect(material?.text).toContain('slides-week1.pdf')
    expect(req.input.find((p) => p.source === 'instruction')).toBeDefined()
    // The preference extraction ran locally.
    expect(ROUTING['schedule-feedback-summary']).toBe('local')
    expect(byTask(ai, 'schedule-feedback-summary')).toHaveLength(1)
  })

  it('says so calmly when Claude is away and when the exam is past', async () => {
    const g = goal()
    const m = milestone({ goal: g.id })
    await put(g)
    await put(m)
    ai.down = true
    expect(await previewStudy(env, { kind: 'study', goalId: g.id, milestoneId: m.id })).toMatchObject({ ok: false, modelAway: true })
    const old = milestone({ goal: g.id, date: '2026-11-01' })
    await put(old)
    expect(await previewStudy(env, { kind: 'study', goalId: g.id, milestoneId: old.id })).toMatchObject({ ok: false })
  })
})

describe('preview, apply, discard', () => {
  let seeded: { g: Goal; m: Milestone } | null = null
  beforeEach(() => {
    seeded = null
  })
  async function previewOfTwo(): Promise<string> {
    if (!seeded) {
      const g = goal()
      seeded = { g, m: milestone({ goal: g.id }) }
      await put(seeded.g)
      await put(seeded.m)
    }
    const { g, m } = seeded
    ai.reply = () =>
      JSON.stringify({
        sessions: [
          { title: 'One', start: '2026-11-27T10:00', end: '2026-11-27T11:00' },
          { title: 'Two', start: '2026-11-30T10:00', end: '2026-11-30T11:00' },
        ],
      })
    const res = await previewStudy(env, { kind: 'study', goalId: g.id, milestoneId: m.id })
    if (!res.ok) throw new Error('no preview')
    return res.plan.planId
  }

  it('apply selected writes only those blocks with source plan, the rest stay in the preview', async () => {
    const planId = await previewOfTwo()
    const plan = (await listPlans(env, 'preview'))[0]!
    const one = plan.blocks.find((b) => b.title === 'One')!
    const result = await applyPlan(env, planId, [one.id])
    expect(result).toMatchObject({ ok: true, applied: 1 })
    const written = (await blocksOf()).filter((b) => b.source === 'plan')
    expect(written.map((b) => b.title)).toEqual(['One'])
    expect(written[0]).toMatchObject({ status: 'planned', kind: 'study', goal: plan.goalId })
    const after = (await store.read('plan', planId))!.frontmatter
    expect(after.status).toBe('preview')
    expect(after.createdBlocks).toEqual([written[0]!.id])
    expect((await listPlans(env, 'preview'))[0]?.blocks.some((b) => b.title === 'One')).toBe(false)
  })

  it('apply all marks the plan applied and cannot run twice', async () => {
    const planId = await previewOfTwo()
    const n = (await listPlans(env, 'preview'))[0]!.blocks.length
    expect(await applyPlan(env, planId)).toMatchObject({ ok: true, applied: n })
    expect((await store.read('plan', planId))!.frontmatter.status).toBe('applied')
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(n)
    expect(await applyPlan(env, planId)).toMatchObject({ ok: false, applied: 0 })
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(n)
  })

  it('discard archives the plan and writes nothing; a new preview archives the old one', async () => {
    const planId = await previewOfTwo()
    await discardPlan(env, planId)
    expect((await store.read('plan', planId))!.frontmatter.status).toBe('archived')
    expect(await blocksOf()).toHaveLength(0)
    const second = await previewOfTwo()
    const third = await previewOfTwo()
    expect((await store.read('plan', second))!.frontmatter.status).toBe('archived')
    expect((await store.read('plan', third))!.frontmatter.status).toBe('preview')
  })

  it('skips a draft that now falls inside a fixed window', async () => {
    const planId = await previewOfTwo()
    await put({ ...sleep, id: ulid(), label: 'Late', weekdays: [5], startTime: '09:30', endTime: '10:30', kind: 'other' })
    const result = await applyPlan(env, planId)
    expect(result.message).toMatch(/skipped/)
    expect((await blocksOf()).some((b) => b.title === 'One')).toBe(false)
  })
})

describe('training plan', () => {
  const race = (): Goal => goal({ title: 'Half marathon 2027', goalType: 'athletic', colour: 'goal-4', targetDate: '2027-02-21', targetValue: { kind: 'time', value: '1:45:00' } })
  const week = (monday: string, days: [number, number][]): object => ({
    weekStart: monday,
    sessions: days.map(([d, km]) => ({ day: `2026-12-${String(d).padStart(2, '0')}`, type: 'easy', distanceKm: km, durationMin: km * 6, time: '07:30' })),
  })

  it('retries once with the broken rules, then validates progression and places in free slots', async () => {
    const g = race()
    await put(g)
    await put(sleep)
    await put(run('2026-11-10T07:00:00+01:00', 10, 3600))
    await put(run('2026-11-20T07:00:00+01:00', 10, 3600))
    await put(run('2026-11-24T07:00:00+01:00', 10, 3600))
    const bad = JSON.stringify({ weeks: [week('2026-11-30', [[1, 20], [3, 20]])] })
    const good = JSON.stringify({ weeks: [week('2026-11-30', [[1, 4], [3, 4], [5, 4]]), week('2026-12-07', [[8, 5], [10, 5], [12, 5]])] })
    let call = 0
    ai.reply = (r) => (r.task === 'plan-generation' ? (call++ === 0 ? bad : good) : '{}')
    const res = await previewTraining(env, { kind: 'training', goalId: g.id })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const gen = byTask(ai, 'plan-generation')
    expect(gen).toHaveLength(2)
    expect(gen[1]!.input.find((p) => p.source === 'instruction')!.text).toContain('broke these rules')
    expect(res.plan.blocks).toHaveLength(6)
    expect(res.plan.blocks.every((b) => b.kind === 'training' && b.goal === g.id && b.outdoor)).toBe(true)
    expect(res.plan.blocks[0]?.start).toBe('2026-12-01T07:30+01:00')
    // History reaches Claude only as a private-tagged workout part (the gate reduces it).
    expectOnlyPrivateParts(gen[0]!, 'Current weekly distance')
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(0)
  })

  it('repairs a plan that stays invalid after the retry and says so', async () => {
    const g = race()
    await put(g)
    await put(run('2026-11-20T07:00:00+01:00', 10, 3600))
    ai.reply = (r) => (r.task === 'plan-generation' ? JSON.stringify({ weeks: [week('2026-11-30', [[1, 30], [3, 30]]), week('2026-12-07', [[8, 50], [10, 50]])] }) : '{}')
    const res = await previewTraining(env, { kind: 'training', goalId: g.id })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.plan.notes.join(' ')).toMatch(/scaled down/)
    const km = res.plan.blocks.map((b) => Number(/(\d+(?:\.\d)?) km/.exec(b.title)?.[1]))
    expect(km.reduce((a, b) => a + b, 0)).toBeLessThan(40)
  })

  it('learns "no runs before 08:00" from schedule feedback via the local model and respects it', async () => {
    const g = race()
    await put(g)
    await put({ ...stampBase, id: ulid(), type: 'feedback', target: 'schedule', text: 'Please never schedule runs before eight in the morning', private: true })
    ai.reply = (r) =>
      r.task === 'schedule-feedback-summary'
        ? '{"noStartBefore":{"training":"08:00"}}'
        : JSON.stringify({ weeks: [week('2026-11-30', [[1, 4], [3, 4]])] })
    const res = await previewTraining(env, { kind: 'training', goalId: g.id })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    // Both sessions asked for 07:30; the slots start at 08:00.
    expect(res.plan.blocks.map((b) => b.start.slice(11, 16))).toEqual(['08:00', '08:00'])
    expect(ROUTING['schedule-feedback-summary']).toBe('local')
    // The same feedback is not extracted again.
    const before = byTask(ai, 'schedule-feedback-summary').length
    await previewTraining(env, { kind: 'training', goalId: g.id })
    expect(byTask(ai, 'schedule-feedback-summary').length).toBe(before)
  })

  it('asks for the missing race data', async () => {
    const g = goal({ title: 'Get fitter', goalType: 'athletic' })
    await put(g)
    expect(await previewTraining(env, { kind: 'training', goalId: g.id })).toMatchObject({ ok: false, message: expect.stringMatching(/race date/) as unknown as string })
    expect(await previewTraining(env, { kind: 'training', goalId: g.id, raceDate: '2027-02-21' })).toMatchObject({ ok: false, message: expect.stringMatching(/distance/) as unknown as string })
  })
})

describe('predicted race time', () => {
  it('uses the best effort of the last 8 weeks and builds a weekly series against the target', async () => {
    const g = goal({ title: 'Vienna 10k', goalType: 'athletic', targetValue: { kind: 'time', value: '45:00' } })
    await put(g)
    await put(run('2026-11-20T07:00:00+01:00', 5, 1440))
    await put(run('2026-10-20T07:00:00+01:00', 5, 1500))
    const p = await predictRace(env, g.id)
    expect(p.distanceKm).toBe(10)
    expect(p.targetSeconds).toBe(2700)
    expect(p.seconds).toBe(Math.round(1440 * Math.pow(2, 1.06)))
    expect(p.basis).toMatchObject({ distanceKm: 5, durationSec: 1440, date: '2026-11-20' })
    expect(p.series.length).toBe(12)
    expect(p.series.at(-1)?.seconds).toBe(p.seconds)
    expect(p.series[0]?.seconds).toBeNull()
  })

  it('explains calmly when it cannot predict', async () => {
    const g = goal({ title: 'Get stronger', goalType: 'athletic' })
    await put(g)
    expect((await predictRace(env, g.id)).note).toMatch(/distance/)
    expect((await predictRace(env, g.id, 10)).note).toMatch(/8 weeks/)
  })
})

describe('learning goal videos', () => {
  const learning = (): Goal => goal({ title: 'Get better at organic chemistry', goalType: 'learning' })
  const picks = JSON.stringify({
    videos: [
      { title: 'Alkanes explained', channel: 'Chem Channel', url: 'https://example.com/alkanes', lengthMin: 14, why: 'Covers the basics you need' },
      { title: 'Insecure one', channel: 'X', url: 'http://example.com/insecure', why: 'http only' },
      { title: 'Scripty', channel: 'X', url: 'javascript:alert(1)', why: 'bad' },
      { title: 'Reaction mechanisms', channel: 'Org Lab', url: 'https://example.org/mechanisms', why: 'Neighbouring topic' },
    ],
  })

  it('uses web-search video recommendations with only public tags and stores https picks', async () => {
    const g = learning()
    await put(g)
    ai.reply = () => picks
    const r = await refreshVideos(env, g.id)
    expect(r.created).toBe(2)
    const req = byTask(ai, 'video-recommendations')[0]!
    expect(ROUTING['video-recommendations']).toBe('claude')
    expect(req.input.every((p) => !isPrivateSource(p.source))).toBe(true)
    const stored = (await store.list('video-pick')).map((f) => f.frontmatter)
    expect(stored.map((v) => v.title).sort()).toEqual(['Alkanes explained', 'Reaction mechanisms'])
    expect(stored.every((v) => v.url.startsWith('https://') && v.week === '2026-11-23' && v.goalId === g.id)).toBe(true)
    // A full week is not asked again unless forced.
    expect(await refreshVideos(env, g.id)).toMatchObject({ created: 0, message: expect.stringMatching(/already/) as unknown as string })
  })

  it('carries unwatched videos over, feedback steers the next ask, watched ones leave the list', async () => {
    const g = learning()
    await put(g)
    ai.reply = () => picks
    await refreshVideos(env, g.id)
    const first = await listVideos(env, g.id)
    expect(first).toHaveLength(2)
    expect(first.every((v) => !v.carriedOver)).toBe(true)
    const watched = await setVideoFeedback(env, first[0]!.id, 'too-hard')
    expect(watched.find((v) => v.id === first[0]!.id)?.feedback).toBe('too-hard')

    now = new Date('2026-12-03T08:00:00Z')
    const next = makeEnv()
    const carried = await listVideos(next, g.id)
    expect(carried.map((v) => v.id)).toEqual([first[1]!.id])
    expect(carried[0]?.carriedOver).toBe(true)

    ai.reply = () => JSON.stringify({ videos: [{ title: 'Easier intro', channel: 'C', url: 'https://example.com/easier', why: 'Gentler' }] })
    await refreshVideos(next, g.id)
    const second = byTask(ai, 'video-recommendations')[1]!
    expect(parts(second)).toContain('too hard')
    // Known links are passed so nothing repeats.
    expect(parts(second)).toContain('https://example.com/alkanes')
    expect((await listVideos(next, g.id)).some((v) => v.title === 'Easier intro' && !v.carriedOver)).toBe(true)
  })

  it('reports Claude being away without writing anything', async () => {
    const g = learning()
    await put(g)
    ai.down = true
    expect(await refreshVideos(env, g.id)).toMatchObject({ created: 0, modelAway: true })
    expect(await store.list('video-pick')).toHaveLength(0)
  })

  it('the Sunday job runs once per coming week and only on Sunday', async () => {
    const g = learning()
    await put(g)
    ai.reply = (r) => (r.task === 'video-recommendations' ? picks : '{"suggestions":[]}')
    expect((await runWeeklyJobs(env)).ran).toBe(false)
    now = SUN
    const sunday = makeEnv()
    const first = await runWeeklyJobs(sunday)
    expect(first).toMatchObject({ ran: true, videos: 2 })
    // The Sunday picks are for the coming week.
    expect((await store.list('video-pick')).every((f) => f.frontmatter.week === '2026-11-30')).toBe(true)
    expect((await runWeeklyJobs(sunday)).ran).toBe(false)
  })
})

describe('quiz and spaced repetition', () => {
  const PDF = 'WS2026/algorithms/slides.pdf'
  const NOTE = 'My private worry: I keep mixing up amortised analysis with average case and feel behind.'

  function quizEnv(): PlansEnv {
    return makeEnv({ pdfText: async (_p, pages) => ({ count: 40, texts: new Map(pages.map((n) => [n, `Slide text of page ${n}: quicksort partitions around a pivot.`])) }) }) as PlansEnv
  }
  function withNotes(e: PlansEnv): PlansEnv {
    e.readNotes = async () => [
      { id: 'n1', page: 3, quote: 'quicksort', body: NOTE },
      { id: 'n2', page: 7, body: 'Heap property' },
    ]
    return e
  }

  it('builds cards from page text (course material) and notes (uni-study, public by 2026-12-10 decision), due today', async () => {
    const e = withNotes(quizEnv())
    ai.reply = () =>
      JSON.stringify({
        cards: [
          { page: 3, question: 'What does quicksort partition around?', answer: 'A pivot' },
          { page: 7, question: 'Which is a heap property?', answer: 'Parent >= children', choices: ['Parent >= children', 'Sorted array', 'Unique keys'] },
          { page: 500, question: 'Stray page?', answer: 'Falls back to a noted page' },
        ],
      })
    const r = await generateQuiz(e, PDF)
    expect(r.created).toBe(3)
    const req = byTask(ai, 'quiz-generation')[0]!
    expect(ROUTING['quiz-generation']).toBe('claude')
    expect(req.input.find((p) => p.source === 'uni-study')?.text).toContain('amortised analysis')
    expect(req.input.find((p) => p.source === 'course-material')?.text).toContain('Slide text of page 3')
    expect(req.input.find((p) => p.source === 'course-material')?.text).not.toContain('amortised')
    const cards = (await store.list('quiz-card')).map((f) => f.frontmatter)
    expect(cards.every((c) => c.due === '2026-11-26' && c.ease === 2.5 && c.pdfPath === PDF && c.history.length === 0)).toBe(true)
    expect(cards.find((c) => c.question === 'Stray page?')?.page).toBe(3)
    // The same questions are not stored twice.
    expect((await generateQuiz(e, PDF)).created).toBe(0)
  })

  it('needs notes first and reports Claude being away', async () => {
    expect(await generateQuiz(quizEnv(), PDF)).toMatchObject({ created: 0, message: expect.stringMatching(/notes/) as unknown as string })
    const e = withNotes(quizEnv())
    ai.down = true
    expect(await generateQuiz(e, PDF)).toMatchObject({ created: 0, modelAway: true })
  })

  it('answering reschedules with SM-2 intervals; the session lists what is due', async () => {
    const e = withNotes(quizEnv())
    ai.reply = () => JSON.stringify({ cards: [{ page: 3, question: 'Q1?', answer: 'A1' }] })
    await generateQuiz(e, PDF)
    let session = await quizSession(e, { path: PDF })
    expect(session).toMatchObject({ dueCount: 1, total: 1 })
    const id = session.cards[0]!.id
    const first = await answerCard(e, id, 4)
    expect(first?.due).toBe('2026-11-27')
    expect((await quizSession(e)).dueCount).toBe(0)
    now = new Date('2026-11-27T08:00:00Z')
    const second = await answerCard(makeEnv(), id, 4)
    expect(second?.due).toBe('2026-12-03')
    const failed = await answerCard(makeEnv(), id, 1)
    expect(failed?.intervalDays).toBe(1)
    session = await quizSession(makeEnv())
    expect(session.dueCount).toBe(0)
    expect(await answerCard(e, 'missing-id', 4)).toBeNull()
    const stored = (await store.read('quiz-card', id))!.frontmatter
    expect(stored.history.map((h) => h.grade)).toEqual([4, 4, 1])
  })

  it('pulls reviews in before an exam and offers review blocks (FR-UMB-11)', async () => {
    const e = withNotes(quizEnv())
    ai.reply = () => JSON.stringify({ cards: Array.from({ length: 6 }, (_, i) => ({ page: 3, question: `Question ${i}?`, answer: 'x' })) })
    await generateQuiz(e, PDF)
    const exam = milestone({ title: 'Algorithms exam', date: '2026-12-05' })
    await put(exam)
    await put(sleep)
    const id = (await quizSession(e)).cards[0]!.id
    // Four good answers would normally push the card past the exam; it is capped to the day before.
    await answerCard(e, id, 4)
    now = new Date('2026-11-27T08:00:00Z')
    const card = await answerCard(makeEnv(), id, 4)
    expect(card!.due <= '2026-12-04').toBe(true)
    const stats = await quizStats(makeEnv())
    expect(stats.exams).toEqual([{ milestoneId: exam.id, title: 'Algorithms exam', date: '2026-12-05', daysLeft: 8, dueCards: 6 }])
    expect(stats.due).toBeGreaterThan(0)

    const preview = await previewReview(makeEnv(), exam, 6)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.plan.blocks.length).toBeGreaterThanOrEqual(2)
    expect(preview.plan.blocks.every((b) => b.start < '2026-12-05' && /Quiz review/.test(b.title))).toBe(true)
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(0)
  })

  it('the morning suggestion step proposes a review block when an exam nears and cards are due', async () => {
    const e = withNotes(quizEnv())
    ai.reply = () => JSON.stringify({ cards: Array.from({ length: 6 }, (_, i) => ({ page: 3, question: `Question ${i}?`, answer: 'x' })) })
    await generateQuiz(e, PDF)
    await put(milestone({ title: 'Algorithms exam', date: '2026-12-05' }))
    expect(await planSuggestions(e, '2026-11-26')).toBe(1)
    const s = (await store.list('suggestion')).map((f) => f.frontmatter)
    expect(s[0]).toMatchObject({ kind: 'new-block', state: 'pending' })
    expect(s[0]?.reason).toMatch(/6 quiz cards/)
    // The same idea is not created twice.
    expect(await planSuggestions(e, '2026-11-26')).toBe(0)
  })
})

describe('re-plan of missed plan blocks and the weekly re-plan', () => {
  it('suggests the next free slot for a missed plan block, through the rituals suggest step', async () => {
    const g = goal()
    await put(g)
    await put(sleep)
    const missed = block({ title: 'Chapter 4', source: 'plan', goal: g.id, start: '2026-11-25T14:00:00+01:00', end: '2026-11-25T16:00:00+01:00' })
    await put(missed)
    registerSuggestHook((_r, date) => planSuggestions(env, date))
    ai.reply = () => '{"suggestions":[]}'
    const result = await suggest(env.rituals, '2026-11-26', { force: true })
    expect(result.created).toBeGreaterThanOrEqual(1)
    const s = (await store.list('suggestion')).map((f) => f.frontmatter).filter((x) => x.payload['origin'] === 'plans')
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ kind: 'new-block', state: 'pending' })
    expect(s[0]?.payload).toMatchObject({ title: 'Chapter 4', goal: g.id, blockKind: 'study' })
    expect(s[0]?.reason).toMatch(/Missed "Chapter 4"/)
    // Suggestions only: the calendar is untouched.
    expect((await blocksOf()).filter((b) => b.source === 'plan')).toHaveLength(1)
  })

  it('does not re-plan manual blocks', async () => {
    await put(block({ title: 'Manual', start: '2026-11-25T14:00:00+01:00', end: '2026-11-25T16:00:00+01:00' }))
    expect(await planSuggestions(env, '2026-11-26')).toBe(0)
  })

  it('weekly re-plan: Claude proposes, code keeps only cards inside free slots of the coming week; private parts are tagged', async () => {
    now = SUN
    const e = makeEnv()
    const g = goal()
    await put(g)
    await put(sleep)
    const slipped = block({ title: 'Problem sheet', source: 'plan', goal: g.id, start: '2026-11-27T14:00:00+01:00', end: '2026-11-27T16:00:00+01:00' })
    await put(slipped)
    await put({ ...stampBase, id: ulid(), type: 'feedback', target: 'schedule', text: 'Fridays drain me completely every single week', private: true })
    ai.reply = (r) =>
      r.task === 'weekly-replan'
        ? JSON.stringify({
            suggestions: [
              { kind: 'new-block', reason: 'Problem sheet slipped, Monday is open', title: 'Problem sheet', start: '2026-11-30T10:00', end: '2026-11-30T12:00', blockKind: 'study', goal: g.id },
              { kind: 'new-block', reason: 'During sleep', title: 'Night owl', start: '2026-11-30T23:30', end: '2026-12-01T01:00' },
              { kind: 'new-block', reason: 'Wrong week', title: 'Too early', start: '2026-11-28T10:00', end: '2026-11-28T11:00' },
            ],
          })
        : '{}'
    const result = await weeklyReplan(e)
    expect(result).toEqual({ created: 1, modelAway: false })
    const cards = (await store.list('suggestion')).map((f) => f.frontmatter)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ kind: 'new-block', state: 'pending' })
    expect(cards[0]?.payload).toMatchObject({ title: 'Problem sheet', origin: 'plans-weekly', forDate: '2026-11-30' })
    const req = byTask(ai, 'weekly-replan')[0]!
    expect(ROUTING['weekly-replan']).toBe('claude')
    expectOnlyPrivateParts(req, 'Fridays drain me')
    expectOnlyPrivateParts(req, 'Problem sheet')
    // Running it again creates nothing new.
    expect((await weeklyReplan(e)).created).toBe(0)
  })

  it('weekly re-plan reports Claude being away', async () => {
    now = SUN
    await put(block({ title: 'Slipped', source: 'plan', start: '2026-11-27T14:00:00+01:00', end: '2026-11-27T16:00:00+01:00' }))
    ai.down = true
    expect(await weeklyReplan(makeEnv())).toEqual({ created: 0, modelAway: true })
  })
})

describe('registration', () => {
  it('opens only stored https video links in the system browser', async () => {
    const g = goal({ goalType: 'learning' })
    await put(g)
    ai.reply = () => JSON.stringify({ videos: [{ title: 'A', channel: 'C', url: 'https://example.com/a', why: 'w' }] })
    await refreshVideos(env, g.id)
    const opened: string[] = []
    const handlers = new Map<string, (p: unknown) => unknown>()
    registerPlans({ handle: (c, fn) => void handlers.set(c, fn as (p: unknown) => unknown), store, dataRoot: root, device: 'pc', ai, now: () => now, schedule: false, openExternal: (u) => void opened.push(u) })
    const id = (await store.list('video-pick'))[0]!.frontmatter.id
    await handlers.get('plans:open-video')!({ id })
    expect(opened).toEqual(['https://example.com/a'])
    await expect(Promise.resolve().then(() => handlers.get('plans:open-video')!({ id: 'nope' }))).rejects.toThrow(/unknown video/)
    await expect(Promise.resolve().then(() => handlers.get('plans:open-video')!({ id, url: 'https://evil.example' }))).rejects.toThrow(/invalid request/)
  })

  it('validates every payload before it reaches the services and registers all channels', async () => {
    const handlers = new Map<string, (p: unknown) => unknown>()
    registerPlans({ handle: (c, fn) => void handlers.set(c, fn as (p: unknown) => unknown), store, dataRoot: root, device: 'pc', ai, now: () => now, schedule: false })
    expect([...handlers.keys()].sort()).toEqual(
      [
        'plans:apply',
        'plans:discard',
        'plans:list',
        'plans:open-video',
        'plans:preview',
        'plans:prediction',
        'plans:quiz-answer',
        'plans:quiz-generate',
        'plans:quiz-review-plan',
        'plans:quiz-session',
        'plans:quiz-stats',
        'plans:video-feedback',
        'plans:videos',
        'plans:videos-refresh',
        'plans:weekly-replan',
      ].sort(),
    )
    expect(() => handlers.get('plans:preview')!({ kind: 'study', goalId: 'x', extra: 1 })).toThrow(/invalid request/)
    expect(() => handlers.get('plans:quiz-answer')!({ id: 'x', grade: 9 })).toThrow(/invalid request/)
    expect(() => handlers.get('plans:video-feedback')!({ id: 'x', feedback: 'loved-it' })).toThrow(/invalid request/)
    expect(() => handlers.get('plans:apply')!({})).toThrow(/invalid request/)
    expect(await handlers.get('plans:list')!(undefined)).toEqual([])
    expect(await handlers.get('plans:quiz-stats')!(undefined)).toMatchObject({ total: 0, due: 0 })
    expect(await readFile(join(root, 'plans', 'prefs.json'), 'utf8').catch(() => 'none')).toBe('none')
  })
})
