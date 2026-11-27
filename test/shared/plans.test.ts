import { describe, expect, it } from 'vitest'
import {
  EMPTY_PREFS,
  GRADES,
  baselineWeeklyKm,
  capToExam,
  distanceFromTitle,
  extractJson,
  freeSlots,
  instantAt,
  isDue,
  newCardState,
  parsePrefs,
  parseQuizCards,
  parseStudyDrafts,
  parseTargetSeconds,
  parseTrainingWeeks,
  parseVideoPicks,
  placeSessions,
  predictAsOf,
  predictFromEfforts,
  repairProgression,
  review,
  riegel,
  spacedRevision,
  validateProgression,
  validateStudySessions,
  validateVideoUrl,
  weekDistance,
  weeklyList,
  type Slot,
  type TrainingWeek,
} from '../../src/shared/plans'
import type { Constraint, Workout } from '../../src/shared/types'

const base = { created: '2026-11-01T00:00:00+01:00', updated: '2026-11-01T00:00:00+01:00', device: 'pc' }
const sleep: Constraint = { ...base, id: 'c1', type: 'constraint', label: 'Sleep', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep' }

const query = (over: Partial<Parameters<typeof freeSlots>[0]> = {}): Parameters<typeof freeSlots>[0] => ({
  from: '2026-12-01',
  to: '2026-12-01',
  blocks: [],
  constraints: [],
  prefs: EMPTY_PREFS,
  kind: 'study',
  dayStart: '00:00',
  dayEnd: '23:59',
  ...over,
})

describe('free slots', () => {
  it('an all-day block over two days leaves no free slot on them; a free one leaves them free', () => {
    const away = { start: '2026-12-01T00:00:00+01:00', end: '2026-12-03T00:00:00+01:00', status: 'planned' as const }
    const q = { from: '2026-12-01', to: '2026-12-03', dayStart: '07:00', dayEnd: '22:00' }
    const blocked = freeSlots(query({ ...q, blocks: [away] }))
    expect(blocked.map((s) => s.start.slice(0, 10))).toEqual(['2026-12-03'])
    const free = freeSlots(query({ ...q, blocks: [{ ...away, free: true }] }))
    expect(free.map((s) => s.start.slice(0, 10))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })

  it('gives the whole planning day when nothing is busy', () => {
    const [slot] = freeSlots(query({ dayStart: '07:00', dayEnd: '22:00' }))
    expect(slot?.minutes).toBe(15 * 60)
    expect(slot?.start).toBe('2026-12-01T07:00+01:00')
  })

  it('a constraint wrapping past midnight blocks the morning of the next day', () => {
    const slots = freeSlots(query({ constraints: [sleep] }))
    expect(slots).toHaveLength(1)
    expect(slots[0]?.start).toBe('2026-12-01T07:00+01:00')
    expect(slots[0]?.end).toBe('2026-12-01T23:00+01:00')
  })

  it('subtracts blocks, keeps a buffer, ignores cancelled ones and drops short gaps', () => {
    const blocks = [
      { start: '2026-12-01T09:00+01:00', end: '2026-12-01T10:00+01:00', status: 'planned' as const },
      { start: '2026-12-01T10:20+01:00', end: '2026-12-01T11:00+01:00', status: 'planned' as const },
      { start: '2026-12-01T14:00+01:00', end: '2026-12-01T15:00+01:00', status: 'cancelled' as const },
    ]
    const slots = freeSlots(query({ dayStart: '08:00', dayEnd: '12:00', blocks, bufferMin: 10 }))
    // 08:00-08:50 (50 min) is kept; 10:10-10:10 is gone; 11:10-12:00 (50 min) is kept.
    expect(slots.map((s) => [s.start.slice(11, 16), s.end.slice(11, 16)])).toEqual([
      ['08:00', '08:50'],
      ['11:10', '12:00'],
    ])
  })

  it('is correct on the 25-hour and 23-hour days', () => {
    expect(freeSlots(query({ from: '2026-10-25', to: '2026-10-25' }))[0]?.minutes).toBe(25 * 60 - 1)
    expect(freeSlots(query({ from: '2027-03-28', to: '2027-03-28' }))[0]?.minutes).toBe(23 * 60 - 1)
  })

  it('applies learned preferences: no start before 08:00, avoided weekdays', () => {
    const prefs = parsePrefs({ noStartBefore: { training: '08:00' }, avoidWeekdays: { training: [3] } })
    const slots = freeSlots(query({ from: '2026-12-01', to: '2026-12-03', kind: 'training', prefs, dayStart: '06:00', dayEnd: '12:00' }))
    expect(slots.map((s) => s.start.slice(0, 16))).toEqual(['2026-12-01T08:00', '2026-12-03T08:00'])
    // 2 December 2026 is a Wednesday (weekday 3) and is skipped.
    expect(slots.some((s) => s.start.startsWith('2026-12-02'))).toBe(false)
    // The study kind is not affected by a training preference.
    expect(freeSlots(query({ prefs, dayStart: '06:00', dayEnd: '12:00' }))[0]?.start).toBe('2026-12-01T06:00+01:00')
  })

  it('never offers time before notBeforeMs', () => {
    const notBeforeMs = instantAt('2026-12-01', 10 * 60 + 15)
    const [slot] = freeSlots(query({ dayStart: '08:00', dayEnd: '12:00', notBeforeMs }))
    expect(slot?.start).toBe('2026-12-01T10:15+01:00')
  })

  it('parsePrefs drops malformed values', () => {
    expect(parsePrefs({ noStartBefore: { training: '25:99', study: '09:00' }, avoidWeekdays: { study: [1, 9, 'x'] } })).toEqual({
      noStartBefore: { study: '09:00' },
      noEndAfter: {},
      avoidWeekdays: { study: [1] },
    })
    expect(parsePrefs('nonsense')).toEqual(EMPTY_PREFS)
  })
})

const slot = (date: string, from: string, to: string): Slot => {
  const startMs = instantAt(date, Number(from.slice(0, 2)) * 60 + Number(from.slice(3)))
  const endMs = instantAt(date, Number(to.slice(0, 2)) * 60 + Number(to.slice(3)))
  return { start: `${date}T${from}+01:00`, end: `${date}T${to}+01:00`, startMs, endMs, minutes: (endMs - startMs) / 60_000 }
}

describe('study plan validation', () => {
  const slots = [slot('2026-12-01', '09:00', '12:00'), slot('2026-12-02', '09:00', '12:00'), slot('2026-12-10', '09:00', '12:00')]
  const bounds = { slots, examDate: '2026-12-10', maxTotalMinutes: 600 }
  const draft = (start: string, end: string) => ({ start: `${start}+01:00`, end: `${end}+01:00`, title: 'Chapter' })

  it('accepts sessions inside free slots before the exam', () => {
    const r = validateStudySessions([draft('2026-12-01T09:00', '2026-12-01T10:30')], bounds)
    expect(r.accepted).toHaveLength(1)
    expect(r.remaining.some((s) => s.start.startsWith('2026-12-01T10:30'))).toBe(true)
  })

  it('rejects out-of-slot, exam-day, too-long, overlapping and over-limit sessions', () => {
    const r = validateStudySessions(
      [
        draft('2026-12-01T12:00', '2026-12-01T13:00'),
        draft('2026-12-10T09:00', '2026-12-10T10:00'),
        draft('2026-12-02T09:00', '2026-12-02T09:10'),
        draft('2026-12-01T09:00', '2026-12-01T10:00'),
        draft('2026-12-01T09:30', '2026-12-01T10:30'),
      ],
      bounds,
    )
    expect(r.accepted).toHaveLength(1)
    expect(r.rejected.map((x) => x.reason).sort()).toEqual(['after the exam', 'outside free time', 'outside free time', 'too short'].sort())
    const capped = validateStudySessions([draft('2026-12-01T09:00', '2026-12-01T11:00'), draft('2026-12-02T09:00', '2026-12-02T11:00')], { ...bounds, maxTotalMinutes: 150 })
    expect(capped.accepted).toHaveLength(1)
    expect(capped.rejected[0]?.reason).toBe('over the total limit')
    const long = validateStudySessions([draft('2026-12-01T09:00', '2026-12-01T12:00')], { ...bounds, maxMinutes: 120 })
    expect(long.rejected[0]?.reason).toBe('too long')
  })

  it('adds spaced revision before the exam, one per day, never on or after it', () => {
    const many = ['2026-11-26', '2026-12-03', '2026-12-07', '2026-12-09'].map((d) => slot(d, '17:00', '19:00'))
    const r = spacedRevision({ examDate: '2026-12-10', fromDate: '2026-11-26', slots: many })
    expect(r.drafts.map((d) => d.start.slice(0, 10))).toEqual(['2026-11-26', '2026-12-03', '2026-12-07', '2026-12-09'])
    expect(r.drafts.every((d) => d.revision === true && d.start < '2026-12-10')).toBe(true)
  })

  it('parses the model output defensively', () => {
    const out = 'Sure!\n```json\n{"sessions":[{"title":"A","start":"2026-12-01T09:00","end":"2026-12-01T10:00","pages":"1-10"},{"title":"bad"},7,{"title":"B","start":"nope","end":"x"}],}\n```'
    const drafts = parseStudyDrafts(out)
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ title: 'A', start: '2026-12-01T09:00+01:00', pages: '1-10' })
    expect(parseStudyDrafts('no json at all')).toEqual([])
  })
})

