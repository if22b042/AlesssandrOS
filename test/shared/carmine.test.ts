import { describe, expect, it } from 'vitest'
import type { LiftSet, RunSplit, Workout } from '../../src/shared/types'
import {
  bestEfforts,
  epley1rm,
  exercises,
  formatPace,
  liftSummary,
  nextSetSuggestion,
  paceByKind,
  paceSecPerKm,
  runSummary,
  weeklyDistance,
  weeklyVolume,
} from '../../src/shared/carmine'

const meta = {
  id: '01JDXK2V8M3QZ7R5T9WBN4C6HA',
  created: '2026-11-26T10:00:00+01:00',
  updated: '2026-11-26T10:00:00+01:00',
  device: 'test',
}

function lifting(overrides: Partial<Workout> = {}): Workout {
  return {
    ...meta,
    type: 'workout',
    sport: 'lifting',
    title: 'Lift',
    start: '2026-11-26T08:00:00+01:00',
    sets: [],
    splits: [],
    private: true,
    ...overrides,
  }
}

function running(overrides: Partial<Workout> = {}): Workout {
  return {
    ...meta,
    type: 'workout',
    sport: 'running',
    title: 'Run',
    start: '2026-11-26T08:00:00+01:00',
    sets: [],
    splits: [],
    private: true,
    ...overrides,
  }
}

function set(overrides: Partial<LiftSet> = {}): LiftSet {
  return { exercise: 'Bench', reps: 5, weightKg: 100, ...overrides }
}

function split(overrides: Partial<RunSplit> = {}): RunSplit {
  return { distanceKm: 1, durationSec: 300, ...overrides }
}

describe('epley1rm', () => {
  it('returns weight itself for 1 rep', () => {
    expect(epley1rm(100, 1)).toBe(100)
  })

  it('computes epley and rounds to 0.5 kg', () => {
    // 100 * (1 + 5/30) = 116.666... -> 116.5
    expect(epley1rm(100, 5)).toBe(116.5)
    // 80 * (1 + 8/30) = 101.333... -> 101.5
    expect(epley1rm(80, 8)).toBe(101.5)
  })

  it('rounds to nearest 0.5 kg', () => {
    // 60 * (1 + 3/30) = 66 -> 66
    expect(epley1rm(60, 3)).toBe(66)
    // 61 * (1 + 2/30) = 65.07 -> 65
    expect(epley1rm(61, 2)).toBe(65)
  })
})

describe('liftSummary', () => {
  it('excludes warm-up sets', () => {
    const w = lifting({
      sets: [
        set({ exercise: 'Squat', reps: 5, weightKg: 60, warmup: true }),
        set({ exercise: 'Squat', reps: 5, weightKg: 100 }),
      ],
    })
    const s = liftSummary([w], 'Squat')
    expect(s.bestSet).toEqual({ date: '2026-11-26', reps: 5, weightKg: 100 })
    expect(s.sessions[0]!.volumeKg).toBe(500)
  })

  it('matches exercise names case-insensitively and trimmed', () => {
    const w = lifting({
      sets: [set({ exercise: ' Bench Press ', reps: 5, weightKg: 80 })],
    })
    const s = liftSummary([w], 'bench press')
    expect(s.sessions).toHaveLength(1)
    expect(s.bestSet?.weightKg).toBe(80)
  })

  it('computes best set, best1rm, sessions sorted by date', () => {
    const w1 = lifting({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-11-20T08:00:00+01:00',
      sets: [set({ exercise: 'Squat', reps: 5, weightKg: 100 })],
    })
    const w2 = lifting({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2026-11-27T08:00:00+01:00',
      sets: [set({ exercise: 'Squat', reps: 3, weightKg: 120 })],
    })
    const s = liftSummary([w2, w1], 'Squat')
    expect(s.sessions.map((x) => x.date)).toEqual(['2026-11-20', '2026-11-27'])
    expect(s.bestSet).toEqual({ date: '2026-11-27', reps: 3, weightKg: 120 })
    // 120 * (1 + 3/30) = 132
    expect(s.best1rm).toEqual({ date: '2026-11-27', value: 132 })
  })

  it('counts bodyweight set volume as 0 kg', () => {
    const w = lifting({
      sets: [set({ exercise: 'Pullup', reps: 10, weightKg: 0 })],
    })
    const s = liftSummary([w], 'Pullup')
    expect(s.sessions[0]!.volumeKg).toBe(0)
    expect(s.sessions[0]!.topSetKg).toBe(0)
  })

  it('returns empty summary when exercise not found', () => {
    const s = liftSummary([lifting({ sets: [set({ exercise: 'Squat' })] })], 'Bench')
    expect(s.bestSet).toBeNull()
    expect(s.best1rm).toBeNull()
    expect(s.sessions).toEqual([])
  })
})

