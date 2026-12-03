import { describe, expect, it } from 'vitest'
import { HttpError } from '../../../src/main/sync/api'
import { buildGym } from '../../../src/main/watch/gym'
import { parseWatchWorkout, toWorkout, watchWorkoutId } from '../../../src/main/watch/workout'
import { ulidSchema, workoutSchema } from '../../../src/shared/types'
import { lifting, sec, set } from './fixtures'

const NOW = new Date('2026-12-03T09:00:00Z')

describe('buildGym', () => {
  const workouts = [
    lifting(1, '2026-11-20T17:00+01:00', [set('Bench press', 40), set('Bench press', 40), set('Squat', 50), set('Bench press', 20, 10, true)]),
    lifting(2, '2026-11-27T17:00+01:00', [set('bench press', 42.5), set('Farmer walk', 30), set('Lateral raise', 10)]),
  ]
  const parts = { 'Bench Press': 'Chest', Squat: 'Legs', 'Lateral raise': 'Shoulders', 'Lat pulldown': 'Back' }

  it('groups by body part in the fixed order, unknown under Other, latest weight, never logged = 0', () => {
    expect(buildGym(workouts, parts, NOW)).toEqual({
      gen: sec('2026-12-03T09:00:00Z'),
      parts: [
        { p: 'Chest', x: [{ n: 'Bench press', w: 42.5 }] },
        { p: 'Back', x: [{ n: 'Lat pulldown', w: 0 }] },
        { p: 'Legs', x: [{ n: 'Squat', w: 50 }] },
        { p: 'Shoulders', x: [{ n: 'Lateral raise', w: 10 }] },
        { p: 'Other', x: [{ n: 'Farmer walk', w: 30 }] },
      ],
    })
  })

  it('orders by number of logged sets, caps 6 per part, ignores warm-ups and non-lifting', () => {
    const many = lifting(3, '2026-11-28T17:00+01:00', [
      ...Array.from({ length: 8 }, (_, i) => Array.from({ length: i + 1 }, () => set(`Move ${i}`, i))).flat(),
      ...Array.from({ length: 20 }, () => set('Warmup only', 5, 10, true)),
    ])
    const run = { ...lifting(4, '2026-11-29T08:00+01:00', [set('Run thing', 1)]), sport: 'running' as const }
    const gym = buildGym([many, run], {}, NOW)
    expect(gym.parts).toEqual([{ p: 'Other', x: [7, 6, 5, 4, 3, 2].map((i) => ({ n: `Move ${i}`, w: i })) }])
  })

  it('a part that is not one of the fixed ones counts as Other; names are cut to 16', () => {
    const gym = buildGym([lifting(1, '2026-11-20T17:00+01:00', [set('Single-arm dumbbell row', 22)])], { 'single-arm dumbbell row': 'Lats' }, NOW)
    expect(gym.parts).toEqual([{ p: 'Other', x: [{ n: 'Single-arm dumbb', w: 22 }] }])
  })

  it('stays under 3 KB with every part full of long names', () => {
    const names = Array.from({ length: 60 }, (_, i) => `Very long exercise name number ${i}`)
    const map = Object.fromEntries(names.map((n, i) => [n, ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Other'][i % 7]!]))
    const w = lifting(1, '2026-11-20T17:00+01:00', names.map((n) => set(n, 102.5)))
    expect(Buffer.byteLength(JSON.stringify(buildGym([w], map, NOW)))).toBeLessThan(3072)
  })
})

describe('watch workout upload', () => {
  const body = { id: 'w-1796212800', start: 1796212800, end: 1796216400, sets: [{ n: 'Bench press', w: 42.5, r: 8, t: 1796213000 }] }

  it('turns the watch id into a stable ULID', () => {
    const a = watchWorkoutId('w-1796212800', 1796212800)
    expect(ulidSchema.safeParse(a).success).toBe(true)
    expect(watchWorkoutId('w-1796212800', 1796212800)).toBe(a)
    expect(watchWorkoutId('w-1796212801', 1796212800)).not.toBe(a)
  })

  it('accepts the contract body and builds a private lifting workout', () => {
    const input = parseWatchWorkout(body)
    const w = toWorkout(input, ['Bench press'], NOW)
    expect(workoutSchema.parse(w)).toEqual(w)
    expect(w).toMatchObject({
      id: watchWorkoutId(body.id, body.start),
      sport: 'lifting',
      device: 'watch',
      durationMin: 60,
      private: true,
      sets: [{ exercise: 'Bench press', weightKg: 42.5, reps: 8 }],
      splits: [],
    })
    expect(Date.parse(w.start)).toBe(body.start * 1000)
  })

  it('maps a cut name back to the one full exercise it came from', () => {
    const input = parseWatchWorkout({ ...body, sets: [{ n: 'Single-arm dumbb', w: 22, r: 10, t: 1796213000 }] })
    expect(toWorkout(input, ['Single-arm dumbbell row'], NOW).sets[0]?.exercise).toBe('Single-arm dumbbell row')
    expect(toWorkout(input, ['Single-arm dumbbell row', 'Single-arm dumbbell curl'], NOW).sets[0]?.exercise).toBe('Single-arm dumbb')
  })

  it.each([
    ['not an object', 'nope'],
    ['missing id', { ...body, id: '' }],
    ['end before start', { ...body, end: body.start - 1 }],
    ['zero reps', { ...body, sets: [{ n: 'X', w: 1, r: 0, t: 1 }] }],
    ['negative weight', { ...body, sets: [{ n: 'X', w: -1, r: 1, t: 1 }] }],
    ['empty name', { ...body, sets: [{ n: ' ', w: 1, r: 1, t: 1 }] }],
    ['float start', { ...body, start: 1.5 }],
  ])('rejects %s with 400', (_label, bad) => {
    expect(() => parseWatchWorkout(bad)).toThrow(HttpError)
    try {
      parseWatchWorkout(bad)
    } catch (e) {
      expect((e as HttpError).status).toBe(400)
    }
  })
})
