import { describe, expect, it } from 'vitest'
import { concreteBlocks } from '../../src/shared/rituals'
import { firstWeeklyDate } from '../../src/shared/time'
import type { Block } from '../../src/shared/types'

// Regression: a weekly "Work" series created on Fri 2026-11-27 for Mon/Wed/Thu was stored with
// start = Friday, so the week it was created in showed nothing and the user thought it was lost.

function work(start: string, end: string): Block {
  return {
    id: '01M8ED95ZFV874NB47ZPNVQXJ9',
    type: 'block',
    title: 'Work',
    created: '2026-11-27T12:47:04+01:00',
    updated: '2026-11-27T12:47:04+01:00',
    device: 'test',
    source: 'manual',
    kind: 'other',
    start,
    end,
    outdoor: false,
    status: 'planned',
    recurrence: { freq: 'weekly', interval: 1, byWeekday: [1, 3, 4], until: '2027-02-28', exceptions: [] },
  }
}

describe('firstWeeklyDate', () => {
  it('keeps a date that is one of the weekdays', () => {
    expect(firstWeeklyDate('2026-11-30', [1, 3, 4])).toBe('2026-11-30')
  })

  it('moves to the first chosen weekday on or after the date', () => {
    expect(firstWeeklyDate('2026-11-27', [1, 3, 4])).toBe('2026-11-30') // Fri -> Mon
    expect(firstWeeklyDate('2026-12-01', [1, 3, 4])).toBe('2026-12-02') // Tue -> Wed
    expect(firstWeeklyDate('2026-12-31', [5])).toBe('2027-01-01') // across the year boundary
  })

  it('returns the date unchanged when no weekday is chosen', () => {
    expect(firstWeeklyDate('2026-11-27', [])).toBe('2026-11-27')
  })
})

describe('weekly series anchored on its first weekday', () => {
  it('the anchored series shows in the week of its first occurrence', () => {
    const date = firstWeeklyDate('2026-11-27', [1, 3, 4])
    const block = work(`${date}T09:00:00+01:00`, `${date}T15:30:00+01:00`)
    expect(block.start).toBe('2026-11-30T09:00:00+01:00')
    expect(concreteBlocks([block], '2026-11-30', '2026-12-06').map((b) => b.start)).toEqual([
      '2026-11-30T09:00:00+01:00',
      '2026-12-02T09:00:00+01:00',
      '2026-12-03T09:00:00+01:00',
    ])
  })
})