describe('weeklyVolume', () => {
  it('groups by ISO week and sums volume and sets', () => {
    const w = lifting({
      start: '2026-11-23T08:00:00+01:00', // 2026-W48
      sets: [
        set({ exercise: 'Squat', reps: 5, weightKg: 100 }),
        set({ exercise: 'Squat', reps: 5, weightKg: 100 }),
      ],
    })
    expect(weeklyVolume([w], 'Squat')).toEqual([{ isoYear: 2026, isoWeek: 48, volumeKg: 1000, sets: 2 }])
  })

  it('handles ISO week boundary at New Year (2026-12-31 / 2027-01-01 same ISO week)', () => {
    const w1 = lifting({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-12-31T10:00:00+01:00',
      sets: [set({ exercise: 'Squat', reps: 5, weightKg: 100 })],
    })
    const w2 = lifting({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2027-01-01T10:00:00+01:00',
      sets: [set({ exercise: 'Squat', reps: 5, weightKg: 100 })],
    })
    const vols = weeklyVolume([w1, w2], 'Squat')
    expect(vols).toEqual([{ isoYear: 2026, isoWeek: 53, volumeKg: 1000, sets: 2 }])
  })

  it('omits weeks with no matching sets and respects exercise filter', () => {
    const w = lifting({
      sets: [set({ exercise: 'Squat', reps: 5, weightKg: 100 })],
    })
    expect(weeklyVolume([w], 'Bench')).toEqual([])
    expect(weeklyVolume([w])).toHaveLength(1)
  })

  it('excludes warm-up sets from weekly volume', () => {
    const w = lifting({
      sets: [
        set({ exercise: 'Squat', reps: 5, weightKg: 60, warmup: true }),
        set({ exercise: 'Squat', reps: 5, weightKg: 100 }),
      ],
    })
    expect(weeklyVolume([w], 'Squat')[0]!.sets).toBe(1)
  })
})

describe('exercises', () => {
  it('returns distinct first-seen spellings sorted alphabetically', () => {
    const w = lifting({
      sets: [
        set({ exercise: 'Squat', reps: 5, weightKg: 100 }),
        set({ exercise: 'bench', reps: 5, weightKg: 80 }),
        set({ exercise: 'Squat ', reps: 5, weightKg: 105 }),
        set({ exercise: 'Deadlift', reps: 3, weightKg: 140 }),
      ],
    })
    expect(exercises([w])).toEqual(['bench', 'Deadlift', 'Squat'])
  })

  it('ignores warmups and non-lifting workouts', () => {
    const w1 = lifting({ sets: [set({ exercise: 'Squat', warmup: true })] })
    const w2 = running({ splits: [split()] })
    expect(exercises([w1, w2])).toEqual([])
  })
})

describe('pace', () => {
  it('computes pace seconds per km', () => {
    expect(paceSecPerKm({ distanceKm: 2, durationSec: 600 })).toBe(300)
  })

  it('formats pace with padded seconds (4:05 not 4:5)', () => {
    expect(formatPace(245)).toBe('4:05 /km')
    expect(formatPace(270)).toBe('4:30 /km')
  })
})