const week = (weekStart: string, km: number[]): TrainingWeek => ({
  weekStart,
  sessions: km.map((distanceKm, i) => ({ day: `${weekStart.slice(0, 8)}${String(Number(weekStart.slice(8)) + i).padStart(2, '0')}`, type: 'easy' as const, distanceKm, durationMin: Math.round(distanceKm * 6) })),
})

describe('training progression', () => {
  const ctx = { baselineKm: 20, today: '2026-11-30', raceDate: '2027-02-01' }

  it('accepts growth up to 10 %, a taper and a rest day', () => {
    const weeks = [week('2026-11-30', [8, 8, 6]), week('2026-12-07', [8, 8, 6]), week('2026-12-14', [8, 8, 8]), week('2026-12-21', [6, 6, 6])]
    expect(validateProgression(weeks, ctx)).toEqual([])
  })

  it('rejects a jump of more than 10 %', () => {
    const problems = validateProgression([week('2026-11-30', [8, 8, 6]), week('2026-12-07', [12, 8, 6])], ctx)
    expect(problems.join(' ')).toMatch(/week 2.*10 %/)
  })

  it('rejects a plan without taper and a week without a rest day', () => {
    const noTaper = [week('2026-11-30', [8, 8, 6]), week('2026-12-07', [8, 8, 8]), week('2026-12-14', [8, 8, 8]), week('2026-12-21', [8, 8, 8])]
    expect(validateProgression(noTaper, ctx).join(' ')).toMatch(/taper/)
    expect(validateProgression([week('2026-11-30', [3, 3, 3, 3, 3, 3, 3])], { ...ctx, baselineKm: 30 }).join(' ')).toMatch(/rest day/)
  })

  it('rejects sessions in the past and on or after the race', () => {
    const early = week('2026-11-23', [8])
    const late = week('2027-02-01', [8])
    const problems = validateProgression([early, late], ctx).join(' ')
    expect(problems).toMatch(/in the past/)
    expect(problems).toMatch(/not before the race/)
  })

  it('repair makes any plan valid', () => {
    const wild = [week('2026-11-30', [20, 20]), week('2026-12-07', [30, 30]), week('2026-12-14', [40, 40]), week('2026-12-21', [40, 40])]
    expect(validateProgression(wild, ctx).length).toBeGreaterThan(0)
    const fixed = repairProgression(wild, ctx)
    expect(validateProgression(fixed.weeks, ctx)).toEqual([])
    expect(fixed.notes.length).toBeGreaterThan(0)
    expect(weekDistance(fixed.weeks[0]!)).toBeLessThanOrEqual(44)
  })

  it('parses weeks and drops malformed sessions', () => {
    const weeks = parseTrainingWeeks('{"weeks":[{"sessions":[{"day":"2026-12-02","type":"Easy","distanceKm":"8","durationMin":50,"time":"07:30"},{"day":"x","type":"easy","durationMin":50},{"day":"2026-12-03","type":"swim","durationMin":50}]}]}')
    expect(weeks).toHaveLength(1)
    expect(weeks[0]?.weekStart).toBe('2026-11-30')
    expect(weeks[0]?.sessions).toEqual([{ day: '2026-12-02', type: 'easy', distanceKm: 8, durationMin: 50, time: '07:30' }])
  })

  it('places sessions inside slots, one per day, and reports what did not fit', () => {
    const slots = [slot('2026-12-02', '07:00', '09:00'), slot('2026-12-03', '07:00', '07:20')]
    const weeks = [{ weekStart: '2026-11-30', sessions: [
      { day: '2026-12-02', type: 'easy' as const, distanceKm: 8, durationMin: 50, time: '07:30' },
      { day: '2026-12-03', type: 'long' as const, distanceKm: 15, durationMin: 100 },
    ] }]
    const r = placeSessions(weeks, slots, { today: '2026-11-30' })
    expect(r.placed).toHaveLength(1)
    expect(r.placed[0]?.start).toBe('2026-12-02T07:30+01:00')
    expect(r.dropped).toHaveLength(1)
  })

  it('baseline is the mean weekly running distance of the last four weeks', () => {
    const run = (start: string, km: number): Workout => ({ ...base, id: start, type: 'workout', sport: 'running', title: 'Run', start, sets: [], splits: [{ distanceKm: km, durationSec: km * 360 }], private: true })
    expect(baselineWeeklyKm([run('2026-11-20T07:00+01:00', 10), run('2026-11-10T07:00+01:00', 6), run('2026-09-01T07:00+01:00', 50)], '2026-11-30')).toBe(4)
  })
})

