import { describe, expect, it } from 'vitest'
import { concreteBlocks, dayTotals, missedBlocks } from '../../src/shared/rituals'
import { awayWindows } from '../../src/shared/tasks'
import { blockSchema } from '../../src/shared/types'
import type { Block, RecurringTask } from '../../src/shared/types'
import { allDayBars, allDayRange, allDayTimes, dayCount, inRange, rangeLabel, selectRange, timedInRange } from '../../src/renderer/orazio/allDay'
import { weekDates } from '../../src/renderer/orazio/dates'
import { dayTotal, layoutDay, overlapping, spanOnDay } from '../../src/renderer/orazio/layout'
import { allDayMenu, daysMenu, type AllDayOps } from '../../src/renderer/orazio/menus'
import { fieldsOf, planEdit } from '../../src/renderer/orazio/recurrence'
import { planDrop } from '../../src/renderer/orazio/tasks'
import { allDayToday, todaysBlocks } from '../../src/renderer/lib/today'

const meta = { created: '2026-11-01T10:00:00+01:00', updated: '2026-11-01T10:00:00+01:00', device: 'test' }
const trip = (id: string, from: string, to: string, extra: Partial<Block> = {}): Block => ({
  ...meta,
  id,
  type: 'block',
  title: `Trip ${id}`,
  ...allDayTimes({ from, to }),
  kind: 'other',
  outdoor: false,
  source: 'manual',
  status: 'planned',
  allDay: true,
  ...extra,
})
const timed = (id: string, start: string, end: string): Block => ({ ...meta, id, type: 'block', title: id, start, end, kind: 'study', outdoor: false, source: 'manual', status: 'planned' })

describe('all-day times and ranges', () => {
  it('runs from 00:00 of the first day to 00:00 after the last, in Vienna time', () => {
    expect(allDayTimes({ from: '2026-12-01', to: '2026-12-03' })).toEqual({ start: '2026-12-01T00:00:00+01:00', end: '2026-12-04T00:00:00+01:00' })
  })

  it('stays on midnight across the spring DST change (offset +01:00 to +02:00)', () => {
    const times = allDayTimes({ from: '2026-03-28', to: '2026-03-30' })
    expect(times).toEqual({ start: '2026-03-28T00:00:00+01:00', end: '2026-03-31T00:00:00+02:00' })
    expect(allDayRange(times)).toEqual({ from: '2026-03-28', to: '2026-03-30' })
  })

  it('stays on midnight across the autumn DST change', () => {
    const times = allDayTimes({ from: '2026-10-24', to: '2026-10-26' })
    expect(times.start).toBe('2026-10-24T00:00:00+02:00')
    expect(times.end).toBe('2026-10-27T00:00:00+01:00')
    expect(allDayRange(times)).toEqual({ from: '2026-10-24', to: '2026-10-26' })
  })

  it('a one-day entry covers exactly that day', () => {
    expect(allDayRange(allDayTimes({ from: '2026-12-05', to: '2026-12-05' }))).toEqual({ from: '2026-12-05', to: '2026-12-05' })
  })
})

describe('day range selection', () => {
  it('orders the two ends and keeps the day it started from as anchor', () => {
    expect(selectRange('2026-12-03', '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-03', anchor: '2026-12-03' })
    expect(selectRange('2026-12-01', '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-03', anchor: '2026-12-01' })
  })

  it('counts and tests days inclusively', () => {
    const range = selectRange('2026-12-01', '2026-12-03')
    expect(dayCount(range)).toBe(3)
    expect(inRange('2026-12-03', range)).toBe(true)
    expect(inRange('2026-12-04', range)).toBe(false)
  })

  it('labels a range for the menu title', () => {
    expect(rangeLabel({ from: '2026-12-01', to: '2026-12-03' })).toBe('Tue 1 – Thu 3 Dec, 3 days')
    expect(rangeLabel({ from: '2026-11-30', to: '2026-12-03' })).toBe('Mon 30 Nov – Thu 3 Dec, 4 days')
    expect(rangeLabel({ from: '2026-12-01', to: '2026-12-01' })).toBe('Tue 1 Dec')
  })
})

