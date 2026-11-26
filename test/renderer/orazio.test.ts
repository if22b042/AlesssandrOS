import { describe, expect, it } from 'vitest'
import { addDays, addMonths, dateOf, dayLengthMinutes, isoAt, minutesOf, weekDates, weekStart } from '../../src/renderer/orazio/dates'
import { createSpan, endMinutes, minutesAtOffset, movedTimes, resizedTimes, snap } from '../../src/renderer/orazio/drag'
import { goalProgress, monthGrid, yearLayout } from '../../src/renderer/orazio/grids'
import { layoutDay, spanOnDay, windowsOnDay } from '../../src/renderer/orazio/layout'
import { parseOccurrenceId, planDelete, planEdit, fieldsOf } from '../../src/renderer/orazio/recurrence'
import { formatOrazioHash, parseOrazioHash, shiftRoute, visibleRange } from '../../src/renderer/orazio/route'
import { emptyStack, record, redo, targets, undo, type Edit } from '../../src/renderer/orazio/undo'
import type { Block, Constraint, Goal, Milestone } from '../../src/shared/types'

const ULID = '01HZZZZZZZZZZZZZZZZZZZZZZZ'

function block(id: string, start: string, end: string, extra: Partial<Block> = {}): Block {
  return {
    id,
    type: 'block',
    created: '2026-11-01T08:00:00+01:00',
    updated: '2026-11-01T08:00:00+01:00',
    device: 'test',
    title: id,
    start,
    end,
    kind: 'study',
    outdoor: false,
    source: 'manual',
    status: 'planned',
    ...extra,
  }
}

