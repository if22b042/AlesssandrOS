import { describe, expect, it } from 'vitest'
import { awayWindows, effectiveDue, frozenNow, groupsOf, NO_GROUP, taskStatus } from '../../src/shared/tasks'
import { nextDue } from '../../src/shared/time'
import type { Block, RecurringTask } from '../../src/shared/types'

const meta = { id: '01JDXK2V8M3QZ7R5T9WBN4C6HA', created: '2026-11-01T10:00:00+01:00', updated: '2026-11-01T10:00:00+01:00', device: 'test' }

function away(start: string, end: string, groups: string[], extra: Partial<Block> = {}): Block {
  return { ...meta, type: 'block', title: 'Trip', start, end, kind: 'other', outdoor: false, source: 'manual', status: 'planned', awayFrom: groups, ...extra }
}

function task(extra: Partial<RecurringTask> = {}): RecurringTask {
  return {
    ...meta,
    type: 'recurring-task',
    title: 'Water plants',
    interval: { unit: 'days', n: 7 },
    lastReset: '2026-11-02T09:00:00+01:00',
    group: 'Home',
    ...extra,
  }
}

const ms = (iso: string): number => Date.parse(iso)

describe('awayWindows (FR-ORA-21)', () => {
  const from = '2026-11-02T00:00:00+01:00'
  const to = '2026-11-12T00:00:00+01:00'

  it('keeps blocks inside the range and drops blocks of other groups', () => {
    const blocks = [away('2026-11-04T08:00:00+01:00', '2026-11-05T08:00:00+01:00', ['Home']), away('2026-11-06T08:00:00+01:00', '2026-11-07T08:00:00+01:00', ['Uni'])]
    expect(awayWindows(blocks, 'Home', from, to)).toEqual([{ start: ms('2026-11-04T08:00:00+01:00'), end: ms('2026-11-05T08:00:00+01:00') }])
  })

  it('ignores blocks entirely before or after the range', () => {
    const blocks = [away('2026-10-20T08:00:00+02:00', '2026-10-25T08:00:00+02:00', ['Home']), away('2026-11-20T08:00:00+01:00', '2026-11-22T08:00:00+01:00', ['Home'])]
    expect(awayWindows(blocks, 'Home', from, to)).toEqual([])
  })

  it('clips blocks that overlap the range edges', () => {
    const blocks = [away('2026-10-30T08:00:00+01:00', '2026-11-03T08:00:00+01:00', ['Home']), away('2026-11-11T12:00:00+01:00', '2026-11-15T08:00:00+01:00', ['Home'])]
    expect(awayWindows(blocks, 'Home', from, to)).toEqual([
      { start: ms(from), end: ms('2026-11-03T08:00:00+01:00') },
      { start: ms('2026-11-11T12:00:00+01:00'), end: ms(to) },
    ])
  })

  it('merges overlapping and touching blocks', () => {
    const blocks = [
      away('2026-11-04T08:00:00+01:00', '2026-11-05T12:00:00+01:00', ['Home']),
      away('2026-11-05T08:00:00+01:00', '2026-11-06T08:00:00+01:00', ['Home', 'Uni']),
      away('2026-11-06T08:00:00+01:00', '2026-11-06T20:00:00+01:00', ['Home']),
    ]
    expect(awayWindows(blocks, 'Home', from, to)).toEqual([{ start: ms('2026-11-04T08:00:00+01:00'), end: ms('2026-11-06T20:00:00+01:00') }])
  })

  it('matches the group case-insensitively', () => {
    const blocks = [away('2026-11-04T08:00:00+01:00', '2026-11-05T08:00:00+01:00', ['HOME'])]
    expect(awayWindows(blocks, 'home', from, to)).toHaveLength(1)
  })

  it('expands a recurring away block', () => {
    const series = away('2026-11-02T18:00:00+01:00', '2026-11-03T08:00:00+01:00', ['Home'], {
      recurrence: { freq: 'daily', interval: 1, exceptions: [] },
    })
    const windows = awayWindows([series], 'Home', from, '2026-11-05T00:00:00+01:00')
    expect(windows).toHaveLength(3)
    expect(windows[1]).toEqual({ start: ms('2026-11-03T18:00:00+01:00'), end: ms('2026-11-04T08:00:00+01:00') })
  })

  it('skips cancelled away blocks', () => {
    expect(awayWindows([away('2026-11-04T08:00:00+01:00', '2026-11-05T08:00:00+01:00', ['Home'], { status: 'cancelled' })], 'Home', from, to)).toEqual([])
  })
})

