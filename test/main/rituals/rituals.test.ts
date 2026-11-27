import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isPrivateSource } from '../../../src/main/ai/privacyGate'
import { ROUTING } from '../../../src/main/ai/routing'
import type { AiRequest, AiResult } from '../../../src/main/ai/AiLayer'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import { applySuggestion, dismissSuggestion } from '../../../src/main/rituals/apply'
import { patchBlock } from '../../../src/main/rituals/blocks'
import { catchUp } from '../../../src/main/rituals/catchup'
import { addDays, instantAt, localToIso, weekStartOf } from '../../../src/main/rituals/clock'
import { createRitualsEnv } from '../../../src/main/rituals'
import type { RitualsEnv } from '../../../src/main/rituals/env'
import { markRitual, ritualModeFor } from '../../../src/main/rituals/mode'
import { parseReason, parseSuggestions, suggestionHash, type KnownIds } from '../../../src/main/rituals/prompts'
import { dayReview } from '../../../src/main/rituals/review'
import { loadState } from '../../../src/main/rituals/state'
import { suggest } from '../../../src/main/rituals/suggest'
import { weeklyData } from '../../../src/main/rituals/weekly'
import type { Block, Constraint, Goal, RecurringTask, Suggestion } from '../../../src/shared/types'

/** Thursday 2026-11-26, 09:00 in Vienna. */
const NOW = new Date('2026-11-26T08:00:00Z')
const stampBase = { created: '2026-11-01T00:00:00+01:00', updated: '2026-11-01T00:00:00+01:00', device: 'pc' }

const block = (over: Partial<Block>): Block => ({
  id: ulid(),
  type: 'block',
  ...stampBase,
  title: 'Study',
  start: '2026-11-25T09:00:00+01:00',
  end: '2026-11-25T11:00:00+01:00',
  kind: 'study',
  outdoor: false,
  source: 'manual',
  status: 'planned',
  ...over,
})

interface Fake {
  requests: AiRequest[]
  output: string
  ok: boolean
  run: (r: AiRequest) => Promise<AiResult>
}

function fakeAi(output = ''): Fake {
  const fake: Fake = {
    requests: [],
    output,
    ok: true,
    run: async (r) => {
      fake.requests.push(r)
      return fake.ok ? { ok: true, provider: 'local', output: fake.output, durationMs: 1 } : { ok: false, provider: 'local', error: 'away', queued: true, durationMs: 1 }
    },
  }
  return fake
}

let dir: string
let store: FileDataStore
let ai: Fake
let env: RitualsEnv
let todos: { project: string; text: string }[]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aos-rituals-'))
  const root = join(dir, 'data')
  store = await createDataStore({ root, device: 'pc', watch: false })
  ai = fakeAi('The study block was cut short by a video.')
  todos = []
  env = createRitualsEnv({
    store,
    dataRoot: root,
    device: 'pc',
    ai,
    now: () => NOW,
    addTodo: async (p, text) => {
      todos.push({ project: p.name, text })
    },
  })
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const put = <T extends { id: string }>(frontmatter: T, body = ''): Promise<unknown> =>
  store.write({ frontmatter: frontmatter as never, body })

