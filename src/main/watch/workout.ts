/** Owner: P9 (CAR). `POST /watch/workout`: validates the watch body and turns it into a private workout (FR-CAR-04..05). */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { pad, viennaIso, viennaWallClock } from '../../shared/command/vienna'
import type { Workout } from '../../shared/types'
import { HttpError } from '../sync/api'
import { shorten } from './today'

export const MAX_WORKOUT_BYTES = 64 * 1024
const DAY_SEC = 86_400
const epochSec = z.number().int().min(0).max(4_102_444_800) // up to 2100

const watchWorkoutSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    start: epochSec,
    end: epochSec,
    sets: z
      .array(
        z.object({
          n: z.string().trim().min(1).max(80),
          w: z.number().min(0).max(1000),
          r: z.number().int().positive().max(1000),
          t: epochSec,
        }),
      )
      .max(500),
  })
  .refine((b) => b.end >= b.start && b.end - b.start <= DAY_SEC, { path: ['end'], message: 'end' })
export type WatchWorkoutInput = z.infer<typeof watchWorkoutSchema>

/** Field names only in the error, never values. */
export function parseWatchWorkout(body: unknown): WatchWorkoutInput {
  const result = watchWorkoutSchema.safeParse(body)
  if (result.success) return result.data
  throw new HttpError(400, 'Invalid workout', { fields: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`) })
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Deterministic ULID: time part = start, random part = hash of the watch id, so a retried upload finds the stored one. */
export function watchWorkoutId(id: string, startSec: number): string {
  let time = ''
  let ms = startSec * 1000
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[ms % 32] + time
    ms = Math.floor(ms / 32)
  }
  const hash = createHash('sha256').update(`watch:${id}`).digest()
  let rand = ''
  for (let i = 0; i < 16; i++) rand += CROCKFORD[(hash[i] ?? 0) % 32]
  return time + rand
}

/** ISO 8601 with the Vienna offset, keeping seconds. */
function viennaIsoSeconds(sec: number): string {
  const wall = viennaWallClock(sec * 1000)
  return viennaIso(wall.date, wall.time).replace(/:00([+-]\d{2}:\d{2})$/, `:${pad(sec % 60)}$1`)
}

/** `known`: full exercise names; a name the watch received cut to 16 characters maps back when exactly one matches. */
export function toWorkout(input: WatchWorkoutInput, known: string[], now: Date): Workout {
  const full = (n: string): string => {
    const matches = known.filter((k) => shorten(k, 16) === n)
    return matches.length === 1 && matches[0] !== undefined ? matches[0] : n
  }
  const stamp = now.toISOString()
  const minutes = Math.round((input.end - input.start) / 60)
  return {
    id: watchWorkoutId(input.id, input.start),
    type: 'workout',
    created: stamp,
    updated: stamp,
    device: 'watch',
    sport: 'lifting',
    title: 'Lifting (watch)',
    start: viennaIsoSeconds(input.start),
    ...(minutes > 0 ? { durationMin: minutes } : {}),
    sets: input.sets.map((s) => ({ exercise: full(s.n), weightKg: s.w, reps: s.r })),
    splits: [],
    private: true,
  }
}