describe('frozenNow', () => {
  const trip = [away('2026-11-04T08:00:00+01:00', '2026-11-06T18:00:00+01:00', ['Home'])]

  it('is frozen inside the block, with start inclusive and end exclusive', () => {
    expect(frozenNow(task(), trip, '2026-11-05T12:00:00+01:00')).toBe(true)
    expect(frozenNow(task(), trip, '2026-11-04T08:00:00+01:00')).toBe(true)
    expect(frozenNow(task(), trip, '2026-11-04T07:59:59+01:00')).toBe(false)
    expect(frozenNow(task(), trip, '2026-11-06T18:00:00+01:00')).toBe(false)
    expect(frozenNow(task(), trip, '2026-11-06T17:59:59+01:00')).toBe(true)
  })

  it('never freezes a task without a group, or of another group', () => {
    const plain = task()
    delete plain.group
    expect(frozenNow(plain, trip, '2026-11-05T12:00:00+01:00')).toBe(false)
    expect(frozenNow(task({ group: 'Uni' }), trip, '2026-11-05T12:00:00+01:00')).toBe(false)
  })

  it('matches the group case-insensitively', () => {
    expect(frozenNow(task({ group: 'home' }), [away('2026-11-04T08:00:00+01:00', '2026-11-06T18:00:00+01:00', ['HOME'])], '2026-11-05T12:00:00+01:00')).toBe(true)
  })

  it('is frozen inside a recurring away block', () => {
    const series = away('2026-11-02T18:00:00+01:00', '2026-11-03T08:00:00+01:00', ['Home'], { recurrence: { freq: 'daily', interval: 1, exceptions: [] } })
    expect(frozenNow(task(), [series], '2026-11-09T22:00:00+01:00')).toBe(true)
    expect(frozenNow(task(), [series], '2026-11-09T12:00:00+01:00')).toBe(false)
  })
})