describe('all-day bars of a week row', () => {
  const week = weekDates('2026-12-02')

  it('clips an entry to the shown days and squares the open ends', () => {
    const [bar] = allDayBars([trip('a', '2026-11-28', '2026-12-02')], week)
    expect(bar).toMatchObject({ startCol: 0, endCol: 2, lane: 0, openStart: true, openEnd: false })
    const [late] = allDayBars([trip('b', '2026-12-05', '2026-12-10')], week)
    expect(late).toMatchObject({ startCol: 5, endCol: 6, openStart: false, openEnd: true })
  })

  it('stacks overlapping entries in lanes and reuses a lane once it is free', () => {
    const bars = allDayBars([trip('a', '2026-11-30', '2026-12-02'), trip('b', '2026-12-02', '2026-12-04'), trip('c', '2026-12-03', '2026-12-05')], week)
    expect(bars.map((b) => [b.block.id, b.lane])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0],
    ])
  })

  it('puts the longer entry first when two start together, and leaves out entries outside the row and timed blocks', () => {
    const bars = allDayBars([trip('short', '2026-12-01', '2026-12-01'), trip('long', '2026-12-01', '2026-12-04'), trip('away', '2026-12-20', '2026-12-22'), timed('t', '2026-12-01T09:00:00+01:00', '2026-12-01T10:00:00+01:00')], week)
    expect(bars.map((b) => b.block.id)).toEqual(['long', 'short'])
    expect(bars.map((b) => b.lane)).toEqual([0, 1])
  })
})

describe('all-day entries stay out of the timed grid', () => {
  const vacation = trip('v', '2026-12-01', '2026-12-03')

  it('has no span on any day, no weight in day totals and does not overlap timed blocks', () => {
    expect(spanOnDay(vacation, '2026-12-01')).toBeNull()
    expect(layoutDay([])).toEqual([])
    const lecture = timed('l', '2026-12-01T09:00:00+01:00', '2026-12-01T10:00:00+01:00')
    expect(dayTotal([vacation, lecture], '2026-12-01')).toBe(60)
    expect(overlapping([vacation, lecture], Date.parse('2026-12-01T09:30:00+01:00'), Date.parse('2026-12-01T09:45:00+01:00')).map((b) => b.id)).toEqual(['l'])
  })

  it('counts the timed blocks a vacation covers, for the calm note', () => {
    const blocks = [timed('a', '2026-12-02T09:00:00+01:00', '2026-12-02T10:00:00+01:00'), timed('b', '2026-12-03T22:00:00+01:00', '2026-12-04T01:00:00+01:00'), timed('c', '2026-12-08T09:00:00+01:00', '2026-12-08T10:00:00+01:00'), vacation]
    expect(timedInRange(blocks, { from: '2026-12-01', to: '2026-12-03' })).toBe(2)
  })

  it('is not a missed block, a planned minute or a timed line on Home, and shows as one line', () => {
    const now = Date.parse('2026-12-02T12:00:00+01:00')
    expect(missedBlocks([vacation], '2026-12-10T12:00:00+01:00', () => 'none')).toEqual([])
    expect(dayTotals([vacation], {}, '2026-12-01').plannedMinutes).toBe(0)
    expect(todaysBlocks([vacation], now)).toEqual([])
    expect(allDayToday([vacation], now)?.id).toBe('v')
    expect(allDayToday([vacation], Date.parse('2026-12-04T12:00:00+01:00'))).toBeUndefined()
  })
})

