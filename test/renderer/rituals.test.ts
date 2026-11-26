import { describe, expect, it } from 'vitest'
import { alarmTime, clockText, duration, figure, isoWeekday, ratio, shiftDate, sleepStartingOn, viewFromHash, weekStartOf } from '../../src/renderer/rituals/format'
import { canApply, describe as describeSuggestion } from '../../src/renderer/rituals/suggestions'
import type { Constraint } from '../../src/shared/types'

const sleep = (over: Partial<Constraint> = {}): Constraint => ({
  id: '01JABCDEFGHJKMNPQRSTVWXYZ0',
  type: 'constraint',
  created: '2026-11-01T00:00:00+01:00',
  updated: '2026-11-01T00:00:00+01:00',
  device: 'pc',
  label: 'Sleep',
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  startTime: '23:00',
  endTime: '07:00',
  kind: 'sleep',
  ...over,
})

describe('figures', () => {
  it('formats hours and minutes with units', () => {
    expect(figure(200)).toBe('3:20')
    expect(figure(0)).toBe('0:00')
    expect(figure(-5)).toBe('0:00')
    expect(duration(45)).toBe('45 min')
    expect(duration(125)).toBe('2 h 05 min')
    expect(clockText(-30)).toBe('23:30')
    expect(ratio(5, 0)).toBe(0)
    expect(ratio(15, 10)).toBe(1)
  })
})

describe('dates and routes', () => {
  it('shifts dates across month ends and finds Mondays', () => {
    expect(shiftDate('2026-11-30', 1)).toBe('2026-12-01')
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28')
    expect(weekStartOf('2026-11-29')).toBe('2026-11-23')
    expect(isoWeekday('2026-11-29')).toBe(7)
    expect(isoWeekday('2026-11-23')).toBe(1)
  })
  it('reads the sub route of #alessandro', () => {
    expect(viewFromHash('#alessandro/evening')).toBe('evening')
    expect(viewFromHash('#alessandro/catch-up')).toBe('catch-up')
    expect(viewFromHash('#alessandro')).toBeUndefined()
    expect(viewFromHash('#alessandro/nope')).toBeUndefined()
  })
})

describe('alarm line (FR-AL-13)', () => {
  it('is the first block minus 60 minutes', () => {
    expect(alarmTime(9 * 60).text).toBe('08:00')
    expect(alarmTime(30).text).toBe('23:30')
  })
  it('flags an alarm inside the sleep window and not one after it', () => {
    const window = sleepStartingOn([sleep()], '2026-11-26')
    expect(window).toEqual({ startMin: 1380, endMin: 420 })
    expect(alarmTime(7 * 60 + 30, window)).toMatchObject({ text: '06:30', cutsSleep: true })
    expect(alarmTime(8 * 60 + 30, window)).toMatchObject({ text: '07:30', cutsSleep: false })
    expect(alarmTime(8 * 60, window).cutsSleep).toBe(false)
  })
  it('uses only sleep windows that start that weekday', () => {
    expect(sleepStartingOn([sleep({ weekdays: [1] })], '2026-11-26')).toBeUndefined()
    expect(sleepStartingOn([sleep({ kind: 'meal' })], '2026-11-26')).toBeUndefined()
  })
})

describe('suggestion cards', () => {
  const title = (id: string): string | undefined => (id === 'B1' ? 'Lecture' : undefined)
  it('describes each kind plainly', () => {
    expect(describeSuggestion({ kind: 'new-block', payload: { title: 'Revision', start: '2026-11-26T16:00:00+01:00' } }, title)).toBe('Add Revision at 16:00')
    expect(describeSuggestion({ kind: 'calendar-change', payload: { blockId: 'B1@2026-11-26', start: '2026-11-26T14:00:00+01:00' } }, title)).toBe('Move Lecture to 14:00')
    expect(describeSuggestion({ kind: 'todo', payload: { project: 'Web', text: 'Fix footer' } }, title)).toBe('Add to Web: Fix footer')
    expect(describeSuggestion({ kind: 'recurring-reset', payload: { taskId: 'x' } }, title)).toBe('Mark a recurring task as done')
  })
  it('knows which cards Accept can handle', () => {
    expect(canApply({ kind: 'new-block', payload: { block: { title: 'Dinner', start: '2026-11-26T19:00:00+01:00' } } })).toBe(true)
    expect(canApply({ kind: 'calendar-change', payload: { origin: 'weather', blockId: 'B1' } })).toBe(false)
    expect(canApply({ kind: 'todo', payload: { project: 'Web' } })).toBe(false)
  })
})
