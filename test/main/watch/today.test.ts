import { describe, expect, it } from 'vitest'
import { buildToday, shorten } from '../../../src/main/watch/today'
import { block, sec } from './fixtures'

// Thursday 2026-12-03, 10:00 Vienna (UTC+1).
const NOW = new Date('2026-12-03T09:00:00Z')

const moodle = (title: string, date: string, time?: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'milestone',
  title,
  date,
  ...(time ? { time } : {}),
  moodleId: `assign:${title}`,
  ...extra,
})

describe('shorten', () => {
  it('cuts to the limit and trims trailing spaces', () => {
    expect(shorten('Mathematics for CS', 14)).toBe('Mathematics fo')
    expect(shorten('Study the algo', 14)).toBe('Study the algo')
    expect(shorten('Study the  algo', 10)).toBe('Study the')
    expect(shorten('  Math  ', 14)).toBe('Math')
  })
})

describe('buildToday', () => {
  it('includes the block in progress and later blocks of today, with UTC seconds and short fields', () => {
    const blocks = [
      block(1, 'Early lecture', '2026-12-03T08:00+01:00', '2026-12-03T09:30+01:00'),
      block(2, 'Mathematics for Computer Science', '2026-12-03T09:30+01:00', '2026-12-03T11:00+01:00', { location: 'Hörsaal 1.05 Building F' }),
      block(3, 'Study Algo', '2026-12-03T14:00+01:00', '2026-12-03T16:00+01:00', { kind: 'study' }),
    ]
    const doc = buildToday(blocks, [], NOW)
    expect(doc.gen).toBe(sec('2026-12-03T09:00:00Z'))
    expect(doc.blocks).toEqual([
      { t: 'Mathematics fo', r: 'Hörsaal',s: sec('2026-12-03T09:30+01:00'), e: sec('2026-12-03T11:00+01:00'), k: 'lecture' },
      { t: 'Study Algo', r: '', s: sec('2026-12-03T14:00+01:00'), e: sec('2026-12-03T16:00+01:00'), k: 'study' },
    ])
  })

  it('drops cancelled and all-day blocks and blocks of other days, and caps at 8', () => {
    const blocks = [
      block(1, 'Cancelled', '2026-12-03T11:00+01:00', '2026-12-03T12:00+01:00', { status: 'cancelled' }),
      block(2, 'Holiday', '2026-12-03T00:00+01:00', '2026-12-04T00:00+01:00', { allDay: true }),
      block(3, 'Tomorrow', '2026-12-04T09:00+01:00', '2026-12-04T10:00+01:00'),
      ...Array.from({ length: 10 }, (_, i) =>
        block(10 + i, `B${i}`, `2026-12-03T${String(12 + i).padStart(2, '0')}:00+01:00`, `2026-12-03T${String(12 + i).padStart(2, '0')}:30+01:00`),
      ),
    ]
    const doc = buildToday(blocks, [], NOW)
    expect(doc.blocks.map((b) => b.t)).toEqual(['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'])
  })

  it('includes a block that began yesterday and is still running', () => {
    const late = block(1, 'Night study', '2026-12-02T23:00+01:00', '2026-12-03T00:30+01:00', { kind: 'study' })
    const doc = buildToday([late], [], new Date('2026-12-02T23:15:00Z')) // 00:15 Vienna
    expect(doc.blocks.map((b) => b.t)).toEqual(['Night study'])
  })

  it('expands recurring blocks', () => {
    const series = block(1, 'Weekly lecture', '2026-11-26T13:00+01:00', '2026-11-26T14:30+01:00', {
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [4], exceptions: [] },
    })
    const doc = buildToday([series], [], NOW)
    expect(doc.blocks).toHaveLength(1)
    expect(doc.blocks[0]?.s).toBe(sec('2026-12-03T13:00+01:00'))
  })

  it('next is the first block of tomorrow, or null', () => {
    const blocks = [
      block(1, 'Late one', '2026-12-04T15:00+01:00', '2026-12-04T16:00+01:00'),
      block(2, 'Physics lecture', '2026-12-04T08:30+01:00', '2026-12-04T10:00+01:00', { location: 'L2' }),
      block(3, 'Day after', '2026-12-05T07:00+01:00', '2026-12-05T08:00+01:00'),
    ]
    expect(buildToday(blocks, [], NOW).next).toEqual({ t: 'Physics lectur', r: 'L2', s: sec('2026-12-04T08:30+01:00') })
    expect(buildToday([blocks[2]!], [], NOW).next).toBeNull()
  })

  it('lists the next 3 future Moodle deadlines, sorted, with short titles', () => {
    const milestones = [
      moodle('ALGO: Assignment 3 sorting', '2026-12-10', '23:59'),
      moodle('PHYS: Lab report', '2026-12-05'),
      moodle('Past one', '2026-12-01', '12:00'),
      moodle('Today later', '2026-12-03', '18:00'),
      moodle('HIST: Essay', '2026-12-20', '12:00'),
      { type: 'milestone', title: 'Not from Moodle', date: '2026-12-04' },
    ]
    const doc = buildToday([], milestones, NOW)
    expect(doc.dl).toEqual([
      { t: 'Today later', d: sec('2026-12-03T18:00+01:00') },
      { t: 'PHYS: Lab report', d: sec('2026-12-05T00:00+01:00') },
      { t: 'ALGO: Assignment 3', d: sec('2026-12-10T23:59+01:00') },
    ])
  })

  it('stays under 2 KB on a busy day', () => {
    const long = 'An extremely long block title that goes on and on'
    const blocks = Array.from({ length: 14 }, (_, i) =>
      block(i + 1, long, `2026-12-03T${String(10 + i).padStart(2, '0')}:00+01:00`, `2026-12-03T${String(10 + i).padStart(2, '0')}:50+01:00`, {
        location: 'A very long room name',
        kind: 'appointment',
      }),
    )
    blocks.push(block(40, long, '2026-12-04T08:00+01:00', '2026-12-04T09:00+01:00', { location: 'Room 123456789' }))
    const milestones = Array.from({ length: 10 }, (_, i) => moodle(`${long} ${i}`, `2026-12-${String(10 + i)}`, '23:59'))
    const text = JSON.stringify(buildToday(blocks, milestones, NOW))
    expect(Buffer.byteLength(text)).toBeLessThan(2048)
  })
})