describe('dates', () => {
  it('starts the week on Monday', () => {
    expect(weekStart('2026-11-29')).toBe('2026-11-23') // Sunday
    expect(weekStart('2026-11-30')).toBe('2026-11-30') // Monday
    expect(weekDates('2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  })

  it('builds Vienna ISO times with the right offset', () => {
    expect(isoAt('2026-11-30', 9 * 60)).toBe('2026-11-30T09:00:00+01:00')
    expect(isoAt('2026-07-01', 9 * 60)).toBe('2026-07-01T09:00:00+02:00')
    expect(minutesOf('2026-07-01T09:30:00+02:00')).toBe(570)
    expect(dateOf('2026-11-30T23:30:00+01:00')).toBe('2026-11-30')
  })

  it('knows 23- and 25-hour days', () => {
    expect(dayLengthMinutes('2027-03-28')).toBe(23 * 60)
    expect(dayLengthMinutes('2026-10-25')).toBe(25 * 60)
    expect(dayLengthMinutes('2026-11-30')).toBe(24 * 60)
  })

  it('shifts months to the first of the month', () => {
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01')
    expect(addMonths('2026-01-31', -1)).toBe('2025-12-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('route', () => {
  it('parses view and date from the hash with fallbacks', () => {
    expect(parseOrazioHash('#orazio/month/2026-11-30', '2026-12-02')).toEqual({ view: 'month', date: '2026-11-30' })
    expect(parseOrazioHash('#orazio', '2026-12-02')).toEqual({ view: 'week', date: '2026-12-02' })
    expect(parseOrazioHash('#orazio/nope/2026-13-40', '2026-12-02')).toEqual({ view: 'week', date: '2026-12-02' })
    expect(formatOrazioHash({ view: 'week', date: '2026-11-30' })).toBe('orazio/week/2026-11-30')
  })

  it('shifts by the unit of the view', () => {
    expect(shiftRoute({ view: 'week', date: '2026-11-30' }, 1).date).toBe('2026-12-07')
    expect(shiftRoute({ view: 'day', date: '2026-11-30' }, -1).date).toBe('2026-11-29')
    expect(shiftRoute({ view: 'month', date: '2026-12-15' }, 1).date).toBe('2027-01-01')
    expect(shiftRoute({ view: 'year', date: '2026-06-15' }, -1).date).toBe('2025-01-01')
  })

  it('covers the whole month grid for the month view', () => {
    expect(visibleRange({ view: 'month', date: '2026-11-10' })).toEqual({ from: '2026-10-26', to: '2026-12-06' })
    expect(visibleRange({ view: 'year', date: '2026-11-10' })).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
})

describe('week grid layout', () => {
  const day = '2026-11-30'
  const span = (id: string, from: number, to: number) => ({ id, startMin: from, endMin: to })

  it('places a block by start and end as percent of 06:00-24:00', () => {
    const [p] = layoutDay([span('a', 9 * 60, 12 * 60)])
    expect(p?.top).toBeCloseTo(((9 * 60 - 360) / 1080) * 100)
    expect(p?.height).toBeCloseTo((180 / 1080) * 100)
    expect(p?.cols).toBe(1)
  })

  it('splits overlapping blocks into columns and leaves the rest full width', () => {
    const placed = layoutDay([span('a', 600, 720), span('b', 660, 780), span('c', 700, 740), span('d', 900, 960)])
    const by = Object.fromEntries(placed.map((p) => [p.id, p]))
    expect(by['a']).toMatchObject({ col: 0, cols: 3 })
    expect(by['b']).toMatchObject({ col: 1, cols: 3 })
    expect(by['c']).toMatchObject({ col: 2, cols: 3 })
    expect(by['d']).toMatchObject({ col: 0, cols: 1 })
  })

  it('reuses a freed column inside a cluster', () => {
    const placed = layoutDay([span('a', 600, 660), span('b', 630, 720), span('c', 660, 720)])
    const by = Object.fromEntries(placed.map((p) => [p.id, p]))
    expect(by['c']).toMatchObject({ col: 0, cols: 2 })
  })

  it('drops blocks wholly before 06:00 and clamps partly visible ones', () => {
    expect(layoutDay([span('night', 60, 300)])).toEqual([])
    const [p] = layoutDay([span('early', 300, 420)])
    expect(p?.top).toBe(0)
    expect(p?.height).toBeCloseTo((60 / 1080) * 100)
  })

  it('clamps blocks that cross midnight to each day', () => {
    const b = block('n', '2026-11-30T22:00:00+01:00', '2026-12-01T01:00:00+01:00')
    expect(spanOnDay(b, day)).toEqual({ id: 'n', startMin: 22 * 60, endMin: 1440 })
    expect(spanOnDay(b, '2026-12-01')).toEqual({ id: 'n', startMin: 0, endMin: 60 })
    expect(spanOnDay(b, '2026-12-02')).toBeNull()
    const toMidnight = block('m', '2026-11-30T22:00:00+01:00', '2026-12-01T00:00:00+01:00')
    expect(spanOnDay(toMidnight, day)?.endMin).toBe(1440)
    expect(spanOnDay(toMidnight, '2026-12-01')).toBeNull()
  })

  it('gives short blocks a 15 minute height', () => {
    const b = block('s', '2026-11-30T10:00:00+01:00', '2026-11-30T10:05:00+01:00')
    expect(spanOnDay(b, day)).toEqual({ id: 's', startMin: 600, endMin: 615 })
  })

  it('positions blocks on the 23-hour spring day and the 25-hour autumn day by wall clock', () => {
    const spring = block('s', '2027-03-28T01:30:00+01:00', '2027-03-28T03:30:00+02:00')
    expect(spanOnDay(spring, '2027-03-28')).toEqual({ id: 's', startMin: 90, endMin: 210 })
    const evening = block('e', '2027-03-28T20:00:00+02:00', '2027-03-28T21:00:00+02:00')
    expect(spanOnDay(evening, '2027-03-28')).toEqual({ id: 'e', startMin: 1200, endMin: 1260 })
    const autumn = block('a', '2026-10-25T02:30:00+02:00', '2026-10-25T02:30:00+01:00')
    expect(spanOnDay(autumn, '2026-10-25')).toEqual({ id: 'a', startMin: 150, endMin: 165 })
    const lateAutumn = block('l', '2026-10-25T23:00:00+01:00', '2026-10-26T00:00:00+01:00')
    expect(spanOnDay(lateAutumn, '2026-10-25')).toEqual({ id: 'l', startMin: 1380, endMin: 1440 })
  })

  it('draws constraint windows, wrapping sleep across midnight', () => {
    const sleep: Constraint = {
      id: 'c1', type: 'constraint', created: 'x', updated: 'x', device: 'd', label: 'Sleep',
      weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep',
    }
    const lunch: Constraint = { ...sleep, id: 'c2', label: 'Lunch', weekdays: [1], startTime: '12:30', endTime: '13:15', kind: 'meal' }
    const monday = windowsOnDay([sleep, lunch], '2026-11-30')
    expect(monday.map((w) => [w.label, w.startMin, w.endMin])).toEqual([
      ['Sleep', 1380, 1440],
      ['Sleep', 0, 420],
      ['Lunch', 750, 795],
    ])
    expect(windowsOnDay([lunch], '2026-12-01')).toEqual([])
    const onlySundayNight = windowsOnDay([{ ...sleep, weekdays: [7] }], '2026-11-30')
    expect(onlySundayNight.map((w) => [w.startMin, w.endMin])).toEqual([[0, 420]])
  })
})

describe('snap and drag math', () => {
  it('snaps to 15 minutes', () => {
    expect(snap(7)).toBe(0)
    expect(snap(8)).toBe(15)
    expect(snap(547)).toBe(540)
    expect(snap(553)).toBe(555)
  })

  it('maps a pointer offset to snapped minutes inside the grid', () => {
    expect(minutesAtOffset(0, 1080)).toBe(360)
    expect(minutesAtOffset(540, 1080)).toBe(900)
    expect(minutesAtOffset(-50, 1080)).toBe(360)
    expect(minutesAtOffset(9999, 1080)).toBe(1440)
    expect(minutesAtOffset(100, 0)).toBe(360)
  })

  it('creates a span in either drag direction, an hour on a plain click, 15 minutes at least', () => {
    expect(createSpan('2026-11-30', 600, 690)).toEqual({ date: '2026-11-30', startMin: 600, endMin: 690 })
    expect(createSpan('2026-11-30', 690, 600)).toEqual({ date: '2026-11-30', startMin: 600, endMin: 690 })
    expect(createSpan('2026-11-30', 600, 600)).toEqual({ date: '2026-11-30', startMin: 600, endMin: 660 })
    expect(createSpan('2026-11-30', 1410, 1440)).toEqual({ date: '2026-11-30', startMin: 1410, endMin: 1440 })
    expect(createSpan('2026-11-30', 1440, 1440)).toEqual({ date: '2026-11-30', startMin: 1380, endMin: 1440 })
  })

  it('moves by snapped minutes and days keeping the duration', () => {
    const t = movedTimes('2026-11-30T09:00:00+01:00', '2026-11-30T10:30:00+01:00', 37, 1)
    expect(t).toEqual({ start: '2026-12-01T09:30:00+01:00', end: '2026-12-01T11:00:00+01:00' })
  })

  it('keeps the real duration when a move crosses the DST change and stays inside the day', () => {
    const t = movedTimes('2027-03-27T09:00:00+01:00', '2027-03-27T10:00:00+01:00', 0, 1)
    expect(t).toEqual({ start: '2027-03-28T09:00:00+02:00', end: '2027-03-28T10:00:00+02:00' })
    const late = movedTimes('2026-11-30T22:00:00+01:00', '2026-11-30T23:00:00+01:00', 600, 0)
    expect(late.start).toBe('2026-11-30T23:45:00+01:00')
  })

  it('resizes the end by snap, never below 15 minutes', () => {
    const start = '2026-11-30T09:00:00+01:00'
    const end = '2026-11-30T10:00:00+01:00'
    expect(resizedTimes(start, end, 11 * 60 + 7)).toEqual({ start, end: '2026-11-30T11:00:00+01:00' })
    expect(resizedTimes(start, end, 9 * 60 + 2).end).toBe('2026-11-30T09:15:00+01:00')
    expect(resizedTimes(start, end, 8 * 60).end).toBe('2026-11-30T09:15:00+01:00')
    expect(endMinutes(start, '2026-12-01T00:00:00+01:00')).toBe(1440)
    expect(endMinutes(start, end)).toBe(600)
  })
})

describe('recurrence edit decisions', () => {
  const series = block(ULID, '2026-11-30T09:00:00+01:00', '2026-11-30T10:00:00+01:00', {
    title: 'Analysis lecture',
    kind: 'lecture',
    goal: 'g1',
    recurrence: { freq: 'weekly', interval: 1, byWeekday: [1, 3], exceptions: [] },
  })
  const occurrence = (date: string): Block => {
    const { recurrence: _r, ...rest } = series
    void _r
    return { ...rest, id: `${series.id}@${date}`, seriesId: series.id, start: `${date}T09:00:00+01:00`, end: `${date}T10:00:00+01:00` }
  }
  const ids = () => 'NEWID'

  it('parses occurrence ids', () => {
    expect(parseOccurrenceId(`${ULID}@2026-12-02`)).toEqual({ seriesId: ULID, date: '2026-12-02' })
    expect(parseOccurrenceId(ULID)).toBeNull()
  })

  it('writes a plain block directly', () => {
    const plain = block('p', '2026-11-30T09:00:00+01:00', '2026-11-30T10:00:00+01:00', { goal: 'g1' })
    const plan = planEdit({ target: plain, series: undefined, scope: 'this', newId: ids, fields: { ...fieldsOf(plain), title: 'New', goal: undefined as never } })
    expect(plan.remove).toEqual([])
    expect(plan.put).toHaveLength(1)
    expect(plan.put[0]?.title).toBe('New')
    expect(plan.put[0]).not.toHaveProperty('goal')
  })

  it('"this one" on the same day materialises an instance and leaves the series alone', () => {
    const target = occurrence('2026-12-02')
    const fields = { ...fieldsOf(target), title: 'Moved to room B', location: 'B' }
    const plan = planEdit({ target, series, scope: 'this', newId: ids, fields })
    expect(plan.put).toHaveLength(1)
    const [instance] = plan.put
    expect(instance).toMatchObject({ id: 'NEWID', seriesId: ULID, title: 'Moved to room B', location: 'B', goal: 'g1' })
    expect(instance).not.toHaveProperty('recurrence')
  })

  it('"this one" moved to another day also adds the original date to the exceptions', () => {
    const target = occurrence('2026-12-02')
    const fields = { ...fieldsOf(target), start: '2026-12-03T14:00:00+01:00', end: '2026-12-03T15:00:00+01:00' }
    const plan = planEdit({ target, series, scope: 'this', newId: ids, fields })
    expect(plan.put).toHaveLength(2)
    expect(plan.put[0]).toMatchObject({ id: 'NEWID', seriesId: ULID, start: '2026-12-03T14:00:00+01:00' })
    expect(plan.put[1]?.id).toBe(ULID)
    expect(plan.put[1]?.recurrence?.exceptions).toEqual(['2026-12-02'])
  })

  it('"the whole series" changes the time of day for every occurrence', () => {
    const target = occurrence('2026-12-02')
    const fields = { ...fieldsOf(target), title: 'Analysis', start: '2026-12-02T10:00:00+01:00', end: '2026-12-02T11:30:00+01:00' }
    const plan = planEdit({ target, series, scope: 'series', newId: ids, fields })
    expect(plan.put).toHaveLength(1)
    expect(plan.put[0]).toMatchObject({ id: ULID, title: 'Analysis', start: '2026-11-30T10:00:00+01:00', end: '2026-11-30T11:30:00+01:00', status: 'planned' })
    expect(plan.put[0]?.recurrence?.byWeekday).toEqual([1, 3])
  })

  it('"the whole series" moved by a day shifts the weekdays too', () => {
    const target = occurrence('2026-12-02')
    const fields = { ...fieldsOf(target), start: '2026-12-03T09:00:00+01:00', end: '2026-12-03T10:00:00+01:00' }
    const plan = planEdit({ target, series, scope: 'series', newId: ids, fields })
    expect(plan.put[0]).toMatchObject({ start: '2026-12-01T09:00:00+01:00' })
    expect(plan.put[0]?.recurrence?.byWeekday).toEqual([2, 4])
  })

  it('a status change on one occurrence never touches the series status', () => {
    const target = occurrence('2026-12-02')
    const plan = planEdit({ target, series, scope: 'series', newId: ids, fields: { ...fieldsOf(target), status: 'done' } })
    expect(plan.put[0]?.status).toBe('planned')
  })

  it('edits an existing instance in place for "this one"', () => {
    const instance: Block = { ...occurrence('2026-12-02'), id: 'INST' }
    const plan = planEdit({ target: instance, series, scope: 'this', newId: ids, fields: { ...fieldsOf(instance), status: 'done' } })
    expect(plan.put).toHaveLength(1)
    expect(plan.put[0]).toMatchObject({ id: 'INST', status: 'done' })
  })

  it('deletes one occurrence by exception, the series by removing it', () => {
    const target = occurrence('2026-12-02')
    const one = planDelete({ target, series, scope: 'this' })
    expect(one.remove).toEqual([])
    expect(one.put[0]?.recurrence?.exceptions).toEqual(['2026-12-02'])
    expect(planDelete({ target, series, scope: 'series' })).toEqual({ put: [], remove: [ULID] })
    const instance: Block = { ...occurrence('2026-12-02'), id: 'INST' }
    expect(planDelete({ target: instance, series, scope: 'this' }).remove).toEqual(['INST'])
    expect(planDelete({ target: instance, series, scope: 'series' }).remove).toEqual([ULID, 'INST'])
    const plain = block('p', '2026-11-30T09:00:00+01:00', '2026-11-30T10:00:00+01:00')
    expect(planDelete({ target: plain, series: undefined, scope: 'this' })).toEqual({ put: [], remove: ['p'] })
  })
})

describe('month grid', () => {
  it('starts on Monday and carries ISO week numbers', () => {
    const weeks = monthGrid(2026, 11)
    expect(weeks.map((w) => w.week)).toEqual([44, 45, 46, 47, 48, 49])
    expect(weeks[0]?.days[0]).toEqual({ date: '2026-10-26', inMonth: false })
    expect(weeks[0]?.days[6]).toEqual({ date: '2026-11-01', inMonth: true })
    expect(weeks[5]?.days[0]).toEqual({ date: '2026-11-30', inMonth: true })
    expect(weeks[5]?.days[6]).toEqual({ date: '2026-12-06', inMonth: false })
  })

  it('handles the year boundary week (ISO week 53 and week 1)', () => {
    const dec = monthGrid(2026, 12)
    expect(dec.at(-1)?.week).toBe(53)
    expect(dec.at(-1)?.days[6]?.date).toBe('2027-01-03')
    expect(monthGrid(2027, 1)[0]?.week).toBe(53)
    expect(monthGrid(2027, 1)[1]?.week).toBe(1)
  })

  it('uses 4 rows for a February that starts on Monday', () => {
    expect(monthGrid(2027, 2)).toHaveLength(4)
  })
})

describe('year layout and progress', () => {
  const goal = (id: string, startDate: string, targetDate?: string): Goal => ({
    id, type: 'goal', created: 'x', updated: 'x', device: 'd', title: id, colour: 'goal-2', goalType: 'study', startDate,
    ...(targetDate ? { targetDate } : {}),
  })
  const milestone = (id: string, date: string): Milestone => ({ id, type: 'milestone', created: 'x', updated: 'x', device: 'd', title: id, date })

  it('places spans and marks as percent of the year and flags open ends', () => {
    const layout = yearLayout(2027, [goal('a', '2027-01-01', '2027-07-01'), goal('b', '2026-10-01'), goal('c', '2025-01-01', '2026-06-01')], [milestone('m', '2027-07-02'), milestone('old', '2026-07-02')], '2027-01-01')
    expect(layout.spans.map((s) => s.id)).toEqual(['a', 'b'])
    expect(layout.spans[0]?.left).toBe(0)
    expect(layout.spans[0]?.width).toBeCloseTo((182 / 365) * 100, 1)
    expect(layout.spans[1]).toMatchObject({ left: 0, width: 100, openStart: true, openEnd: true })
    expect(layout.marks.map((m) => m.id)).toEqual(['m'])
    expect(layout.marks[0]?.left).toBeCloseTo((182 / 365) * 100, 1)
    expect(layout.today).toBe(0)
    expect(layout.months).toHaveLength(12)
    expect(yearLayout(2027, [], [], '2028-02-01').today).toBeNull()
  })

  it('sums planned and done minutes per goal, series included, skipping cancelled', () => {
    const blocks = [
      block('a', '2026-11-30T09:00:00+01:00', '2026-11-30T10:00:00+01:00', { goal: 'g1', status: 'done' }),
      block('b', '2026-12-01T09:00:00+01:00', '2026-12-01T10:30:00+01:00', { goal: 'g1' }),
      block('c', '2026-12-01T12:00:00+01:00', '2026-12-01T13:00:00+01:00', { goal: 'g1', status: 'cancelled' }),
      block('d', '2026-12-02T12:00:00+01:00', '2026-12-02T13:00:00+01:00'),
      block(ULID, '2026-11-30T18:00:00+01:00', '2026-11-30T19:00:00+01:00', {
        goal: 'g2', recurrence: { freq: 'daily', interval: 1, exceptions: [] },
      }),
    ]
    const progress = goalProgress(blocks, '2026-11-30', '2026-12-06')
    expect(progress.get('g1')).toEqual({ plannedMin: 150, doneMin: 60 })
    expect(progress.get('g2')).toEqual({ plannedMin: 7 * 60, doneMin: 0 })
    expect(progress.size).toBe(2)
  })
})

describe('undo stack', () => {
  const edit = (label: string): Edit<string> => ({ label, changes: [{ type: 'block', id: label, before: 'old', after: label }] })

  it('undoes and redoes in order and clears redo on a new edit', () => {
    let stack = emptyStack<string>()
    stack = record(stack, edit('a'))
    stack = record(stack, edit('b'))
    const first = undo(stack)
    expect(first?.edit.label).toBe('b')
    stack = first!.stack
    expect(redo(stack)?.edit.label).toBe('b')
    stack = record(stack, edit('c'))
    expect(redo(stack)).toBeNull()
    expect(undo(stack)?.edit.label).toBe('c')
  })

  it('keeps only the last 20 edits', () => {
    let stack = emptyStack<string>()
    for (let i = 0; i < 25; i++) stack = record(stack, edit(String(i)))
    expect(stack.past).toHaveLength(20)
    expect(stack.past[0]?.label).toBe('5')
  })

  it('returns null on an empty stack and ignores empty edits', () => {
    expect(undo(emptyStack())).toBeNull()
    expect(redo(emptyStack())).toBeNull()
    expect(record(emptyStack<string>(), { label: 'x', changes: [] }).past).toHaveLength(0)
  })

  it('reports the value each change goes back to', () => {
    expect(targets(edit('a'), 'undo')).toEqual([{ type: 'block', id: 'a', value: 'old' }])
    expect(targets(edit('a'), 'redo')).toEqual([{ type: 'block', id: 'a', value: 'a' }])
  })
})
