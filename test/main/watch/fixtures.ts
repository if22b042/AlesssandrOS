import type { Block, LiftSet, Workout } from '../../../src/shared/types'

/** Synthetic data only. */
export const ULID = (n: number): string => `01HZZZZZZZZZZZZZZZZZZZZZ${String(n).padStart(2, '0')}`

export function block(n: number, title: string, start: string, end: string, extra: Partial<Block> = {}): Block {
  return {
    id: ULID(n),
    type: 'block',
    created: '2026-11-01T08:00:00Z',
    updated: '2026-11-01T08:00:00Z',
    device: 'test-pc',
    title,
    start,
    end,
    kind: 'lecture',
    outdoor: false,
    source: 'manual',
    status: 'planned',
    ...extra,
  }
}

export function lifting(n: number, start: string, sets: LiftSet[]): Workout {
  return {
    id: ULID(n),
    type: 'workout',
    created: start,
    updated: start,
    device: 'test-pc',
    sport: 'lifting',
    title: 'Gym',
    start,
    sets,
    splits: [],
    private: true,
  }
}

export const set = (exercise: string, weightKg: number, reps = 10, warmup = false): LiftSet => ({ exercise, weightKg, reps, ...(warmup ? { warmup } : {}) })

export const sec = (iso: string): number => Math.floor(Date.parse(iso) / 1000)