async function writeTito(date: string, lines: object[]): Promise<void> {
  const folder = join(dir, 'data', 'tito', 'pc')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `${date}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'))
}

const seg = (process: string, title: string, start: string, end: string): object => ({ device: 'pc', process, title, start, end, idle: false })

async function yesterdayFixture(): Promise<{ study: Block; run: Block }> {
  const study = block({})
  const run = block({ title: 'Run', kind: 'training', start: '2026-11-25T17:00:00+01:00', end: '2026-11-25T18:00:00+01:00' })
  await put(study)
  await put(run)
  await writeTito('2026-11-25', [
    seg('AcroRd32.exe', 'Notes.pdf', '2026-11-25T09:00:00+01:00', '2026-11-25T10:30:00+01:00'),
    seg('chrome.exe', 'YouTube - clips', '2026-11-25T10:30:00+01:00', '2026-11-25T11:00:00+01:00'),
    'not json' as unknown as object,
  ])
  return { study, run }
}

describe('clock', () => {
  it('reads Vienna wall-clock text with the right offset around DST', () => {
    expect(localToIso('2026-11-26T09:00')).toBe('2026-11-26T09:00+01:00')
    expect(localToIso('2026-07-01T09:30')).toBe('2026-07-01T09:30+02:00')
    expect(localToIso('2026-13-01T09:30')).toBeNull()
    expect(localToIso('nonsense')).toBeNull()
    expect(instantAt('2026-11-26', 540)).toBe(Date.parse('2026-11-26T08:00:00Z'))
  })
  it('finds the Monday of a week and adds days', () => {
    expect(weekStartOf('2026-11-26')).toBe('2026-11-23')
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23')
    expect(weekStartOf('2026-11-23')).toBe('2026-11-23')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('day review', () => {
  it('assembles totals, per-block status from evidence, top sinks, and stores a private review', async () => {
    await yesterdayFixture()
    const review = await dayReview(env, '2026-11-25')
    expect(review.plannedMinutes).toBe(180)
    expect(review.doneMinutes).toBe(120)
    expect(review.blocks.map((b) => [b.title, b.status])).toEqual([
      ['Study', 'done'],
      ['Run', 'missed'],
    ])
    expect(review.sinks).toEqual([{ label: 'youtube in chrome', minutes: 30 }])
    expect(review.hasActivity).toBe(true)
    expect(review.reason).toBe('The study block was cut short by a video.')

    const [stored] = await store.list('review')
    expect(stored?.frontmatter).toMatchObject({ kind: 'daily', rangeStart: '2026-11-25', rangeEnd: '2026-11-25', private: true })
    expect(JSON.parse(stored!.body)).toMatchObject({ plannedMinutes: 180, reason: review.reason })
  })

  it('reuses a finished day without asking the model again, and refreshes on request', async () => {
    await yesterdayFixture()
    await dayReview(env, '2026-11-25')
    await dayReview(env, '2026-11-25')
    expect(ai.requests).toHaveLength(1)
    await dayReview(env, '2026-11-25', true)
    expect(ai.requests).toHaveLength(2)
    expect(await store.list('review')).toHaveLength(1)
  })

  it('works without Tito data and without the model', async () => {
    await put(block({}))
    ai.ok = false
    const review = await dayReview(env, '2026-11-25')
    expect(review).toMatchObject({ hasActivity: false, reason: null, sinks: [], doneMinutes: 0 })
    expect(review.blocks[0]?.status).toBe('missed')
  })

  it('marks blocks that have not ended as later, and skips the model on an empty day', async () => {
    await put(block({ start: '2026-11-26T14:00:00+01:00', end: '2026-11-26T15:00:00+01:00' }))
    expect((await dayReview(env, '2026-11-26')).blocks[0]?.status).toBe('later')
    ai.requests.length = 0
    await dayReview(env, '2026-11-20')
    expect(ai.requests).toHaveLength(0)
  })
})

describe('suggestion parsing', () => {
  const known: KnownIds = { blocks: new Set(['B1']), tasks: new Set(['T1']), goals: new Set(['G1']) }

  it('reads fenced JSON, converts local times and keeps only valid items', () => {
    const output = [
      'Sure! Here you go:',
      '```json',
      JSON.stringify({
        suggestions: [
          { kind: 'new-block', reason: 'You wrote about the exam.', title: 'Exam revision', start: '2026-11-26T16:00', end: '2026-11-26T17:30', blockKind: 'study', goal: 'G1' },
          { kind: 'new-block', reason: 'bad range', title: 'x', start: '2026-11-26T17:00', end: '2026-11-26T16:00' },
          { kind: 'calendar-change', reason: 'Rain.', blockId: 'B1', start: '2026-11-26T10:00', end: '2026-11-26T11:00' },
          { kind: 'calendar-change', reason: 'Unknown block.', blockId: 'NOPE', start: '2026-11-26T10:00', end: '2026-11-26T11:00' },
          { kind: 'todo', reason: 'Mentioned in a thought.', project: 'Website', text: 'Fix the footer' },
          { kind: 'recurring-reset', reason: 'Done already.', taskId: 'T1' },
          { kind: 'recurring-reset', reason: 'Unknown.', taskId: 'T9' },
          { kind: 'todo', project: 'Website', text: 'No reason given' },
          { kind: 'launch-rocket', reason: 'x' },
          'garbage',
        ],
      }),
      '```',
    ].join('\n')
    const drafts = parseSuggestions(output, known)
    expect(drafts.map((d) => d.kind)).toEqual(['new-block', 'calendar-change', 'todo', 'recurring-reset'])
    expect(drafts[0]?.payload).toMatchObject({ origin: 'rituals', start: '2026-11-26T16:00+01:00', blockKind: 'study', goal: 'G1' })
    expect(drafts.every((d) => d.reason.length > 0)).toBe(true)
  })

  it('returns nothing for garbage, empty and unparseable output', () => {
    expect(parseSuggestions('I could not do that.', known)).toEqual([])
    expect(parseSuggestions('{"suggestions": [', known)).toEqual([])
    expect(parseSuggestions(undefined, known)).toEqual([])
    expect(parseSuggestions('{"suggestions":[]}', known)).toEqual([])
  })

  it('accepts a bare array and caps the count', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ kind: 'todo', reason: 'r', project: 'P', text: `t${i}` }))
    expect(parseSuggestions(JSON.stringify(many), known)).toHaveLength(4)
  })

  it('hashes the same idea the same way and different ideas differently', () => {
    const a = suggestionHash('todo', { project: 'Web', text: 'Fix footer' }, '2026-11-26')
    expect(suggestionHash('todo', { project: 'web', text: 'fix FOOTER' }, '2026-11-27')).toBe(a)
    expect(suggestionHash('todo', { project: 'web', text: 'other' }, '2026-11-26')).not.toBe(a)
    expect(suggestionHash('recurring-reset', { taskId: 'T1' }, '2026-11-26')).not.toBe(suggestionHash('recurring-reset', { taskId: 'T1' }, '2026-11-27'))
  })

  it('cleans a one-line reason', () => {
    expect(parseReason('\n- "Lectures ran long."\nSecond line')).toBe('Lectures ran long.')
    expect(parseReason('   ')).toBeNull()
    expect(parseReason(undefined)).toBeNull()
  })
})

