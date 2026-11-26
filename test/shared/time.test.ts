import { describe, expect, it } from 'vitest'
import type { Block, Constraint, RecurringTask } from '../../src/shared/types'
import { countdown, expandRecurrence, isoWeek, nextDue, overlapsConstraint } from '../../src/shared/time'

const meta = {
  id: '01JDXK2V8M3QZ7R5T9WBN4C6HA',
  created: '2026-11-26T10:00:00+01:00',
  updated: '2026-11-26T10:00:00+01:00',
  device: 'test',
}

function block(overrides: Partial<Block> = {}): Block {
  return {
    ...meta,
    type: 'block',
    title: 'Study',
    start: '2026-12-01T07:00:00+01:00',
    end: '2026-12-01T08:00:00+01:00',
    kind: 'study',
    outdoor: false,
    source: 'plan',
    status: 'planned',
    ...overrides,
  }
}

function constraint(overrides: Partial<Constraint> = {}): Constraint {
  return {
    ...meta,
    type: 'constraint',
    label: 'Sleep',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    startTime: '23:00',
    endTime: '07:00',
    kind: 'sleep',
    ...overrides,
  }
}

function task(overrides: Partial<RecurringTask> = {}): RecurringTask {
  return {
    ...meta,
    type: 'recurring-task',
    title: 'Water plants',
    interval: { unit: 'days', n: 1 },
    lastReset: '2026-11-25T09:00:00+01:00',
    ...overrides,
  }
}

function starts(occurrences: { start: string }[]): string[] {
  return occurrences.map((o) => o.start)
}

describe('isoWeek (FR-ORA-01)', () => {
  it('places 2026-12-28 in ISO week 53 of 2026', () => {
    expect(isoWeek('2026-12-28')).toEqual({ year: 2026, week: 53 })
  })

  it('places 2027-01-01 in ISO week 53 of 2026', () => {
    expect(isoWeek('2027-01-01')).toEqual({ year: 2026, week: 53 })
  })

  it('places 2027-01-04 in week 1 of 2027', () => {
    expect(isoWeek('2027-01-04')).toEqual({ year: 2027, week: 1 })
  })

  it('places 2024-12-30 in week 1 of 2025', () => {
    expect(isoWeek('2024-12-30')).toEqual({ year: 2025, week: 1 })
  })

  it('places 2020-12-31 in week 53 of 2020', () => {
    expect(isoWeek('2020-12-31')).toEqual({ year: 2020, week: 53 })
  })

  it('places 2021-01-03 in week 53 of 2020', () => {
    expect(isoWeek('2021-01-03')).toEqual({ year: 2020, week: 53 })
  })

  it('handles an ordinary mid-year date', () => {
    expect(isoWeek('2026-11-26')).toEqual({ year: 2026, week: 48 })
  })

  it('uses the Vienna local date of an ISO date-time', () => {
    expect(isoWeek('2027-01-01T00:30:00Z')).toEqual({ year: 2026, week: 53 })
    expect(isoWeek('2026-12-31T23:30:00Z')).toEqual({ year: 2026, week: 53 })
  })
})