describe('runSummary', () => {
  it('summarizes running workouts by summing splits', () => {
    const w = running({
      start: '2026-11-26T08:00:00+01:00',
      splits: [
        split({ distanceKm: 1, durationSec: 300 }),
        split({ distanceKm: 2, durationSec: 560 }),
      ],
    })
    expect(runSummary([w])).toEqual([
      { date: '2026-11-26', distanceKm: 3, durationSec: 860, avgPaceSecPerKm: 860 / 3 },
    ])
  })
})

describe('weeklyDistance', () => {
  it('groups running distance by ISO week', () => {
    const w1 = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-12-31T10:00:00+01:00',
      splits: [split({ distanceKm: 5, durationSec: 1500 })],
    })
    const w2 = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2027-01-01T10:00:00+01:00',
      splits: [split({ distanceKm: 5, durationSec: 1500 })],
    })
    expect(weeklyDistance([w1, w2])).toEqual([{ isoYear: 2026, isoWeek: 53, distanceKm: 10 }])
  })
})

describe('paceByKind', () => {
  it('groups by split kind, missing kind defaults to steady, distance-weighted per workout', () => {
    const w = running({
      start: '2026-11-26T08:00:00+01:00',
      splits: [
        split({ distanceKm: 1, durationSec: 240, kind: 'work' }), // 240
        split({ distanceKm: 3, durationSec: 900, kind: 'work' }), // 300, weighted avg = 1140/4=285
        split({ distanceKm: 1, durationSec: 360 }), // steady by default
      ],
    })
    const p = paceByKind([w])
    expect(p.work).toEqual([{ date: '2026-11-26', paceSecPerKm: 285 }])
    expect(p.steady).toEqual([{ date: '2026-11-26', paceSecPerKm: 360 }])
  })

  it('returns date-sorted series across workouts', () => {
    const w2 = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2026-11-28T08:00:00+01:00',
      splits: [split({ distanceKm: 1, durationSec: 250, kind: 'work' })],
    })
    const w1 = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-11-26T08:00:00+01:00',
      splits: [split({ distanceKm: 1, durationSec: 260, kind: 'work' })],
    })
    expect(paceByKind([w2, w1]).work!.map((x) => x.date)).toEqual(['2026-11-26', '2026-11-28'])
  })
})

describe('bestEfforts', () => {
  it('finds best efforts with interpolation for 0.4/1/1.6 km splits', () => {
    // splits: 0.4km in 120s (300s/km), 1km in 240s (240s/km), 1.6km in 480s (300s/km)
    const w = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-11-26T08:00:00+01:00',
      splits: [
        split({ distanceKm: 0.4, durationSec: 120 }),
        split({ distanceKm: 1.0, durationSec: 240 }),
        split({ distanceKm: 1.6, durationSec: 480 }),
      ],
    })
    const b = bestEfforts([w])
    // 1km: best is within split2? split2 is 1km in 240s exactly. Also 0.4+0.6 of split2 = 120 + 144 = 264. So 240.
    expect(b[1]).toEqual({ distanceKm: 1, durationSec: 240, date: '2026-11-26', workoutId: w.id })
    // 5km not reachable (total 3km)
    expect(b[5]).toBeUndefined()
    // 1? done. also 10/21 absent.
    expect(b[10]).toBeUndefined()
    expect(b[21.0975]).toBeUndefined()
  })

  it('interpolates inside the last split needed', () => {
    // 0.4km/120s + 1km/240s + 1.6km/480s. For 2km: 0.4+1+0.6 of third = 120+240 + 480*(0.6/1.6)=360+180=540
    // Or 1+1.0 of third? 240 + 300 = 540. Or 1.6 of? starting at split2: 1+1 = 240+300=540.
    const w = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      splits: [
        split({ distanceKm: 0.4, durationSec: 120 }),
        split({ distanceKm: 1.0, durationSec: 240 }),
        split({ distanceKm: 1.6, durationSec: 480 }),
      ],
    })
    const b = bestEfforts([w])
    // 1km best is 240 as before.
    expect(b[1]?.durationSec).toBe(240)
  })

  it('picks best across several workouts', () => {
    const slow = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-11-25T08:00:00+01:00',
      splits: [split({ distanceKm: 1, durationSec: 300 })],
    })
    const fast = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2026-11-26T08:00:00+01:00',
      splits: [split({ distanceKm: 1, durationSec: 240 })],
    })
    const b = bestEfforts([slow, fast])
    expect(b[1]?.workoutId).toBe(fast.id)
    expect(b[1]?.durationSec).toBe(240)
  })

  it('ignores a workout too short for 5 km', () => {
    const short = running({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      splits: [split({ distanceKm: 4.9, durationSec: 1000 })],
    })
    expect(bestEfforts([short])[5]).toBeUndefined()
  })
})