describe('predicted race time (Riegel)', () => {
  const run = (date: string, splits: [number, number][], kind?: 'steady' | 'work' | 'warmup'): Workout => ({
    ...base,
    id: `w-${date}`,
    type: 'workout',
    sport: 'running',
    title: 'Run',
    start: `${date}T07:00+01:00`,
    sets: [],
    splits: splits.map(([distanceKm, durationSec]) => ({ distanceKm, durationSec, ...(kind ? { kind } : {}) })),
    private: true,
  })

  it('applies T2 = T1 x (D2 / D1)^1.06', () => {
    expect(riegel(1200, 5, 10)).toBeCloseTo(1200 * Math.pow(2, 1.06), 6)
    expect(riegel(1200, 5, 5)).toBe(1200)
  })

  it('takes the best effort of the last 8 weeks, ignores efforts that are too short and older runs', () => {
    const workouts = [
      run('2026-11-20', [[5, 1500]]),
      run('2026-11-10', [[5, 1440]]),
      run('2026-11-15', [[1, 200]]),
      run('2026-08-01', [[5, 1200]]),
    ]
    const p = predictAsOf(workouts, 10, '2026-11-30')
    expect(p?.basis.durationSec).toBe(1440)
    expect(p?.seconds).toBeCloseTo(riegel(1440, 5, 10), 6)
    // Nothing long enough: a 1 km sprint says nothing about a half marathon.
    expect(predictAsOf([run('2026-11-15', [[1, 200]])], 21.0975, '2026-11-30')).toBeNull()
    expect(predictFromEfforts([], 10)).toBeNull()
  })

  it('does not treat an interval session as an even run', () => {
    const intervals = run('2026-11-20', [[2, 700], [5, 1700]], 'warmup')
    const p = predictAsOf([intervals], 10, '2026-11-30')
    // Only the fastest 5 km window (from the splits) counts, not the whole session as one effort.
    expect(p?.basis.distanceKm).toBeLessThan(7.1)
  })

  it('parses targets and distances', () => {
    expect(parseTargetSeconds('1:45:00')).toBe(6300)
    expect(parseTargetSeconds('45:30')).toBe(2730)
    expect(parseTargetSeconds(5400)).toBe(5400)
    expect(parseTargetSeconds('soon')).toBeNull()
    expect(distanceFromTitle('Vienna half marathon 2027')).toBeCloseTo(21.0975)
    expect(distanceFromTitle('Marathon')).toBeCloseTo(42.195)
    expect(distanceFromTitle('City 10k')).toBe(10)
    expect(distanceFromTitle('Get stronger')).toBeNull()
  })
})