describe('suggest', () => {
  async function setup(): Promise<{ block: Block; task: RecurringTask }> {
    const today = block({ title: 'Lecture', start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T12:00:00+01:00', kind: 'lecture' })
    const task: RecurringTask = { id: ulid(), type: 'recurring-task', ...stampBase, title: 'Water plants', interval: { unit: 'days', n: 3 }, lastReset: '2026-11-20T10:00:00+01:00' }
    await put(today)
    await put(task)
    await put({ id: ulid(), type: 'thought', ...stampBase, date: '2026-11-26', thoughts: ['Need to prepare the exam', '', ''] })
    return { block: today, task }
  }

  it('creates pending suggestions with reasons, dedupes, and never touches the calendar', async () => {
    const { block: lecture, task } = await setup()
    ai.output = JSON.stringify({
      suggestions: [
        { kind: 'new-block', reason: 'You wrote about the exam.', title: 'Exam revision', start: '2026-11-26T16:00', end: '2026-11-26T17:00' },
        { kind: 'recurring-reset', reason: 'Plants were watered.', taskId: task.id },
        { kind: 'calendar-change', reason: 'Lecture moved.', blockId: lecture.id, start: '2026-11-26T14:00', end: '2026-11-26T16:00' },
      ],
    })
    const blocksBefore = await store.list('block')
    const result = await suggest(env, '2026-11-26')
    expect(result).toEqual({ created: 3, modelAway: false })
    const stored = await store.list('suggestion')
    expect(stored.map((s) => s.frontmatter.state)).toEqual(['pending', 'pending', 'pending'])
    expect(stored.every((s) => s.frontmatter.reason.length > 0 && typeof s.frontmatter.payload['hash'] === 'string')).toBe(true)
    expect((await store.list('block')).map((f) => f.frontmatter.updated)).toEqual(blocksBefore.map((f) => f.frontmatter.updated))

    // Same inputs: no second model call. Forced: same ideas are not created twice.
    expect(await suggest(env, '2026-11-26')).toEqual({ created: 0, modelAway: false })
    expect(ai.requests).toHaveLength(1)
    expect(await suggest(env, '2026-11-26', { force: true })).toEqual({ created: 0, modelAway: false })
    expect(await store.list('suggestion')).toHaveLength(3)
  })

  it('keeps blocks out of fixed windows (FR-ORA-16)', async () => {
    await setup()
    const sleep: Constraint = { id: ulid(), type: 'constraint', ...stampBase, label: 'Sleep', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep' }
    await put(sleep)
    ai.output = JSON.stringify({ suggestions: [{ kind: 'new-block', reason: 'Early start.', title: 'Run', start: '2026-11-26T06:00', end: '2026-11-26T07:00' }] })
    expect((await suggest(env, '2026-11-26')).created).toBe(0)
  })

  it('never suggests resetting a task whose group is away (FR-ORA-21)', async () => {
    const { task } = await setup()
    await put({ ...task, group: 'Home' })
    await put(block({ title: 'Trip', start: '2026-11-25T08:00:00+01:00', end: '2026-11-27T20:00:00+01:00', kind: 'other', awayFrom: ['home'] }))
    ai.output = JSON.stringify({ suggestions: [{ kind: 'recurring-reset', reason: 'Plants were watered.', taskId: task.id }] })
    expect((await suggest(env, '2026-11-26')).created).toBe(0)
    expect(ai.requests.at(-1)?.input.map((p) => p.text).join(' ')).not.toContain('Water plants')
  })

  it('reports the model being away and stores nothing', async () => {
    await setup()
    ai.ok = false
    expect(await suggest(env, '2026-11-26')).toEqual({ created: 0, modelAway: true })
    expect(await store.list('suggestion')).toHaveLength(0)
  })

  it('does not call the model when there is nothing to base suggestions on', async () => {
    expect(await suggest(env, '2026-11-26')).toEqual({ created: 0, modelAway: false })
    expect(ai.requests).toHaveLength(0)
  })

  it('privacy: every call is a local task and every non-instruction part is private-tagged (BR-02)', async () => {
    await setup()
    await yesterdayFixture()
    await put({ id: ulid(), type: 'feedback', ...stampBase, target: 'schedule', text: 'Mornings are too packed', private: true })
    ai.output = '{"suggestions":[]}'
    await dayReview(env, '2026-11-25')
    await suggest(env, '2026-11-26')
    await catchUp(env, 'lighter', 'was ill')
    expect(ai.requests.length).toBeGreaterThanOrEqual(3)
    for (const request of ai.requests) {
      expect(ROUTING[request.task]).toBe('local')
      for (const part of request.input) {
        if (part.source === 'instruction') expect(part.text).not.toMatch(/exam|ill|packed/)
        else expect(isPrivateSource(part.source)).toBe(true)
      }
    }
    const sources = new Set(ai.requests.flatMap((r) => r.input.map((p) => p.source)))
    expect(sources.has('thought') && sources.has('review') && sources.has('feedback') && sources.has('tito')).toBe(true)
  })
})

describe('apply and dismiss', () => {
  const draft = (kind: Suggestion['kind'], payload: Record<string, unknown>): Suggestion => ({
    id: ulid(),
    type: 'suggestion',
    ...stampBase,
    kind,
    reason: 'Because.',
    payload,
    state: 'pending',
  })

  it('adds a new block and marks the suggestion accepted; a second accept does nothing', async () => {
    const s = draft('new-block', { title: 'Exam revision', start: '2026-11-26T16:00:00+01:00', end: '2026-11-26T17:00:00+01:00', blockKind: 'study' })
    await put(s)
    expect(await applySuggestion(env, s.id)).toMatchObject({ ok: true })
    const [created] = await store.list('block')
    expect(created?.frontmatter).toMatchObject({ title: 'Exam revision', kind: 'study', source: 'plan', status: 'planned' })
    expect((await store.read('suggestion', s.id))?.frontmatter.state).toBe('accepted')
    expect((await applySuggestion(env, s.id)).ok).toBe(false)
    expect(await store.list('block')).toHaveLength(1)
  })

  it('refuses a time inside a fixed window and leaves the suggestion pending', async () => {
    await put({ id: ulid(), type: 'constraint', ...stampBase, label: 'Sleep', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep' })
    const s = draft('new-block', { title: 'Run', start: '2026-11-26T06:00:00+01:00', end: '2026-11-26T07:00:00+01:00' })
    await put(s)
    expect((await applySuggestion(env, s.id)).ok).toBe(false)
    expect((await store.read('suggestion', s.id))?.frontmatter.state).toBe('pending')
    expect(await store.list('block')).toHaveLength(0)
  })

  it('moves a plain block', async () => {
    const b = block({ start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T11:00:00+01:00' })
    await put(b)
    const s = draft('calendar-change', { blockId: b.id, start: '2026-11-26T15:00:00+01:00', end: '2026-11-26T16:00:00+01:00' })
    await put(s)
    expect((await applySuggestion(env, s.id)).ok).toBe(true)
    expect((await store.read('block', b.id))?.frontmatter).toMatchObject({ start: '2026-11-26T15:00:00+01:00', end: '2026-11-26T16:00:00+01:00' })
  })

  it('materialises a recurring occurrence and adds an exception when it moves to another day', async () => {
    const series = block({
      title: 'Gym',
      kind: 'training',
      start: '2026-11-20T18:00:00+01:00',
      end: '2026-11-20T19:00:00+01:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    await put(series)
    const same = draft('calendar-change', { blockId: `${series.id}@2026-11-26`, start: '2026-11-26T20:00:00+01:00', end: '2026-11-26T21:00:00+01:00' })
    const other = draft('calendar-change', { blockId: `${series.id}@2026-11-27`, start: '2026-11-28T08:00:00+01:00', end: '2026-11-28T09:00:00+01:00' })
    await put(same)
    await put(other)
    expect((await applySuggestion(env, same.id)).ok).toBe(true)
    let blocks = (await store.list('block')).map((f) => f.frontmatter)
    const instance = blocks.find((b) => b.seriesId === series.id)
    expect(instance).toMatchObject({ title: 'Gym', start: '2026-11-26T20:00:00+01:00' })
    expect(instance?.recurrence).toBeUndefined()
    expect(blocks.find((b) => b.id === series.id)?.recurrence?.exceptions).toEqual([])

    expect((await applySuggestion(env, other.id)).ok).toBe(true)
    blocks = (await store.list('block')).map((f) => f.frontmatter)
    expect(blocks.find((b) => b.id === series.id)?.recurrence?.exceptions).toEqual(['2026-11-27'])
    expect(blocks.filter((b) => b.seriesId === series.id)).toHaveLength(2)
  })

  it('adds a to-do to a registered project, else keeps it as a note', async () => {
    const withProject = createRitualsEnv({
      store,
      dataRoot: join(dir, 'data'),
      device: 'pc',
      ai,
      now: () => NOW,
      listProjects: async () => [{ id: 'p1', name: 'Website', folder: 'C:\\x' }],
      addTodo: async (p, text) => {
        todos.push({ project: p.name, text })
      },
    })
    const known = draft('todo', { project: 'website', text: 'Fix the footer' })
    const unknown = draft('todo', { project: 'Garden', text: 'Buy seeds' })
    await put(known)
    await put(unknown)
    expect((await applySuggestion(withProject, known.id)).ok).toBe(true)
    expect(todos).toEqual([{ project: 'Website', text: 'Fix the footer' }])
    expect((await applySuggestion(withProject, unknown.id)).message).toMatch(/note/)
    const [thought] = await store.list('thought')
    expect(thought?.frontmatter.date).toBe('2026-11-26')
    expect(thought?.body).toContain('To-do for Garden: Buy seeds')
  })

  it('resets a recurring task, and dismissal keeps the suggestion as feedback', async () => {
    const task: RecurringTask = { id: ulid(), type: 'recurring-task', ...stampBase, title: 'Water plants', interval: { unit: 'days', n: 3 }, lastReset: '2026-11-20T10:00:00+01:00' }
    await put(task)
    const reset = draft('recurring-reset', { taskId: task.id })
    const other = draft('todo', { project: 'x', text: 'y' })
    await put(reset)
    await put(other)
    expect((await applySuggestion(env, reset.id)).ok).toBe(true)
    expect((await store.read('recurring-task', task.id))?.frontmatter.lastReset).toBe(NOW.toISOString())
    await dismissSuggestion(env, other.id)
    expect((await store.read('suggestion', other.id))?.frontmatter.state).toBe('dismissed')
    expect(await store.list('block')).toHaveLength(0)
  })
})

describe('mode, marks and celebration', () => {
  it('is morning on the first run and opens once per day', async () => {
    const first = await ritualModeFor(env)
    expect(first).toMatchObject({ mode: 'morning', gapDays: 0, today: '2026-11-26', openToday: true })
    await markRitual(env, 'shown')
    expect((await ritualModeFor(env)).openToday).toBe(false)
  })

  it('does not open before 04:00', async () => {
    const early = { ...env, now: () => new Date('2026-11-26T01:30:00Z') }
    expect((await ritualModeFor(early)).openToday).toBe(false)
  })

  it('switches to catch-up after two or more days away and counts consistency without streaks', async () => {
    await writeFile(env.stateFile, '').catch(() => undefined)
    await markRitual({ ...env, now: () => new Date('2026-11-20T08:00:00Z') }, 'ritual')
    await markRitual({ ...env, now: () => new Date('2026-11-22T08:00:00Z') }, 'ritual')
    const mode = await ritualModeFor(env)
    expect(mode).toMatchObject({ mode: 'catch-up', gapDays: 4, celebrate: false })
    expect(mode.consistency).toEqual({ kept: 3, windowDays: 14 })
  })

  it('never celebrates twice in a row of days', async () => {
    await markRitual(env, 'celebrated')
    expect((await ritualModeFor(env)).celebrate).toBe(false)
  })
})

describe('catch-up', () => {
  async function missedFixture(): Promise<{ alive: Block; dead: Block; series: Block }> {
    const goal: Goal = { id: ulid(), type: 'goal', ...stampBase, title: 'Marathon', colour: 'goal-2', goalType: 'athletic', startDate: '2026-01-01', targetDate: '2027-04-01' }
    const old: Goal = { id: ulid(), type: 'goal', ...stampBase, title: 'Old course', colour: 'goal-3', goalType: 'study', startDate: '2026-01-01', targetDate: '2026-06-01' }
    await put(goal)
    await put(old)
    const alive = block({ title: 'Long run', kind: 'training', goal: goal.id, start: '2026-11-22T17:00:00+01:00', end: '2026-11-22T18:00:00+01:00' })
    const dead = block({ title: 'Old reading', goal: old.id, start: '2026-11-22T09:00:00+01:00', end: '2026-11-22T10:00:00+01:00' })
    const series = block({ title: 'Gym', kind: 'training', start: '2026-11-23T18:00:00+01:00', end: '2026-11-23T19:00:00+01:00', recurrence: { freq: 'daily', interval: 1, exceptions: [] } })
    await put(alive)
    await put(dead)
    await put(series)
    await markRitual({ ...env, now: () => new Date('2026-11-21T08:00:00Z') }, 'ritual')
    return { alive, dead, series }
  }

  it('fresh start archives everything as missed and asks the model nothing', async () => {
    const { alive, dead, series } = await missedFixture()
    const result = await catchUp(env, 'fresh', 'I was travelling.')
    expect(result.suggested).toBe(0)
    expect(result.marked).toBeGreaterThanOrEqual(2)
    expect((await store.read('block', alive.id))?.frontmatter.status).toBe('missed')
    expect((await store.read('block', dead.id))?.frontmatter.status).toBe('missed')
    const instances = (await store.list('block')).filter((f) => f.frontmatter.seriesId === series.id)
    expect(instances.length).toBeGreaterThan(0)
    expect(instances.every((f) => f.frontmatter.status === 'missed')).toBe(true)
    expect(ai.requests).toHaveLength(0)

    const [note] = await store.list('review', { where: { kind: 'catchup' } })
    expect(note?.body).toBe('I was travelling.')
    expect(note?.frontmatter.private).toBe(true)
    expect((await loadState(env.stateFile)).ritualDates).toContain('2026-11-26')
    // Nothing is left to show as missed afterwards.
    expect((await catchUp(env, 'fresh')).marked).toBe(0)
  })

  it('lighter re-plan archives the rest and asks the local model for suggestions about live goals only', async () => {
    const { alive, dead } = await missedFixture()
    ai.output = JSON.stringify({ suggestions: [{ kind: 'new-block', reason: 'Your long run slipped.', title: 'Long run', start: '2026-11-27T17:00', end: '2026-11-27T18:00' }] })
    const result = await catchUp(env, 'lighter')
    expect(result.suggested).toBe(1)
    const request = ai.requests.find((r) => r.task === 'thoughts-to-suggestions')
    const text = request?.input.map((p) => p.text).join('\n') ?? ''
    expect(text).toContain(alive.id)
    expect(text).not.toContain(dead.id)
    expect((await store.read('block', dead.id))?.frontmatter.status).toBe('missed')
    expect((await store.list('suggestion'))[0]?.frontmatter.state).toBe('pending')
  })
})

describe('weekly', () => {
  it('sums planned and done minutes per goal and lists what kept slipping', async () => {
    const goal: Goal = { id: ulid(), type: 'goal', ...stampBase, title: 'Thesis', colour: 'goal-4', goalType: 'study', startDate: '2026-01-01' }
    await put(goal)
    await put(block({ goal: goal.id, status: 'done', start: '2026-11-23T09:00:00+01:00', end: '2026-11-23T11:00:00+01:00' }))
    await put(block({ title: 'Read paper', goal: goal.id, start: '2026-11-24T09:00:00+01:00', end: '2026-11-24T10:00:00+01:00' }))
    await put(block({ title: 'Read paper', goal: goal.id, start: '2026-11-25T09:00:00+01:00', end: '2026-11-25T10:00:00+01:00' }))
    await put(block({ title: 'Walk', start: '2026-11-25T12:00:00+01:00', end: '2026-11-25T12:30:00+01:00', status: 'done' }))
    await put(block({ title: 'Future', start: '2026-11-28T12:00:00+01:00', end: '2026-11-28T13:00:00+01:00' }))
    await put({ id: ulid(), type: 'milestone', ...stampBase, title: 'Exam', date: '2026-12-10', goal: goal.id })
    await markRitual(env, 'ritual')
    const week = await weeklyData(env, '2026-11-23')
    expect(week.weekEnd).toBe('2026-11-29')
    expect(week.goals[0]).toMatchObject({ title: 'Thesis', colour: 'goal-4', plannedMinutes: 240, doneMinutes: 120 })
    expect(week.goals[1]).toMatchObject({ title: 'No goal', plannedMinutes: 30, doneMinutes: 30 })
    expect(week.totalPlannedMinutes).toBe(270)
    expect(week.slipped).toEqual([{ title: 'Read paper', missed: 2, goal: 'Thesis' }])
    expect(week.consistency.windowDays).toBe(7)
    expect(week.milestones).toEqual([{ title: 'Exam', date: '2026-12-10', goal: 'Thesis' }])
  })

  it('is calm when the week is empty', async () => {
    const week = await weeklyData(env, '2026-11-02')
    expect(week).toMatchObject({ goals: [], totalPlannedMinutes: 0, slipped: [] })
  })
})

describe('state file', () => {
  it('survives garbage', async () => {
    await mkdir(join(dir, 'data', 'alessandro'), { recursive: true })
    await writeFile(env.stateFile, '{not json')
    expect(await loadState(env.stateFile)).toEqual({ ritualDates: [] })
    await markRitual(env, 'ritual')
    expect(JSON.parse(await readFile(env.stateFile, 'utf8')).ritualDates).toEqual(['2026-11-26'])
  })
})

describe('task blocks (FR-ORA-19)', () => {
  const task = (): RecurringTask => ({ id: ulid(), type: 'recurring-task', ...stampBase, title: 'Water plants', interval: { unit: 'days', n: 3 }, lastReset: '2026-11-20T10:00:00+01:00' })

  it('resets the task to the block end when a linked block is marked done', async () => {
    const t = task()
    await put(t)
    const b = block({ title: 'Water plants', start: '2026-11-25T18:00:00+01:00', end: '2026-11-25T18:30:00+01:00', taskId: t.id })
    await put(b)
    await patchBlock(env, b.id, { status: 'done' })
    expect((await store.read('recurring-task', t.id))?.frontmatter.lastReset).toBe('2026-11-25T18:30:00+01:00')
  })

  it('leaves the task alone for skipped blocks, unlinked blocks and older ends', async () => {
    const t = { ...task(), lastReset: '2026-11-26T08:00:00+01:00' }
    await put(t)
    const linked = block({ end: '2026-11-25T18:30:00+01:00', taskId: t.id })
    const skipped = block({ taskId: t.id })
    const plain = block({})
    for (const b of [linked, skipped, plain]) await put(b)
    await patchBlock(env, skipped.id, { status: 'skipped' })
    await patchBlock(env, plain.id, { status: 'done' })
    await patchBlock(env, linked.id, { status: 'done' })
    expect((await store.read('recurring-task', t.id))?.frontmatter.lastReset).toBe('2026-11-26T08:00:00+01:00')
  })
})
