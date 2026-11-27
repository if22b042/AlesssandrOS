/** Today's blocks for Home: recurrence expansion, day clamping, next block. Pure: no DOM, no I/O. */
import { concreteBlocks } from '../../shared/rituals'
import type { Block } from '../../shared/types'
import { wallClock } from './clock'
import type { LineBlock } from './dayLine'

const HIDDEN: readonly Block['status'][] = ['cancelled', 'skipped']

/** The all-day entry (vacation) covering the Vienna day of `nowMs`, if any: Home shows it as one line, not as a 24 h block. */
export function allDayToday(blocks: Block[], nowMs: number): Block | undefined {
  const today = wallClock(nowMs).date
  return concreteBlocks(blocks, today, today).find((b) => b.allDay === true && !HIDDEN.includes(b.status) && Date.parse(b.start) <= nowMs && nowMs < Date.parse(b.end))
}

/** Concrete blocks of the Vienna day containing `nowMs`, in start order, without cancelled/skipped ones. */
export function todaysBlocks(blocks: Block[], nowMs: number): Block[] {
  const today = wallClock(nowMs).date
  return concreteBlocks(blocks, today, today)
    .filter((b) => !HIDDEN.includes(b.status) && b.allDay !== true)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
}

/** Day-line input: minutes since midnight, clamped to today for blocks crossing midnight. */
export function toLineBlocks(blocks: Block[], nowMs: number): LineBlock[] {
  const today = wallClock(nowMs).date
  return blocks.map((b) => {
    const start = wallClock(Date.parse(b.start))
    const end = wallClock(Date.parse(b.end))
    const line: LineBlock = {
      id: b.id,
      title: b.title,
      startMin: start.date < today ? 0 : start.hour * 60 + start.minute,
      endMin: end.date > today ? 1440 : end.hour * 60 + end.minute,
    }
    if (b.goal !== undefined) line.goal = b.goal
    return line
  })
}

/** First block that starts after `nowMs`. */
export function nextBlock(blocks: Block[], nowMs: number): Block | undefined {
  return blocks.find((b) => Date.parse(b.start) > nowMs)
}