describe('SM-2 scheduling', () => {
  it('grows 1, 6, then by the ease factor', () => {
    let c = newCardState('2026-12-01')
    const days: number[] = []
    let today = '2026-12-01'
    for (let i = 0; i < 4; i++) {
      c = review(c, GRADES.good, today)
      days.push(c.intervalDays)
      today = c.due
    }
    expect(days).toEqual([1, 6, 15, 38])
    expect(c.ease).toBe(2.5)
  })

  it('a forgotten card starts again tomorrow and loses ease, never below 1.3', () => {
    let c = newCardState('2026-12-01')
    c = review(c, GRADES.good, '2026-12-01')
    c = review(c, GRADES.good, '2026-12-02')
    const failed = review(c, GRADES.again, '2026-12-08')
    expect(failed.intervalDays).toBe(1)
    expect(failed.due).toBe('2026-12-09')
    expect(failed.ease).toBeLessThan(c.ease)
    let low = c
    for (let i = 0; i < 10; i++) low = review(low, GRADES.again, '2026-12-10')
    expect(low.ease).toBe(1.3)
    // After a failure the next success restarts at 1 day, then 6.
    expect(review(failed, GRADES.good, '2026-12-09').intervalDays).toBe(1)
  })

  it('easy raises the ease factor; hard keeps the card in the ladder', () => {
    const easy = review(newCardState('2026-12-01'), GRADES.easy, '2026-12-01')
    expect(easy.ease).toBe(2.6)
    expect(review(newCardState('2026-12-01'), GRADES.hard, '2026-12-01').ease).toBeLessThan(2.5)
  })

  it('due checks and the exam cap', () => {
    expect(isDue({ due: '2026-12-01' }, '2026-12-01')).toBe(true)
    expect(isDue({ due: '2026-12-02' }, '2026-12-01')).toBe(false)
    expect(capToExam('2026-12-20', '2026-12-10')).toBe('2026-12-09')
    expect(capToExam('2026-12-05', '2026-12-10')).toBe('2026-12-05')
  })
})

