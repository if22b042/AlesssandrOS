/** Owner: P9 (CAR). `GET /watch/today` document (contract: Garmin Project brief `alessandros-watch-api.md`). Pure. */
import { addDays, viennaInstant } from '../../shared/command/vienna'
import { concreteBlocks } from '../../shared/rituals'
import type { Block } from '../../shared/types'
import { viennaDay } from '../wiring/util'

export const MAX_BLOCKS = 8
export const MAX_DEADLINES = 3

export interface WatchBlock {
  t: string
  r: string
  s: number
  e: number
  k: Block['kind']
}
export interface WatchToday {
  gen: number
  blocks: WatchBlock[]
  next: { t: string; r: string; s: number } | null
  dl: { t: string; d: number }[]
}

/** Plain cut to `max` characters (code points), trimmed; the watch font has no ellipsis. */
export function shorten(text: string, max: number): string {
  return Array.from(text.trim()).slice(0, max).join('').trimEnd()
}

const epoch = (iso: string | number): number => Math.floor((typeof iso === 'number' ? iso : Date.parse(iso)) / 1000)

/** Blocks from now to the end of today (in progress included), tomorrow's first block, next 3 Moodle deadlines. */
export function buildToday(all: Block[], milestones: Record<string, unknown>[], now: Date): WatchToday {
  const nowMs = now.getTime()
  const today = viennaDay(now)
  const tomorrow = addDays(today, 1)
  const usable = concreteBlocks(all, addDays(today, -1), tomorrow)
    .filter((b) => b.status !== 'cancelled' && b.allDay !== true)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  const blocks = usable
    .filter((b) => viennaDay(b.start) <= today && Date.parse(b.end) > nowMs)
    .slice(0, MAX_BLOCKS)
    .map((b) => ({ t: shorten(b.title, 14), r: shorten(b.location ?? '', 8), s: epoch(b.start), e: epoch(b.end), k: b.kind }))

  const first = usable.find((b) => viennaDay(b.start) === tomorrow)
  const next = first ? { t: shorten(first.title, 14), r: shorten(first.location ?? '', 8), s: epoch(first.start) } : null

  const dl = milestones
    .flatMap((m) => {
      const { moodleId, title, date, time } = m
      if (typeof moodleId !== 'string' || typeof title !== 'string' || typeof date !== 'string') return []
      const due = viennaInstant(date, typeof time === 'string' ? time : '00:00')
      return Number.isNaN(due) || due < nowMs ? [] : [{ t: shorten(title, 18), d: epoch(due) }]
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_DEADLINES)

  return { gen: epoch(nowMs), blocks, next, dl }
}
