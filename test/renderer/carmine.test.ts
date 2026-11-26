import { describe, expect, it } from 'vitest'
import { barAxis, fillWeeks, labelIndices, niceAxis, scaleLinear, shortDate, weekLabel } from '../../src/renderer/carmine/chartMath'
import {
  blockAsDone,
  buildLiftingWorkout,
  buildRunningWorkout,
  bumpKg,
  expandQuickFill,
  exercisesFromSets,
  formatDuration,
  lastSessionWithTitle,
  lastSetsFor,
  liftingSummary,
  parseCarmineRoute,
  parseDecimal,
  parseDuration,
  repeatSet,
  runningSummary,
  singleRun,
  splitTotals,
  suggestionText,
  workoutSummary,
  type EntityMeta,
  type SetDraft,
} from '../../src/renderer/carmine/model'
import { goalDistanceKm, goalTarget, maxPerDay } from '../../src/renderer/carmine/progress'
import { workoutSchema, type Block, type Goal, type Workout } from '../../src/shared/types'

const ID = '01HZZZZZZZZZZZZZZZZZZZZZZZ'
const META: EntityMeta = { id: ID, now: '2026-11-26T10:00:00Z', device: 'test' }
const set = (reps: string, kg: string, extra: Partial<SetDraft> = {}): SetDraft => ({ reps, kg, rpe: '', warmup: false, ...extra })

function lifting(title: string, start: string, sets: Workout['sets']): Workout {
  return { id: ID, type: 'workout', created: start, updated: start, device: 'd', sport: 'lifting', title, start, sets, splits: [], private: true }
}

describe('parseCarmineRoute', () => {
  it('reads sub-routes and falls back to the log', () => {
    expect(parseCarmineRoute('#carmine')).toEqual({ view: 'log' })
    expect(parseCarmineRoute('#carmine/log')).toEqual({ view: 'log' })
    expect(parseCarmineRoute('#carmine/log/abc')).toEqual({ view: 'log', workoutId: 'abc' })
    expect(parseCarmineRoute('#carmine/new/lifting')).toEqual({ view: 'new-lifting' })
    expect(parseCarmineRoute('#carmine/new/running')).toEqual({ view: 'new-running' })
    expect(parseCarmineRoute('#carmine/new/swim')).toEqual({ view: 'log' })
    expect(parseCarmineRoute('#carmine/running')).toEqual({ view: 'running' })
    expect(parseCarmineRoute('#carmine/exercise/Bench%20press')).toEqual({ view: 'exercise', exercise: 'Bench press' })
    expect(parseCarmineRoute('#carmine/exercise/')).toEqual({ view: 'exercise', exercise: '' })
    expect(parseCarmineRoute('#carmine/exercise/100%')).toEqual({ view: 'exercise', exercise: '100%' })
  })
})

describe('time parsing', () => {
  it('parses mm:ss and h:mm:ss', () => {
    expect(parseDuration('52:30')).toBe(3150)
    expect(parseDuration(' 4:30 ')).toBe(270)
    expect(parseDuration('1:05:30')).toBe(3930)
    expect(parseDuration('90:00')).toBe(5400)
  })
  it('rejects anything else', () => {
    for (const bad of ['', '45', '4:3', '4:60', '1:60:00', '1:05:60', 'a:bc', '0:00', '1:2:3:4', '-4:30', '4.5']) {
      expect(parseDuration(bad), bad).toBeNull()
    }
  })
  it('formats back', () => {
    expect(formatDuration(3150)).toBe('52:30')
    expect(formatDuration(3930)).toBe('1:05:30')
    expect(formatDuration(59.6)).toBe('1:00')
    expect(parseDuration(formatDuration(5025))).toBe(5025)
  })
  it('parses decimals with a comma', () => {
    expect(parseDecimal('82,5')).toBe(82.5)
    expect(parseDecimal('.5')).toBe(0.5)
    expect(parseDecimal('')).toBeNull()
    expect(parseDecimal('12kg')).toBeNull()
  })
  it('bumps kg without float noise or going below zero', () => {
    expect(bumpKg('80', 2.5)).toBe('82.5')
    expect(bumpKg('', 2.5)).toBe('2.5')
    expect(bumpKg('0,1', 0.2)).toBe('0.3')
    expect(bumpKg('1', -2.5)).toBe('0')
  })
})