describe('effectiveDue', () => {
  it('equals the plain due moment without away time', () => {
    expect(effectiveDue(task(), [])).toBe(nextDue(task()))
  })

  it('ignores away time before the last reset and after the due moment', () => {
    const blocks = [away('2026-10-20T08:00:00+02:00', '2026-10-25T08:00:00+02:00', ['Home']), away('2026-12-20T08:00:00+01:00', '2026-12-25T08:00:00+01:00', ['Home'])]
    expect(effectiveDue(task(), blocks)).toBe(nextDue(task()))
  })

  it('shifts by the full away time of a block inside the window', () => {
    const blocks = [away('2026-11-04T08:00:00+01:00', '2026-11-06T08:00:00+01:00', ['Home'])]
    expect(ms(effectiveDue(task(), blocks))).toBe(ms(nextDue(task())) + 48 * 3_600_000)
  })

  it('counts only the part of a block that starts before the reset', () => {
    const blocks = [away('2026-11-01T09:00:00+01:00', '2026-11-03T09:00:00+01:00', ['Home'])]
    expect(ms(effectiveDue(task(), blocks))).toBe(ms(nextDue(task())) + 24 * 3_600_000)
  })

  it('counts two overlapping away blocks once', () => {
    const blocks = [away('2026-11-04T08:00:00+01:00', '2026-11-06T08:00:00+01:00', ['Home']), away('2026-11-05T08:00:00+01:00', '2026-11-07T08:00:00+01:00', ['Home'])]
    expect(ms(effectiveDue(task(), blocks))).toBe(ms(nextDue(task())) + 72 * 3_600_000)
  })

  it('converges when the shifted due moment pulls in a later away block', () => {
    // Plain due 2026-11-09 09:00. First trip (1 day) pushes it to 11-10 09:00, which pulls in the second trip (1 day, 11-09 20:00 on) -> 11-11 09:00.
    const blocks = [away('2026-11-03T09:00:00+01:00', '2026-11-04T09:00:00+01:00', ['Home']), away('2026-11-09T20:00:00+01:00', '2026-11-10T20:00:00+01:00', ['Home'])]
    expect(ms(effectiveDue(task(), blocks))).toBe(ms('2026-11-11T09:00:00+01:00'))
  })

  it('shifts a recurring away block repeatedly', () => {
    const series = away('2026-11-02T18:00:00+01:00', '2026-11-03T08:00:00+01:00', ['Home'], { recurrence: { freq: 'daily', interval: 1, exceptions: [] } })
    // 14 h away per day leaves 10 h awake per day: a 7-day countdown takes 168 h of awake time.
    const due = ms(effectiveDue(task(), [series]))
    expect(due).toBeGreaterThan(ms(nextDue(task())) + 7 * 14 * 3_600_000)
    expect(due).toBeLessThan(ms(nextDue(task())) + 8 * 24 * 3_600_000 * 2)
  })

  it('is exact across the autumn DST change (25-hour day)', () => {
    const t = task({ interval: { unit: 'days', n: 1 }, lastReset: '2026-10-24T09:00:00+02:00' })
    expect(nextDue(t)).toBe('2026-10-25T09:00:00+01:00')
    const blocks = [away('2026-10-24T20:00:00+02:00', '2026-10-24T22:00:00+02:00', ['Home'])]
    expect(effectiveDue(t, blocks)).toBe('2026-10-25T11:00:00+01:00')
  })

  it('leaves a task without a group alone', () => {
    const plain = task()
    delete plain.group
    expect(effectiveDue(plain, [away('2026-11-04T08:00:00+01:00', '2026-11-06T08:00:00+01:00', ['Home'])])).toBe(nextDue(plain))
  })
})

describe('taskStatus', () => {
  const trip = [away('2026-11-04T08:00:00+01:00', '2026-11-06T18:00:00+01:00', ['Home'])]

  it('is waiting before the due moment, with a countdown to the effective due', () => {
    const s = taskStatus(task(), trip, '2026-11-03T09:00:00+01:00')
    expect(s.state).toBe('waiting')
    expect(s.countdown.due).toBe(false)
    expect(ms(s.due)).toBe(ms(nextDue(task())) + 58 * 3_600_000)
  })

  it('is due after the effective due moment', () => {
    expect(taskStatus(task(), [], '2026-11-09T09:00:00+01:00').state).toBe('due')
  })

  it('frozen wins over due and reports when the away block ends', () => {
    const t = task({ interval: { unit: 'days', n: 1 }, lastReset: '2026-11-02T09:00:00+01:00' })
    const s = taskStatus(t, trip, '2026-11-05T09:00:00+01:00')
    expect(s.state).toBe('frozen')
    expect(s.awayUntil).toBe('2026-11-06T18:00:00+01:00')
  })

  it('resumes where it paused after the block', () => {
    const s = taskStatus(task(), trip, '2026-11-06T18:00:00+01:00')
    expect(s.state).toBe('waiting')
  })
})

describe('groupsOf (FR-ORA-20)', () => {
  it('sorts groups, keeps the first spelling, and puts "No group" last', () => {
    const none = task()
    delete none.group
    expect(groupsOf([task({ group: 'Uni' }), none, task({ group: 'car' }), task({ group: 'CAR' }), task({ group: 'Home' })])).toEqual(['car', 'Home', 'Uni', NO_GROUP])
  })

  it('omits "No group" when every task has a group', () => {
    expect(groupsOf([task({ group: 'Home' })])).toEqual(['Home'])
    expect(groupsOf([])).toEqual([])
  })
})