describe('nextSetSuggestion', () => {
  it('suggests same reps at +2.5 kg when all sets reached reps at RPE <= 8 or missing', () => {
    const sets: LiftSet[] = [
      { exercise: 'Bench', reps: 5, weightKg: 80, rpe: 7 },
      { exercise: 'Bench', reps: 5, weightKg: 80, rpe: 8 },
      { exercise: 'Bench', reps: 5, weightKg: 80 },
    ]
    expect(nextSetSuggestion(sets)).toEqual({ reps: 5, weightKg: 82.5 })
  })

  it('repeats same weight when any set missed reps or RPE > 8', () => {
    expect(
      nextSetSuggestion([
        { exercise: 'Bench', reps: 5, weightKg: 80, rpe: 9 },
        { exercise: 'Bench', reps: 5, weightKg: 80, rpe: 8 },
      ]),
    ).toEqual({ reps: 5, weightKg: 80 })

    expect(
      nextSetSuggestion([
        { exercise: 'Bench', reps: 5, weightKg: 80, rpe: 7 },
        { exercise: 'Bench', reps: 4, weightKg: 80, rpe: 8 },
      ]),
    ).toEqual({ reps: 5, weightKg: 80 })
  })
})

describe('verifier regressions', () => {
  it('reaches 10 km from 100 x 0.1 km splits despite float accumulation, with a rounded time', () => {
    const w = running({ splits: Array.from({ length: 100 }, () => ({ distanceKm: 0.1, durationSec: 30 })) })
    expect(bestEfforts([w])[10]?.durationSec).toBe(3000)
    expect(bestEfforts([w])[1]?.durationSec).toBe(300)
  })

  it('interpolates inside the last split needed', () => {
    const w = running({
      splits: [
        { distanceKm: 2, durationSec: 600 },
        { distanceKm: 2, durationSec: 500 },
        { distanceKm: 2, durationSec: 400 },
        { distanceKm: 1.5, durationSec: 300 },
      ],
    })
    expect(bestEfforts([w])[5]?.durationSec).toBe(1100)
  })

  it('breaks ties by the earlier date', () => {
    const splits: RunSplit[] = [{ distanceKm: 1, durationSec: 240 }]
    const late = running({ id: '01JDXK2V8M3QZ7R5T9WBN4C6HB', start: '2026-12-10T08:00:00+01:00', splits })
    const early = running({ id: '01JDXK2V8M3QZ7R5T9WBN4C6HC', start: '2026-12-01T08:00:00+01:00', splits })
    expect(bestEfforts([late, early])[1]?.workoutId).toBe(early.id)
  })

  it('gives no suggestion for warm-up sets only', () => {
    expect(nextSetSuggestion([set({ reps: 5, weightKg: 40, warmup: true })])).toEqual({ reps: 0, weightKg: 0 })
  })

  it('bases the suggestion on the top work set', () => {
    expect(nextSetSuggestion([set({ reps: 5, weightKg: 80 }), set({ reps: 5, weightKg: 90 })])).toEqual({ reps: 5, weightKg: 92.5 })
    expect(nextSetSuggestion([set({ reps: 5, weightKg: 90 }), set({ reps: 3, weightKg: 90 })])).toEqual({ reps: 5, weightKg: 90 })
  })
})
