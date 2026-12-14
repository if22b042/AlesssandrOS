import { describe, expect, it } from 'vitest'
import { describeCountdown, formatClock, formatMinutes, greeting, minutesOfDay, wallClock } from '../../src/renderer/lib/clock'
import { dayLine, goalVar, type LineBlock } from '../../src/renderer/lib/dayLine'
import { destinationForShortcut, DESTINATIONS, parseHash } from '../../src/renderer/lib/routes'
import { nextBlock, todaysBlocks, toLineBlocks } from '../../src/renderer/lib/today'
import type { Block } from '../../src/shared/types'

function lb(id: string, from: string, to: string): LineBlock {
  const m = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  return { id, title: id, startMin: m(from), endMin: m(to) }
}

describe('greeting', () => {
  it('switches at 12:00 and 22:00', () => {
    expect(greeting(0)).toBe('Buongiorno')
    expect(greeting(11)).toBe('Buongiorno')
    expect(greeting(12)).toBe('Buonasera')
    expect(greeting(21)).toBe('Buonasera')
    expect(greeting(22)).toBe('Buonanotte')
    expect(greeting(23)).toBe('Buonanotte')
  })
})

describe('clock', () => {
  it('reads Vienna wall time (winter UTC+1)', () => {
    const ms = Date.parse('2026-11-26T22:05:00Z')
    expect(wallClock(ms)).toEqual({ date: '2026-11-26', hour: 23, minute: 5 })
    expect(formatClock(ms)).toBe('23:05')
    expect(minutesOfDay(ms)).toBe(23 * 60 + 5)
  })
  it('rolls over midnight in Vienna, not UTC', () => {
    expect(wallClock(Date.parse('2026-11-26T23:30:00Z')).date).toBe('2026-11-27')
  })
  it('formats minutes and countdowns', () => {
    expect(formatMinutes(8 * 60 + 5)).toBe('08:05')
    expect(describeCountdown({ days: 0, hours: 0, minutes: 12 })).toBe('12 min')
    expect(describeCountdown({ days: 0, hours: 2, minutes: 5 })).toBe('2 h 5 min')
    expect(describeCountdown({ days: 3, hours: 4, minutes: 9 })).toBe('3 d 4 h')
  })
})

describe('dayLine', () => {
  it('defaults to 08:00-20:00 and places percentages', () => {
    const line = dayLine([lb('a', '09:00', '10:00')], 12 * 60)
    expect(line.startMin).toBe(480)
    expect(line.endMin).toBe(1200)
    expect(line.segments[0]).toMatchObject({ left: (60 / 720) * 100, width: (60 / 720) * 100, lane: 0 })
    expect(line.needle).toBeCloseTo(((12 * 60 - 480) / 720) * 100)
  })
  it('widens to the first start and last end', () => {
    const line = dayLine([lb('a', '06:30', '09:00'), lb('b', '19:00', '22:15')], 0)
    expect(line.startMin).toBe(6 * 60 + 30)
    expect(line.endMin).toBe(22 * 60 + 15)
    expect(line.segments[0]?.left).toBe(0)
    expect(line.segments[1] && line.segments[1].left + line.segments[1].width).toBeCloseTo(100)
  })
  it('hides the needle outside the window and with no blocks', () => {
    expect(dayLine([], 7 * 60).needle).toBeNull()
    expect(dayLine([], 12 * 60).needle).toBeCloseTo(33.333, 2)
    expect(dayLine([], 12 * 60).segments).toEqual([])
  })
  it('puts overlapping blocks on separate lanes and reuses free ones', () => {
    const line = dayLine([lb('a', '09:00', '11:00'), lb('b', '10:00', '12:00'), lb('c', '11:00', '13:00')], 0)
    expect(line.segments.map((s) => s.lane)).toEqual([0, 1, 0])
    expect(line.lanes).toBe(2)
  })
  it('ignores empty or inverted blocks', () => {
    expect(dayLine([lb('a', '10:00', '10:00'), lb('b', '11:00', '10:00')], 0).segments).toEqual([])
  })
  it('maps goal colours to tokens only', () => {
    expect(goalVar('goal-3')).toBe('var(--goal-3)')
    expect(goalVar('goal-9')).toBe('var(--goal-none)')
    expect(goalVar('red')).toBe('var(--goal-none)')
    expect(goalVar(undefined)).toBe('var(--goal-none)')
  })
})

describe('routing', () => {
  it('parses hashes with fallback to home', () => {
    expect(parseHash('#orazio')).toBe('orazio')
    expect(parseHash('#/Tito')).toBe('tito')
    expect(parseHash('#settings')).toBe('settings')
    expect(parseHash('#orazio?week=3')).toBe('orazio')
    expect(parseHash('#nope')).toBe('home')
    expect(parseHash('')).toBe('home')
  })
  it('keeps the persona order and maps Ctrl+1..9 and Ctrl+0', () => {
    expect(DESTINATIONS.map((d) => d.id)).toEqual([
      'home', 'orazio', 'alessandro', 'umberto', 'carmine', 'fabio', 'giacomo', 'tito', 'claudio', 'emilio', 'matteo',
    ])
    expect(destinationForShortcut('1')).toBe('home')
    expect(destinationForShortcut('9')).toBe('claudio')
    expect(destinationForShortcut('0')).toBe('emilio')
    expect(destinationForShortcut('a')).toBeUndefined()
  })
})

const meta = { created: '2026-11-01T10:00:00+01:00', updated: '2026-11-01T10:00:00+01:00', device: 'test' }
function block(id: string, start: string, end: string, extra: Partial<Block> = {}): Block {
  return { ...meta, id, type: 'block', title: id, start, end, kind: 'study', outdoor: false, source: 'manual', status: 'planned', ...extra }
}

describe('today', () => {
  const now = Date.parse('2026-11-26T10:30:00+01:00')
  const blocks = [
    block('later', '2026-11-26T14:00:00+01:00', '2026-11-26T15:00:00+01:00'),
    block('now', '2026-11-26T10:00:00+01:00', '2026-11-26T11:00:00+01:00'),
    block('tomorrow', '2026-11-27T09:00:00+01:00', '2026-11-27T10:00:00+01:00'),
    block('cancelled', '2026-11-26T16:00:00+01:00', '2026-11-26T17:00:00+01:00', { status: 'cancelled' }),
    block('lecture', '2026-11-19T18:00:00+01:00', '2026-11-19T19:00:00+01:00', {
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [4], exceptions: [] },
    }),
  ]

  it('keeps only today, expands recurrence, drops cancelled, sorts by start', () => {
    expect(todaysBlocks(blocks, now).map((b) => b.title)).toEqual(['now', 'later', 'lecture'])
  })
  it('finds the next block after now', () => {
    const today = todaysBlocks(blocks, now)
    expect(nextBlock(today, now)?.title).toBe('later')
    expect(nextBlock(today, Date.parse('2026-11-26T20:00:00+01:00'))).toBeUndefined()
  })
  it('clamps blocks that cross midnight to today', () => {
    const night = block('night', '2026-11-25T23:00:00+01:00', '2026-11-26T01:00:00+01:00')
    const [line] = toLineBlocks(todaysBlocks([night], now), now)
    expect(line).toMatchObject({ startMin: 0, endMin: 60 })
  })
})
