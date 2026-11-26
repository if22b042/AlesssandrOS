import { z } from 'zod'

/** ULID: 26 chars, Crockford base32 (DR-03). */
export const ulidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'invalid ULID')

/** ISO 8601 date-time with an explicit offset, e.g. 2026-12-01T07:00+01:00 (seconds optional). */
export const isoDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, 'invalid ISO 8601 date-time with offset')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'not a real date-time')

/** Calendar date YYYY-MM-DD. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid date')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s)
  }, 'not a real date')

/** Time of day HH:MM (24 h). */
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid time HH:MM')

/** ISO weekday: 1 = Monday ... 7 = Sunday (week starts Monday, FR-ORA-01). */
export const weekdaySchema = z.number().int().min(1).max(7)

/** Goal colour: one of the eight design tokens `--goal-1..8` (DESIGN.md), stored as `goal-1` … `goal-8`. */
export const GOAL_COLOURS = ['goal-1', 'goal-2', 'goal-3', 'goal-4', 'goal-5', 'goal-6', 'goal-7', 'goal-8'] as const
export const colourSchema = z.enum(GOAL_COLOURS)