describe('free all-day entries and tasks', () => {
  const task: RecurringTask = { ...meta, id: 't1', type: 'recurring-task', title: 'Water plants', interval: { unit: 'days', n: 3 }, lastReset: '2026-11-02T09:00:00+01:00', group: 'Home' }

  it('a free all-day entry without awayFrom does not refuse a task drop', () => {
    expect(planDrop(task, [trip('v', '2026-12-01', '2026-12-03', { free: true })], [], '2026-12-02', 9 * 60).ok).toBe(true)
  })

  it('one that says away from Home freezes the task for those days', () => {
    const away = trip('v', '2026-12-01', '2026-12-03', { awayFrom: ['Home'] })
    expect(planDrop(task, [away], [], '2026-12-02', 9 * 60).ok).toBe(false)
    expect(awayWindows([away], 'Home', '2026-12-01T00:00:00+01:00', '2026-12-04T00:00:00+01:00')).toHaveLength(1)
  })
})

describe('saving and the schema', () => {
  it('validates with and without the new fields, and keeps them through an edit', () => {
    const entry = trip('v', '2026-12-01', '2026-12-03', { free: true, id: '01JDXK2V8M3QZ7R5T9WBN4C6HA' })
    expect(blockSchema.safeParse(entry).success).toBe(true)
    const old: Record<string, unknown> = { ...entry }
    delete old['allDay']
    delete old['free']
    expect(blockSchema.safeParse(old).success).toBe(true)
    const fields = fieldsOf(entry)
    expect(fields).toMatchObject({ allDay: true, free: true })
    const [put] = planEdit({ target: entry, series: undefined, fields: { ...fields, title: 'Renamed' }, scope: 'this', newId: () => 'x' }).put
    expect(put).toMatchObject({ title: 'Renamed', allDay: true, free: true })
  })

  it('turning "blocks planning" on removes the free flag', () => {
    const entry = trip('v', '2026-12-01', '2026-12-03', { free: true })
    const fields = fieldsOf(entry)
    delete fields.free
    const [put] = planEdit({ target: entry, series: undefined, fields, scope: 'this', newId: () => 'x' }).put
    expect(put?.free).toBeUndefined()
    expect(concreteBlocks([put as Block], '2026-12-01', '2026-12-03')).toHaveLength(1)
  })
})

describe('menus', () => {
  const calls: string[] = []
  const ops: AllDayOps = {
    add: (kind, range) => calls.push(`add ${kind} ${range.from}`),
    edit: (_b, rename) => calls.push(rename ? 'rename' : 'edit'),
    toggleBlocking: () => calls.push('toggle'),
    remove: () => calls.push('remove'),
    clear: () => calls.push('clear'),
  }
  const ids = (items: readonly { kind?: string; id?: string }[]): string[] => items.map((i) => (i.kind === 'separator' ? '-' : (i.id ?? '')))
  const checkedOf = (item: unknown): boolean | undefined => (item as { checked?: boolean } | undefined)?.checked

  it('offers vacation, all-day event, separator and clear for a selection; no clear for a single day', () => {
    const menu = daysMenu({ from: '2026-12-01', to: '2026-12-03' }, ops, true)
    expect(menu.title).toBe('Tue 1 – Thu 3 Dec, 3 days')
    expect(ids(menu.items)).toEqual(['vacation', 'all-day', '-', 'clear'])
    expect(ids(daysMenu({ from: '2026-12-01', to: '2026-12-01' }, ops, false).items)).toEqual(['vacation', 'all-day'])
    ;(menu.items[0] as { onSelect: () => void }).onSelect()
    expect(calls).toContain('add vacation 2026-12-01')
  })

  it('a bar menu edits, renames, toggles blocking (checked when it blocks) and deletes', () => {
    const menu = allDayMenu(trip('v', '2026-12-01', '2026-12-03'), ops)
    expect(ids(menu.items)).toEqual(['edit', 'rename', 'blocks-planning', '-', 'delete'])
    expect(checkedOf(menu.items[2])).toBe(true)
    expect(checkedOf(allDayMenu(trip('v', '2026-12-01', '2026-12-03', { free: true }), ops).items[2])).toBe(false)
  })
})