describe('expandRecurrence (FR-ORA-03)', () => {
  it('returns the block itself when it has no recurrence and is in range', () => {
    expect(expandRecurrence(block(), '2026-12-01T00:00:00+01:00', '2026-12-01T23:59:59+01:00')).toEqual([
      { start: '2026-12-01T07:00:00+01:00', end: '2026-12-01T08:00:00+01:00' },
    ])
  })

  it('returns nothing for a non-recurring block outside the range', () => {
    expect(expandRecurrence(block(), '2026-12-02T00:00:00+01:00', '2026-12-03T00:00:00+01:00')).toEqual([])
  })

  it('generates daily occurrences with the original wall-clock time and duration', () => {
    const b = block({
      start: '2026-12-01T07:00:00+01:00',
      end: '2026-12-01T08:30:00+01:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    const occurrences = expandRecurrence(b, '2026-12-01T00:00:00+01:00', '2026-12-03T23:59:59+01:00')
    expect(starts(occurrences)).toEqual([
      '2026-12-01T07:00:00+01:00',
      '2026-12-02T07:00:00+01:00',
      '2026-12-03T07:00:00+01:00',
    ])
    expect(occurrences.map((o) => o.end)).toEqual([
      '2026-12-01T08:30:00+01:00',
      '2026-12-02T08:30:00+01:00',
      '2026-12-03T08:30:00+01:00',
    ])
  })

  it('keeps 07:00 local across the spring DST change (2027-03-28)', () => {
    const b = block({
      start: '2027-03-26T07:00:00+01:00',
      end: '2027-03-26T07:45:00+01:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    const occurrences = expandRecurrence(b, '2027-03-26T00:00:00+01:00', '2027-03-30T23:59:59+02:00')
    expect(starts(occurrences)).toEqual([
      '2027-03-26T07:00:00+01:00',
      '2027-03-27T07:00:00+01:00',
      '2027-03-28T07:00:00+02:00',
      '2027-03-29T07:00:00+02:00',
      '2027-03-30T07:00:00+02:00',
    ])
    expect(occurrences[2]?.end).toBe('2027-03-28T07:45:00+02:00')
  })

  it('keeps 07:00 local across the autumn DST change (2027-10-31)', () => {
    const b = block({
      start: '2027-10-30T07:00:00+02:00',
      end: '2027-10-30T07:45:00+02:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    const occurrences = expandRecurrence(b, '2027-10-30T00:00:00+02:00', '2027-11-02T23:59:59+01:00')
    expect(starts(occurrences)).toEqual([
      '2027-10-30T07:00:00+02:00',
      '2027-10-31T07:00:00+01:00',
      '2027-11-01T07:00:00+01:00',
      '2027-11-02T07:00:00+01:00',
    ])
    expect(occurrences[1]?.end).toBe('2027-10-31T07:45:00+01:00')
  })

  it('treats interval frequency as every interval days', () => {
    const b = block({
      recurrence: { freq: 'interval', interval: 2, exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-12-01T00:00:00+01:00', '2026-12-08T23:59:59+01:00'))).toEqual([
      '2026-12-01T07:00:00+01:00',
      '2026-12-03T07:00:00+01:00',
      '2026-12-05T07:00:00+01:00',
      '2026-12-07T07:00:00+01:00',
    ])
  })

  it('handles weekly interval 2 with byWeekday [1, 3]', () => {
    const b = block({
      start: '2026-12-02T07:00:00+01:00',
      end: '2026-12-02T08:00:00+01:00',
      recurrence: { freq: 'weekly', interval: 2, byWeekday: [1, 3], exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-11-30T00:00:00+01:00', '2026-12-20T23:59:59+01:00'))).toEqual([
      '2026-12-02T07:00:00+01:00',
      '2026-12-14T07:00:00+01:00',
      '2026-12-16T07:00:00+01:00',
    ])
  })

  it('handles weekly without byWeekday using the first start weekday', () => {
    const b = block({
      start: '2026-12-07T07:00:00+01:00',
      end: '2026-12-07T08:00:00+01:00',
      recurrence: { freq: 'weekly', interval: 1, exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-12-01T00:00:00+01:00', '2026-12-31T23:59:59+01:00'))).toEqual([
      '2026-12-07T07:00:00+01:00',
      '2026-12-14T07:00:00+01:00',
      '2026-12-21T07:00:00+01:00',
      '2026-12-28T07:00:00+01:00',
    ])
  })

  it('never generates weekly occurrences before the first start', () => {
    const b = block({
      start: '2026-12-02T07:00:00+01:00',
      end: '2026-12-02T08:00:00+01:00',
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [1, 3], exceptions: [] },
    })
    const dates = starts(expandRecurrence(b, '2026-11-30T00:00:00+01:00', '2026-12-16T23:59:59+01:00'))
    expect(dates).not.toContain('2026-11-30T07:00:00+01:00')
    expect(dates).toEqual([
      '2026-12-02T07:00:00+01:00',
      '2026-12-07T07:00:00+01:00',
      '2026-12-09T07:00:00+01:00',
      '2026-12-14T07:00:00+01:00',
      '2026-12-16T07:00:00+01:00',
    ])
  })

  it('counts count from the series start, not from from', () => {
    const b = block({
      recurrence: { freq: 'daily', interval: 1, count: 3, exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-12-03T00:00:00+01:00', '2026-12-31T23:59:59+01:00'))).toEqual([
      '2026-12-03T07:00:00+01:00',
    ])
  })

  it('honours an inclusive local until date', () => {
    const b = block({
      recurrence: { freq: 'daily', interval: 1, until: '2026-12-03', exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-12-01T00:00:00+01:00', '2026-12-31T23:59:59+01:00'))).toEqual([
      '2026-12-01T07:00:00+01:00',
      '2026-12-02T07:00:00+01:00',
      '2026-12-03T07:00:00+01:00',
    ])
  })

  it('skips exceptions but still counts them toward count', () => {
    const b = block({
      recurrence: { freq: 'daily', interval: 1, count: 3, exceptions: ['2026-12-02'] },
    })
    expect(starts(expandRecurrence(b, '2026-12-01T00:00:00+01:00', '2026-12-31T23:59:59+01:00'))).toEqual([
      '2026-12-01T07:00:00+01:00',
      '2026-12-03T07:00:00+01:00',
    ])
  })

  it('excludes occurrences before from and includes one exactly at to', () => {
    const b = block({
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    expect(starts(expandRecurrence(b, '2026-12-02T07:00:00+01:00', '2026-12-04T07:00:00+01:00'))).toEqual([
      '2026-12-02T07:00:00+01:00',
      '2026-12-03T07:00:00+01:00',
      '2026-12-04T07:00:00+01:00',
    ])
  })

  it('normalises input offsets to Vienna ISO output', () => {
    const b = block({ start: '2026-12-01T06:00:00Z', end: '2026-12-01T07:00:00Z' })
    expect(expandRecurrence(b, '2026-12-01T00:00:00Z', '2026-12-01T23:00:00Z')).toEqual([
      { start: '2026-12-01T07:00:00+01:00', end: '2026-12-01T08:00:00+01:00' },
    ])
  })

  it('caps an unbounded series at 5,000 occurrences', () => {
    const b = block({
      start: '2000-01-01T07:00:00+01:00',
      end: '2000-01-01T08:00:00+01:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    expect(expandRecurrence(b, '2000-01-01T00:00:00+01:00', '2100-01-01T00:00:00+01:00')).toHaveLength(5000)
  })
})

describe('overlapsConstraint (FR-ORA-16)', () => {
  it('detects a wrap-past-midnight sleep window from the previous weekday', () => {
    expect(overlapsConstraint('2026-12-01T06:30:00+01:00', '2026-12-01T06:45:00+01:00', [constraint()])).toBe(true)
    expect(overlapsConstraint('2026-11-30T23:30:00+01:00', '2026-11-30T23:45:00+01:00', [constraint()])).toBe(true)
  })

  it('does not overlap when edges merely touch', () => {
    expect(overlapsConstraint('2026-12-01T07:00:00+01:00', '2026-12-01T07:30:00+01:00', [constraint()])).toBe(false)
    expect(overlapsConstraint('2026-11-30T22:30:00+01:00', '2026-11-30T23:00:00+01:00', [constraint()])).toBe(false)
  })

  it('ignores a wrapping window on a weekday not listed', () => {
    const mondayOnly = constraint({ weekdays: [1] })
    expect(overlapsConstraint('2026-12-01T23:30:00+01:00', '2026-12-02T00:30:00+01:00', [mondayOnly])).toBe(false)
    expect(overlapsConstraint('2026-11-30T23:30:00+01:00', '2026-12-01T00:30:00+01:00', [mondayOnly])).toBe(true)
  })

  it('handles a non-wrapping meal window', () => {
    const meal = constraint({
      label: 'Lunch',
      weekdays: [1, 2, 3, 4, 5],
      startTime: '12:00',
      endTime: '13:00',
      kind: 'meal',
    })
    expect(overlapsConstraint('2026-12-01T12:30:00+01:00', '2026-12-01T13:30:00+01:00', [meal])).toBe(true)
    expect(overlapsConstraint('2026-12-01T13:00:00+01:00', '2026-12-01T14:00:00+01:00', [meal])).toBe(false)
  })

  it('handles a wrapping window across the spring DST change', () => {
    expect(
      overlapsConstraint('2027-03-27T23:30:00+01:00', '2027-03-28T06:30:00+02:00', [constraint()]),
    ).toBe(true)
  })

  it('returns true if any constraint overlaps', () => {
    const work = constraint({
      label: 'Work',
      weekdays: [1],
      startTime: '09:00',
      endTime: '12:00',
      kind: 'work',
    })
    expect(overlapsConstraint('2026-11-30T09:30:00+01:00', '2026-11-30T10:00:00+01:00', [constraint(), work])).toBe(true)
    expect(overlapsConstraint('2026-12-01T09:30:00+01:00', '2026-12-01T10:00:00+01:00', [work])).toBe(false)
    expect(overlapsConstraint('2026-12-01T09:30:00+01:00', '2026-12-01T10:00:00+01:00', [])).toBe(false)
  })

  it('returns false for a zero-length interval', () => {
    expect(overlapsConstraint('2026-12-01T12:00:00+01:00', '2026-12-01T12:00:00+01:00', [constraint()])).toBe(false)
  })
})

describe('countdown', () => {
  it('is due with all zero numbers for a past target', () => {
    expect(countdown('2026-12-02T10:00:00+01:00', '2026-12-01T10:00:00+01:00')).toEqual({
      totalMinutes: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      due: true,
    })
  })

  it('is due when target equals now', () => {
    expect(countdown('2026-12-01T10:00:00+01:00', '2026-12-01T10:00:00+01:00')).toEqual({
      totalMinutes: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      due: true,
    })
  })

  it('splits exactly one day, two hours and three minutes', () => {
    expect(countdown('2026-12-01T08:00:00+01:00', '2026-12-02T10:03:00+01:00')).toEqual({
      totalMinutes: 1563,
      days: 1,
      hours: 2,
      minutes: 3,
      due: false,
    })
  })

  it('floors partial minutes', () => {
    expect(countdown('2026-12-01T08:00:00+01:00', '2026-12-01T08:01:30+01:00')).toEqual({
      totalMinutes: 1,
      days: 0,
      hours: 0,
      minutes: 1,
      due: false,
    })
  })

  it('counts elapsed minutes across a DST change', () => {
    expect(countdown('2027-03-27T07:00:00+01:00', '2027-03-28T08:00:00+02:00').totalMinutes).toBe(1440)
  })
})

describe('nextDue', () => {
  it('keeps wall-clock time for days across the spring change', () => {
    expect(nextDue(task({ lastReset: '2027-03-27T07:00:00+01:00', interval: { unit: 'days', n: 1 } }))).toBe(
      '2027-03-28T07:00:00+02:00',
    )
  })

  it('keeps wall-clock time for days across the autumn change', () => {
    expect(nextDue(task({ lastReset: '2027-10-30T07:00:00+02:00', interval: { unit: 'days', n: 2 } }))).toBe(
      '2027-11-01T07:00:00+01:00',
    )
  })

  it('adds exact elapsed hours across the spring change', () => {
    expect(nextDue(task({ lastReset: '2027-03-27T07:00:00+01:00', interval: { unit: 'hours', n: 24 } }))).toBe(
      '2027-03-28T08:00:00+02:00',
    )
  })

  it('adds exact elapsed hours across the autumn change', () => {
    expect(nextDue(task({ lastReset: '2027-10-30T07:00:00+02:00', interval: { unit: 'hours', n: 24 } }))).toBe(
      '2027-10-31T06:00:00+01:00',
    )
  })

  it('keeps wall-clock time for weeks', () => {
    expect(nextDue(task({ lastReset: '2027-03-21T09:00:00+01:00', interval: { unit: 'weeks', n: 1 } }))).toBe(
      '2027-03-28T09:00:00+02:00',
    )
  })

  it('normalises a Z input to Vienna ISO', () => {
    expect(nextDue(task({ lastReset: '2026-12-01T06:00:00Z', interval: { unit: 'days', n: 1 } }))).toBe(
      '2026-12-02T07:00:00+01:00',
    )
  })
})

describe('expandRecurrence regressions (verifier findings)', () => {
  it('finds daily occurrences far from the series start', () => {
    const b = block({
      start: '2000-01-01T07:00:00+01:00',
      end: '2000-01-01T08:00:00+01:00',
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    const occ = expandRecurrence(b, '2060-01-01T00:00:00+01:00', '2060-01-02T23:59:59+01:00')
    expect(occ.map((o) => o.start)).toEqual(['2060-01-01T07:00:00+01:00', '2060-01-02T07:00:00+01:00'])
  })

  it('skipping ahead keeps count exact (daily and weekly)', () => {
    const daily = block({ recurrence: { freq: 'daily', interval: 2, count: 400, exceptions: [] } })
    const all = expandRecurrence(daily, '2026-01-01T00:00:00+01:00', '2030-01-01T00:00:00+01:00')
    const late = expandRecurrence(daily, '2028-01-01T00:00:00+01:00', '2030-01-01T00:00:00+01:00')
    expect(late).toEqual(all.filter((o) => o.start >= '2028-01-01'))

    const weekly = block({
      start: '2026-12-02T07:00:00+01:00',
      end: '2026-12-02T08:00:00+01:00',
      recurrence: { freq: 'weekly', interval: 2, byWeekday: [1, 3, 5], count: 150, exceptions: [] },
    })
    const wAll = expandRecurrence(weekly, '2026-01-01T00:00:00+01:00', '2032-01-01T00:00:00+01:00')
    const wLate = expandRecurrence(weekly, '2028-06-01T00:00:00+02:00', '2032-01-01T00:00:00+01:00')
    expect(wAll).toHaveLength(150)
    expect(wLate).toEqual(wAll.filter((o) => Date.parse(o.start) >= Date.parse('2028-06-01T00:00:00+02:00')))
  })

  it('treats date-only bounds as whole Vienna days', () => {
    const b = block({ recurrence: { freq: 'daily', interval: 1, exceptions: [] } })
    const occ = expandRecurrence(b, '2026-12-03', '2026-12-04')
    expect(occ.map((o) => o.start)).toEqual(['2026-12-03T07:00:00+01:00', '2026-12-04T07:00:00+01:00'])
  })
})