describe('video validation and parsing', () => {
  it('accepts https only', () => {
    expect(validateVideoUrl('https://www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc')
    for (const bad of ['http://example.com/v', 'javascript:alert(1)', 'ftp://example.com', 'https://user:pw@example.com/v', 'https://localhost/v', 'https://exa mple.com', '//example.com', 'https://example.com/a\nb', '', 5, null]) {
      expect(validateVideoUrl(bad), String(bad)).toBeNull()
    }
  })

  it('keeps valid picks only, no duplicates, at most max', () => {
    const out = `Here you go:\n\`\`\`json\n{"videos":[
      {"title":"A","channel":"C","url":"https://example.com/a","lengthMin":"12","why":"basics"},
      {"title":"B","channel":"C","url":"http://example.com/b","why":"insecure"},
      {"title":"C","channel":"C","url":"https://example.com/a","why":"duplicate"},
      {"title":"D","channel":"C","url":"https://example.com/d","why":"next"},
      {"title":"E","channel":"C","url":"https://example.com/e","why":"too many"}]}\n\`\`\``
    const picks = parseVideoPicks(out, 2)
    expect(picks.map((p) => p.title)).toEqual(['A', 'D'])
    expect(picks[0]?.lengthMin).toBe(12)
    expect(parseVideoPicks(out, 5, new Set(['https://example.com/d'])).map((p) => p.title)).toEqual(['A', 'E'])
  })

  it('carries unwatched videos over, drops ones with feedback', () => {
    const rows = [
      { id: 'a', week: '2026-11-23' },
      { id: 'b', week: '2026-11-23', feedback: 'watched' as const },
      { id: 'c', week: '2026-11-30' },
      { id: 'd', week: '2026-11-16', feedback: 'not-useful' as const },
    ]
    expect(weeklyList(rows, '2026-11-30').map((r) => r.id)).toEqual(['c', 'a'])
  })
})

describe('JSON extraction', () => {
  it('finds JSON in fences, chatter, with braces in strings and trailing commas', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('Sure. {"a":"x } y","b":[1,2,],} thanks')).toEqual({ a: 'x } y', b: [1, 2] })
    expect(extractJson('nothing {broken')).toBeUndefined()
    expect(extractJson(undefined)).toBeUndefined()
    expect(extractJson('note [skip] then {"ok":true}')).toEqual({ ok: true })
  })
})