describe('running quick fill', () => {
  it('expands N x distance @ pace', () => {
    const rows = expandQuickFill(5, 1, '4:30')
    expect(rows).toHaveLength(5)
    expect(rows?.[0]).toEqual({ distance: '1', time: '4:30', hr: '', kind: 'steady' })
  })
  it('scales time with distance', () => {
    expect(expandQuickFill(2, 0.4, '4:00')?.[0]?.time).toBe('1:36')
  })
  it('rejects bad input', () => {
    expect(expandQuickFill(0, 1, '4:30')).toBeNull()
    expect(expandQuickFill(2.5, 1, '4:30')).toBeNull()
    expect(expandQuickFill(3, 0, '4:30')).toBeNull()
    expect(expandQuickFill(3, 1, 'fast')).toBeNull()
  })
  it('fills a single run', () => {
    expect(singleRun(10.2, '52:30')).toEqual([{ distance: '10.2', time: '52:30', hr: '', kind: 'steady' }])
    expect(singleRun(10, '52')).toBeNull()
  })
  it('totals only usable rows', () => {
    const totals = splitTotals([
      { distance: '1', time: '4:30', hr: '', kind: 'steady' },
      { distance: '1', time: '4:10', hr: '', kind: 'steady' },
      { distance: '', time: '', hr: '', kind: 'steady' },
      { distance: '2', time: 'x', hr: '', kind: 'steady' },
    ])
    expect(totals.distanceKm).toBe(2)
    expect(totals.durationSec).toBe(520)
    expect(totals.paceSec).toBe(260)
    expect(splitTotals([]).paceSec).toBeNull()
  })
})

describe('summaries', () => {
  it('summarises lifting without warm-ups', () => {
    const sets = [
      { exercise: 'Squat', reps: 5, weightKg: 100 },
      { exercise: 'Squat', reps: 5, weightKg: 100 },
      { exercise: 'squat', reps: 5, weightKg: 40, warmup: true },
      { exercise: 'Bench', reps: 8, weightKg: 60 },
    ]
    expect(liftingSummary(sets)).toBe('2 exercises, 3 sets, 1,480 kg')
    expect(liftingSummary(sets.slice(0, 1))).toBe('1 exercise, 1 set, 500 kg')
  })
  it('summarises running', () => {
    expect(runningSummary([{ distanceKm: 10.2, durationSec: 3150 }])).toBe('10.2 km, 52:30, 5:09 /km')
    expect(runningSummary([])).toBe('No splits')
  })
  it('dispatches on sport', () => {
    const w = { ...lifting('Other', '2026-11-26T10:00:00Z', []), sport: 'other' as const, durationMin: 45 }
    expect(workoutSummary(w)).toBe('45 min')
  })
})

describe('lifting drafts', () => {
  it('repeats a set right after itself', () => {
    const sets = [set('5', '100'), set('5', '102.5')]
    const next = repeatSet(sets, 0)
    expect(next.map((s) => s.kg)).toEqual(['100', '100', '102.5'])
    expect(next[1]).not.toBe(next[0])
    expect(repeatSet([], 0)).toHaveLength(1)
  })
  it('groups sets by exercise in first-seen order', () => {
    let n = 0
    const rows = exercisesFromSets(
      [
        { exercise: 'Squat', reps: 5, weightKg: 100 },
        { exercise: 'Bench', reps: 8, weightKg: 60, rpe: 8 },
        { exercise: 'squat', reps: 5, weightKg: 105, warmup: true },
      ],
      () => `k${(n += 1)}`,
    )
    expect(rows.map((r) => [r.key, r.name, r.sets.length])).toEqual([
      ['k1', 'Squat', 2],
      ['k2', 'Bench', 1],
    ])
    expect(rows[1]?.sets[0]).toEqual({ reps: '8', kg: '60', rpe: '8', warmup: false })
    expect(rows[0]?.sets[1]?.warmup).toBe(true)
  })
  it('finds the latest session with the same title', () => {
    const a = { ...lifting('Push', '2026-11-01T10:00:00Z', [{ exercise: 'Bench', reps: 5, weightKg: 60 }]), id: 'a' }
    const b = { ...lifting('push ', '2026-11-20T10:00:00Z', [{ exercise: 'Bench', reps: 5, weightKg: 65 }]), id: 'b' }
    expect(lastSessionWithTitle([a, b], 'Push')?.id).toBe('b')
    expect(lastSessionWithTitle([a, b], 'Pull')).toBeUndefined()
    expect(lastSessionWithTitle([a, b], '')).toBeUndefined()
    expect(lastSetsFor([a, b], 'BENCH')).toEqual([{ exercise: 'Bench', reps: 5, weightKg: 65 }])
  })
  it('words the next-set hint quietly', () => {
    expect(suggestionText([{ exercise: 'Bench', reps: 5, weightKg: 80 }])).toBe('Try 5 × 82.5 kg')
    expect(suggestionText([])).toBeNull()
  })
})

describe('form to Workout', () => {
  const head = { title: 'Push', start: '2026-11-26T18:30', blockId: '', goal: '' }

  it('maps a lifting form and validates with the schema', () => {
    const result = buildLiftingWorkout(
      {
        ...head,
        goal: 'goal-id',
        exercises: [
          { key: 'a', name: ' Bench press ', sets: [set('5', '60', { warmup: true }), set('5', '82,5', { rpe: '8' }), set('', '')] },
          { key: 'b', name: '', sets: [set('', '')] },
          { key: 'c', name: 'Pull-up', sets: [set('8', '')] },
        ],
      },
      META,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(workoutSchema.safeParse(result.workout).success).toBe(true)
    expect(result.workout.sets).toEqual([
      { exercise: 'Bench press', reps: 5, weightKg: 60, warmup: true },
      { exercise: 'Bench press', reps: 5, weightKg: 82.5, rpe: 8 },
      { exercise: 'Pull-up', reps: 8, weightKg: 0 },
    ])
    expect(result.workout.private).toBe(true)
    expect(result.workout.goal).toBe('goal-id')
    expect(result.workout.blockId).toBeUndefined()
    expect(result.workout.start).toMatch(/^2026-11-26T\d\d:30:00Z$/)
  })

  it('reports every problem in a lifting form', () => {
    const result = buildLiftingWorkout(
      {
        title: ' ',
        start: 'nope',
        blockId: '',
        goal: '',
        exercises: [{ key: 'a', name: 'Squat', sets: [set('0', '100'), set('5', '-1'), set('5', '100', { rpe: '11' })] }, { key: 'b', name: '', sets: [set('5', '50')] }],
      },
      META,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(6)
  })

  it('needs at least one set', () => {
    const result = buildLiftingWorkout({ ...head, exercises: [{ key: 'a', name: '', sets: [set('', '')] }] }, META)
    expect(result).toEqual({ ok: false, errors: ['Add at least one set.'] })
  })

  it('links a real block', () => {
    const result = buildLiftingWorkout(
      { ...head, blockId: '01HYYYYYYYYYYYYYYYYYYYYYYY', exercises: [{ key: 'a', name: 'Squat', sets: [set('5', '100')] }] },
      META,
    )
    expect(result.ok && result.workout.blockId).toBe('01HYYYYYYYYYYYYYYYYYYYYYYY')
  })

  it('maps a running form', () => {
    const result = buildRunningWorkout(
      {
        ...head,
        title: 'Intervals',
        splits: [
          { distance: '2', time: '10:00', hr: '', kind: 'warmup' },
          { distance: '1', time: '4:10', hr: '171', kind: 'work' },
          { distance: '', time: '', hr: '', kind: 'steady' },
        ],
      },
      META,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.workout.splits).toEqual([
      { distanceKm: 2, durationSec: 600, kind: 'warmup' },
      { distanceKm: 1, durationSec: 250, avgHeartRate: 171, kind: 'work' },
    ])
    expect(result.workout.sport).toBe('running')
  })

  it('rejects bad splits', () => {
    const result = buildRunningWorkout(
      {
        ...head,
        splits: [
          { distance: '0', time: '4:30', hr: '', kind: 'steady' },
          { distance: '1', time: '4.5', hr: '', kind: 'steady' },
          { distance: '1', time: '4:30', hr: '150.5', kind: 'steady' },
        ],
      },
      META,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors).toHaveLength(3)
    expect(buildRunningWorkout({ ...head, splits: [] }, META)).toEqual({ ok: false, errors: ['Add at least one split.'] })
  })
})

describe('blockAsDone', () => {
  const block: Block = {
    id: '01HXXXXXXXXXXXXXXXXXXXXXXX',
    type: 'block',
    created: '2026-11-01T08:00:00Z',
    updated: '2026-11-01T08:00:00Z',
    device: 'd',
    title: 'Legs',
    start: '2026-11-26T17:00:00Z',
    end: '2026-11-26T18:00:00Z',
    kind: 'training',
    outdoor: false,
    source: 'manual',
    status: 'planned',
    goal: 'g1',
  }
  it('keeps every field but the status of a real block', () => {
    const done = blockAsDone(block, 'NEW', '2026-11-26T19:00:00Z')
    expect(done).toEqual({ ...block, status: 'done', updated: '2026-11-26T19:00:00Z' })
  })
  it('materialises a recurring occurrence as its own block', () => {
    const occurrence: Block = { ...block, id: `${block.id}@2026-11-26`, seriesId: block.id }
    const done = blockAsDone(occurrence, '01HWWWWWWWWWWWWWWWWWWWWWWW', '2026-11-26T19:00:00Z')
    expect(done.id).toBe('01HWWWWWWWWWWWWWWWWWWWWWWW')
    expect(done.seriesId).toBe(block.id)
    expect(done.status).toBe('done')
    expect(done.recurrence).toBeUndefined()
  })
})

describe('chart scale math', () => {
  it('maps linearly and handles a flat domain', () => {
    const s = scaleLinear(0, 10, 100, 0)
    expect(s(0)).toBe(100)
    expect(s(5)).toBe(50)
    expect(scaleLinear(3, 3, 0, 10)(3)).toBe(5)
  })
  it('picks round ticks that cover the data and stop one step past it', () => {
    const a = niceAxis(97, 118)
    expect(a.ticks).toEqual([90, 100, 110, 120])
    expect(a.min).toBeLessThanOrEqual(97)
    expect(a.max).toBeGreaterThanOrEqual(118)
    expect(a.max - 118).toBeLessThan(10)
    const b = niceAxis(80, 80)
    expect(b.min).toBeLessThan(80)
    expect(b.max).toBeGreaterThan(80)
    expect(niceAxis(0.2, 0.9).ticks).toEqual([0.2, 0.4, 0.6, 0.8, 1])
  })
  it('bars start at zero', () => {
    const a = barAxis(6450)
    expect(a.min).toBe(0)
    expect(a.max).toBeGreaterThanOrEqual(6450)
    expect(a.max).toBeLessThanOrEqual(8000)
    expect(barAxis(0).ticks.length).toBeGreaterThan(1)
  })
  it('thins labels but keeps both ends', () => {
    expect(labelIndices(3, 5)).toEqual([0, 1, 2])
    const many = labelIndices(30, 5)
    expect(many).toHaveLength(5)
    expect(many[0]).toBe(0)
    expect(many[4]).toBe(29)
    expect(labelIndices(0, 5)).toEqual([])
  })
  it('fills empty weeks across the year boundary', () => {
    const entries = [
      { isoYear: 2025, isoWeek: 51, v: 1 },
      { isoYear: 2026, isoWeek: 2, v: 2 },
    ]
    const filled = fillWeeks(entries, (w) => ({ ...w, v: 0 }))
    expect(filled.map((w) => `${w.isoYear}-${w.isoWeek}:${w.v}`)).toEqual(['2025-51:1', '2025-52:0', '2026-1:0', '2026-2:2'])
    expect(fillWeeks(entries, (w) => ({ ...w, v: 0 }), 2)).toHaveLength(2)
    expect(fillWeeks([], (w) => ({ ...w, v: 0 }))).toEqual([])
  })
  it('labels dates and weeks', () => {
    expect(shortDate('2026-11-26')).toBe('26 Nov')
    expect(weekLabel({ isoYear: 2026, isoWeek: 7 })).toBe('W7')
  })
})

describe('progress helpers', () => {
  const goal = (title: string, value: Goal['targetValue']): Goal => ({
    id: ID,
    type: 'goal',
    created: '2026-11-01T08:00:00Z',
    updated: '2026-11-01T08:00:00Z',
    device: 'd',
    title,
    colour: 'goal-1',
    goalType: 'athletic',
    startDate: '2026-11-01',
    ...(value ? { targetValue: value } : {}),
  })
  it('reads the race distance from a goal title', () => {
    expect(goalDistanceKm('Half marathon under 1:45')).toBe(21.0975)
    expect(goalDistanceKm('5k in 25:00')).toBe(5)
    expect(goalDistanceKm('10 km race')).toBe(10)
    expect(goalDistanceKm('Get fitter')).toBeNull()
  })
  it('compares the best effort with the target', () => {
    const efforts = { 5: { distanceKm: 5 as const, durationSec: 1500, date: '2026-11-20', workoutId: 'w' } }
    expect(goalTarget([goal('5k', { kind: 'time', value: '24:00' })], efforts)).toEqual({
      title: '5k',
      distanceKm: 5,
      targetSec: 1440,
      bestSec: 1500,
    })
    expect(goalTarget([goal('10k', { kind: 'time', value: '50:00' })], efforts)?.bestSec).toBeNull()
    expect(goalTarget([goal('5k', undefined)], efforts)).toBeNull()
    expect(goalTarget([goal('5k', { kind: 'time', value: 1500 })], efforts)).toBeNull()
  })
  it('keeps the highest value per day', () => {
    const rows = maxPerDay(
      [
        { date: '2026-11-02', v: 1 },
        { date: '2026-11-01', v: 5 },
        { date: '2026-11-02', v: 3 },
      ],
      (r) => r.v,
    )
    expect(rows).toEqual([
      { date: '2026-11-01', v: 5 },
      { date: '2026-11-02', v: 3 },
    ])
  })
})