describe('quiz parsing', () => {
  it('validates multiple choice, pages and duplicates', () => {
    const out = JSON.stringify({
      cards: [
        { page: 3, question: 'What is O(n log n)?', answer: 'Mergesort', choices: ['Bubble sort', 'Mergesort', 'Insertion sort'] },
        { page: 99, question: 'Open question?', answer: 'Yes' },
        { page: 2, question: 'Bad choice?', answer: 'Z', choices: ['A', 'B'] },
        { page: 2, question: 'open question?', answer: 'dup' },
        { page: 1, question: 'By index?', answer: 1, choices: ['x', 'y', 'z'] },
        { page: 1, question: '', answer: 'nothing' },
      ],
    })
    const cards = parseQuizCards(out, { count: 10, noted: [4, 6] })
    expect(cards.map((c) => c.question)).toEqual(['What is O(n log n)?', 'Open question?', 'Bad choice?', 'By index?'])
    expect(cards[0]).toMatchObject({ page: 3, answer: 'Mergesort' })
    expect(cards[1]?.page).toBe(4)
    expect(cards[2]?.choices).toBeUndefined()
    expect(cards[3]).toMatchObject({ answer: 'y', choices: ['x', 'y', 'z'] })
  })
})

import { encodeRaceTarget, goalDistanceKm, goalTargetSeconds, parseRaceTarget } from '../../src/shared/plans'

describe('race goal target', () => {
  it('round-trips distance and time and feeds the plan helpers', () => {
    const t = encodeRaceTarget(21.0975, 6300)
    expect(t).toEqual({ kind: 'race', value: '21.0975|1:45:00' })
    expect(parseRaceTarget(t)).toEqual({ distanceKm: 21.0975, targetSeconds: 6300 })
    expect(goalTargetSeconds({ targetValue: t })).toBe(6300)
    expect(goalDistanceKm({ title: 'Something', targetValue: t })).toBe(21.0975)
    expect(goalDistanceKm({ title: 'Vienna 10k' })).toBe(10)
    expect(goalTargetSeconds({ targetValue: { kind: 'time', value: '45:00' } })).toBe(2700)
    expect(parseRaceTarget({ kind: 'race', value: 'x|y' })).toBeNull()
    expect(parseRaceTarget({ kind: 'videos-per-week', value: 3 })).toBeNull()
  })
})
