import { describe, expect, it } from 'vitest'
import {
  atTime,
  changeVerb,
  copyOf,
  defaultMinutes,
  duplicateTimes,
  lengthMinutes,
  onDate,
  planMany,
  setLength,
  shiftTimes,
  toggledDone,
  withGoal,
  withKind,
  withStatus,
} from '../../src/renderer/orazio/blockActions'
import { DEFAULT_PREFS, gridOf, resolvePrefs, weekColumns } from '../../src/renderer/orazio/calendarPrefs'
import { instantAt, isoAt } from '../../src/renderer/orazio/dates'
import { endMinutes, minutesAtOffset, movedTimes, resizedStart, resizedTimes, snap } from '../../src/renderer/orazio/drag'
import { durationLabel, durationSpoken } from '../../src/renderer/orazio/format'
import { miniMonth } from '../../src/renderer/orazio/grids'
import { dayTotal, DEFAULT_GRID, gridBox, hiddenOutside, layoutDay, overlapping, placeCard, spanOnDay, windowBox } from '../../src/renderer/orazio/layout'
import { blockMenu, type BlockOps } from '../../src/renderer/orazio/menus'
import { parseQuickAdd, previewOf } from '../../src/renderer/orazio/quickAdd'
import { fieldsOf } from '../../src/renderer/orazio/recurrence'
import { shortcutFor, type KeyLike } from '../../src/renderer/orazio/shortcuts'
import type { MenuEntry } from '../../src/renderer/ui/contextMenu'
import type { Block, Goal } from '../../src/shared/types'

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

const D = '2026-11-30'
const at = (h: number, m = 0): string => isoAt(D, h * 60 + m)

describe('blockActions: times', () => {
  const t = { start: at(10), end: at(11, 30) }

  it('duplicates right after the original with the same length', () => {
    expect(duplicateTimes(t)).toEqual({ start: at(11, 30), end: at(13) })
  })

  it('duplicates to the next day, same time, when the copy would cross midnight', () => {
    const late = { start: at(23), end: isoAt('2026-12-01', 0) }
    expect(duplicateTimes(late)).toEqual({ start: isoAt('2026-12-01', 23 * 60), end: isoAt('2026-12-02', 0) })
    const evening = { start: at(22), end: at(23, 30) }
    expect(duplicateTimes(evening)).toEqual({ start: isoAt('2026-12-01', 22 * 60), end: isoAt('2026-12-01', 23 * 60 + 30) })
  })

  it('shifts by minutes inside the day and by days at the same time of day', () => {
    expect(shiftTimes(t, -15)).toEqual({ start: at(9, 45), end: at(11, 15) })
    expect(shiftTimes(t, 60)).toEqual({ start: at(11), end: at(12, 30) })
    expect(shiftTimes(t, 0, 1)).toEqual({ start: isoAt('2026-12-01', 600), end: isoAt('2026-12-01', 690) })
    expect(shiftTimes(t, 0, 7).start).toBe(isoAt('2026-12-07', 600))
    // Earlier than midnight stays on the same day.
    expect(shiftTimes({ start: at(0), end: at(1) }, -15).start).toBe(at(0))
  })

  it('keeps odd start minutes when shifting days (no snapping)', () => {
    expect(shiftTimes({ start: at(7, 5), end: at(8, 5) }, 0, 1).start).toBe(isoAt('2026-12-01', 7 * 60 + 5))
  })

  it('keeps the wall-clock time across the DST change', () => {
    const before = { start: isoAt('2026-10-24', 600), end: isoAt('2026-10-24', 660) }
    expect(shiftTimes(before, 0, 7).start).toBe(isoAt('2026-10-31', 600))
    expect(shiftTimes({ start: isoAt('2026-10-25', 600), end: isoAt('2026-10-25', 660) }, 0, -1).start).toBe(isoAt('2026-10-24', 600))
  })

  it('moves to a date or a time on a date, keeping the length', () => {
    expect(onDate(t, '2026-12-03')).toEqual({ start: isoAt('2026-12-03', 600), end: isoAt('2026-12-03', 690) })
    expect(atTime(t, '2026-12-03', 8 * 60)).toEqual({ start: isoAt('2026-12-03', 480), end: isoAt('2026-12-03', 570) })
  })

  it('sets a length from the start, at least 15 minutes', () => {
    expect(setLength(t, 45).end).toBe(at(10, 45))
    expect(lengthMinutes(setLength(t, 5))).toBe(15)
    expect(lengthMinutes(t)).toBe(90)
  })

  it('has default lengths per kind', () => {
    expect(defaultMinutes('study')).toBe(90)
    expect(defaultMinutes('lecture')).toBe(90)
    expect(defaultMinutes('training')).toBe(60)
    expect(defaultMinutes('appointment')).toBe(60)
    expect(defaultMinutes('project')).toBe(90)
    expect(defaultMinutes('game')).toBe(60)
    expect(defaultMinutes('other')).toBe(60)
  })

  it('names the change', () => {
    expect(changeVerb(t, shiftTimes(t, 60))).toBe('Moved')
    expect(changeVerb(t, setLength(t, 30))).toBe('Resized')
  })
})

describe('blockActions: fields', () => {
  const rule = { freq: 'weekly' as const, interval: 1, byWeekday: [1], exceptions: [] }
  const source = block('lecture', at(10), at(11), { goal: 'g1', location: 'HS 1', recurrence: rule, taskId: 'task1', seriesId: 'series1', status: 'done', awayFrom: ['Home'] })

  it('copies carry no series, recurrence, task link or status', () => {
    const copy = copyOf(fieldsOf(source), { start: at(12), end: at(13) })
    expect(copy).toMatchObject({ title: 'lecture', goal: 'g1', location: 'HS 1', status: 'planned', start: at(12), awayFrom: ['Home'] })
    expect(copy).not.toHaveProperty('recurrence')
    expect(copy).not.toHaveProperty('seriesId')
    expect(copy).not.toHaveProperty('taskId')
  })

  it('sets status, kind and goal without touching the rest', () => {
    const f = fieldsOf(source)
    expect(withStatus(f, 'skipped').status).toBe('skipped')
    expect(withKind(f, 'game').kind).toBe('game')
    expect(withGoal(f, 'g2').goal).toBe('g2')
    expect(withGoal(f, undefined)).not.toHaveProperty('goal')
    expect(f.goal).toBe('g1')
  })

  it('toggles done and planned', () => {
    expect(toggledDone('planned')).toBe('done')
    expect(toggledDone('done')).toBe('planned')
    expect(toggledDone('auto-done')).toBe('planned')
    expect(toggledDone('skipped')).toBe('done')
  })
})

describe('blockActions: planMany', () => {
  const series = block('S', at(9), at(10), { recurrence: { freq: 'daily', interval: 1, exceptions: [] } })
  const a = block('S@2026-11-30', at(9), at(10), { seriesId: 'S' })
  const b = block('S@2026-12-01', isoAt('2026-12-01', 540), isoAt('2026-12-01', 600), { seriesId: 'S' })
  const plain = block('P', at(14), at(15))
  let n = 0
  const newId = (): string => `new${++n}`
  const seriesOf = (x: Block): Block | undefined => (x.seriesId === 'S' ? series : undefined)

  it('changes occurrences of one series separately without losing an exception', () => {
    const plan = planMany({ targets: [a, b], seriesOf, newId, fields: (x) => withTimes(fieldsOf(x), shiftTimes(x, 0, 1)) })
    const updatedSeries = plan.put.find((p) => p.id === 'S')
    expect(updatedSeries?.recurrence?.exceptions).toEqual(['2026-11-30', '2026-12-01'])
    expect(plan.put.filter((p) => p.seriesId === 'S')).toHaveLength(2)
    expect(plan.remove).toEqual([])
  })

  it('deletes several blocks, occurrences by exception', () => {
    const plan = planMany({ targets: [a, plain, b], seriesOf, newId, fields: () => null })
    expect(plan.remove).toEqual(['P'])
    expect(plan.put).toHaveLength(1)
    expect(plan.put[0]?.recurrence?.exceptions).toEqual(['2026-11-30', '2026-12-01'])
  })
})

function withTimes(fields: ReturnType<typeof fieldsOf>, times: { start: string; end: string }): ReturnType<typeof fieldsOf> {
  return { ...fields, ...times }
}

describe('drag: resize from the top and fine snapping', () => {
  it('moves the start, snapped, keeping the end', () => {
    expect(resizedStart(at(10), at(12), 9 * 60 + 30)).toEqual({ start: at(9, 30), end: at(12) })
    expect(resizedStart(at(10), at(12), 9 * 60 + 33, 5)).toEqual({ start: at(9, 35), end: at(12) })
  })

  it('never makes a block shorter than 15 minutes', () => {
    expect(resizedStart(at(10), at(11), 11 * 60)).toEqual({ start: at(10, 45), end: at(11) })
  })

  it('snaps to 5 minutes when asked', () => {
    expect(snap(7, 5)).toBe(5)
    expect(movedTimes(at(10), at(11), 7, 0, 5)).toEqual({ start: at(10, 5), end: at(11, 5) })
    expect(movedTimes(at(10), at(11), 7, 0)).toEqual({ start: at(10), end: at(11) })
    expect(resizedTimes(at(10), at(11), 11 * 60 + 8, 5).end).toBe(at(11, 10))
    expect(minutesAtOffset(100, 1000, DEFAULT_GRID, 5)).toBe(snap(6 * 60 + 0.1 * 18 * 60, 5))
    expect(endMinutes(at(10), at(11))).toBe(660)
  })
})

describe('grid with custom hours', () => {
  const grid = { start: 7 * 60, end: 22 * 60 }

  it('maps pointer offsets inside the shown hours', () => {
    expect(minutesAtOffset(0, 900, grid)).toBe(7 * 60)
    expect(minutesAtOffset(900, 900, grid)).toBe(22 * 60)
    expect(minutesAtOffset(450, 900, grid)).toBe(14 * 60 + 30)
    expect(minutesAtOffset(-50, 900, grid)).toBe(7 * 60)
  })

  it('places blocks as percent of the shown range', () => {
    expect(gridBox(7 * 60, 22 * 60, grid)).toEqual({ top: 0, height: 100 })
    expect(gridBox(14 * 60 + 30, 15 * 60 + 30, grid)).toEqual({ top: 50, height: (60 / 900) * 100 })
    expect(gridBox(5 * 60, 8 * 60, grid)).toEqual({ top: 0, height: (60 / 900) * 100 })
    expect(windowBox({ id: 'w', label: 'Sleep', kind: 'sleep', startMin: 0, endMin: 8 * 60 } as never, grid).height).toBeCloseTo((60 / 900) * 100)
  })

  it('keeps the default grid when none is given', () => {
    expect(gridBox(6 * 60, 24 * 60)).toEqual({ top: 0, height: 100 })
    expect(layoutDay([{ id: 'a', startMin: 7 * 60, endMin: 8 * 60 }])[0]?.top).toBeCloseTo((60 / 1080) * 100)
  })

  it('drops blocks outside the shown hours from the layout and reports them', () => {
    const spans = [
      { id: 'early', startMin: 5 * 60, endMin: 6 * 60 },
      { id: 'in', startMin: 9 * 60, endMin: 10 * 60 },
      { id: 'late1', startMin: 22 * 60, endMin: 23 * 60 },
      { id: 'late2', startMin: 23 * 60, endMin: 24 * 60 },
      { id: 'edge', startMin: 6 * 60, endMin: 8 * 60 },
    ]
    expect(layoutDay(spans, grid).map((p) => p.id).sort()).toEqual(['edge', 'in'])
    const hidden = hiddenOutside(spans, grid)
    expect(hidden.before.map((s) => s.id)).toEqual(['early'])
    expect(hidden.after.map((s) => s.id)).toEqual(['late1', 'late2'])
  })
})

describe('day totals', () => {
  it('sums planned minutes of the day, skipping skipped and cancelled blocks', () => {
    const list = [
      block('a', at(9), at(10, 30)),
      block('b', at(11), at(12), { status: 'done' }),
      block('c', at(13), at(14), { status: 'skipped' }),
      block('d', at(15), at(16), { status: 'cancelled' }),
      block('e', isoAt('2026-12-01', 540), isoAt('2026-12-01', 600)),
    ]
    expect(dayTotal(list, D)).toBe(150)
    expect(dayTotal(list, '2026-12-01')).toBe(60)
    expect(dayTotal(list, '2026-12-02')).toBe(0)
  })

  it('clamps a block that crosses midnight to each day', () => {
    const night = [block('n', at(22), isoAt('2026-12-01', 120))]
    expect(dayTotal(night, D)).toBe(120)
    expect(dayTotal(night, '2026-12-01')).toBe(120)
  })

  it('labels lengths', () => {
    expect(durationLabel(270)).toBe('4 h 30')
    expect(durationLabel(120)).toBe('2 h')
    expect(durationLabel(45)).toBe('45 min')
    expect(durationLabel(0)).toBe('')
    expect(durationSpoken(270)).toBe('4 hours 30 minutes')
    expect(durationSpoken(61)).toBe('1 hour 1 minute')
  })
})

describe('overlap and hover card placement', () => {
  const list = [block('lec', at(10), at(11, 30), { title: 'Lecture' }), block('skip', at(10), at(11), { status: 'skipped' }), block('late', at(12), at(13))]

  it('finds overlapping blocks, ignoring skipped ones and the edited block', () => {
    expect(overlapping(list, instantAt(D, 600), instantAt(D, 660)).map((b) => b.id)).toEqual(['lec'])
    expect(overlapping(list, instantAt(D, 600), instantAt(D, 660), 'lec')).toEqual([])
    expect(overlapping(list, instantAt(D, 690), instantAt(D, 720))).toEqual([])
  })

  it('places the card below the block when it fits, above otherwise, inside the viewport', () => {
    const viewport = { width: 1000, height: 800 }
    const size = { width: 288, height: 120 }
    expect(placeCard({ left: 100, top: 100, width: 80, height: 40 }, size, viewport)).toEqual({ left: 100, top: 146 })
    expect(placeCard({ left: 900, top: 700, width: 80, height: 40 }, size, viewport)).toEqual({ left: 1000 - 288 - 6, top: 700 - 6 - 120 })
    expect(placeCard({ left: -50, top: 10, width: 80, height: 40 }, size, viewport).left).toBe(6)
  })
})

describe('mini month', () => {
  it('builds Monday-first weeks with today, the range and block dots', () => {
    const weeks = miniMonth(2026, 11, '2026-11-27', { from: '2026-11-23', to: '2026-11-29' }, new Set(['2026-11-24']))
    expect(weeks[0]?.[0]?.date).toBe('2026-10-26')
    expect(weeks[0]?.[0]?.inMonth).toBe(false)
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    const flat = weeks.flat()
    expect(flat.filter((d) => d.today).map((d) => d.date)).toEqual(['2026-11-27'])
    expect(flat.filter((d) => d.inRange).map((d) => d.date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'])
    expect(flat.filter((d) => d.hasBlocks).map((d) => d.date)).toEqual(['2026-11-24'])
    expect(miniMonth(2026, 11, '2026-11-27', null, new Set()).flat().some((d) => d.inRange)).toBe(false)
  })
})

describe('shortcuts', () => {
  const key = (k: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra })

  it('maps plain keys', () => {
    expect(shortcutFor(key('t'))).toBe('today')
    expect(shortcutFor(key('J'))).toBe('previous')
    expect(shortcutFor(key('k'))).toBe('next')
    expect([key('d'), key('w'), key('m'), key('y')].map((k) => shortcutFor(k))).toEqual(['day', 'week', 'month', 'year'])
    expect(shortcutFor(key('n'))).toBe('new')
    expect(shortcutFor(key('q'))).toBe('quick')
    expect(shortcutFor(key('/'))).toBe('quick')
    expect(shortcutFor(key('g'))).toBe('goto')
    expect(shortcutFor(key('e'))).toBe('edit')
    expect(shortcutFor(key('Enter'))).toBe('edit')
    expect(shortcutFor(key('Delete'))).toBe('delete')
    expect(shortcutFor(key('Backspace'))).toBe('delete')
    expect(shortcutFor(key('x'))).toBe('toggle-done')
    expect(shortcutFor(key('Escape'))).toBe('escape')
    expect(shortcutFor(key('?', { shiftKey: true }))).toBe('help')
  })

  it('keeps the arrow keys for a focused block', () => {
    expect(shortcutFor(key('ArrowLeft'))).toBe('previous')
    expect(shortcutFor(key('ArrowRight'))).toBe('next')
    expect(shortcutFor(key('ArrowLeft'), true)).toBeNull()
  })

  it('maps Ctrl combinations and leaves Ctrl+digit and Alt alone', () => {
    expect(shortcutFor(key('d', { ctrlKey: true }))).toBe('duplicate')
    expect(shortcutFor(key('c', { ctrlKey: true }))).toBe('copy')
    expect(shortcutFor(key('v', { ctrlKey: true }))).toBe('paste')
    expect(shortcutFor(key('z', { ctrlKey: true }))).toBe('undo')
    expect(shortcutFor(key('z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(shortcutFor(key('y', { ctrlKey: true }))).toBe('redo')
    expect(shortcutFor(key('1', { ctrlKey: true }))).toBeNull()
    expect(shortcutFor(key('ArrowLeft', { altKey: true }))).toBeNull()
    expect(shortcutFor(key('t', { shiftKey: true }))).toBeNull()
  })
})

describe('preferences', () => {
  it('uses defaults for missing or old settings', () => {
    expect(resolvePrefs(undefined)).toEqual(DEFAULT_PREFS)
    expect(resolvePrefs({})).toEqual({ startHour: 6, endHour: 24, showWeekends: true, hourHeight: 'normal' })
  })

  it('clamps out-of-range values', () => {
    expect(resolvePrefs({ startHour: 20, endHour: 3 })).toMatchObject({ startHour: 12, endHour: 14 })
    expect(resolvePrefs({ startHour: -2, endHour: 30, hourHeight: 'huge' as never })).toMatchObject({ startHour: 0, endHour: 24, hourHeight: 'normal' })
    expect(resolvePrefs({ startHour: 7, endHour: 22, showWeekends: false, hourHeight: 'roomy' })).toEqual({ startHour: 7, endHour: 22, showWeekends: false, hourHeight: 'roomy' })
  })

  it('derives the grid and the week columns', () => {
    expect(gridOf(resolvePrefs({ startHour: 7, endHour: 22 }))).toEqual({ start: 420, end: 1320 })
    expect(weekColumns('2026-12-02', true)).toHaveLength(7)
    expect(weekColumns('2026-12-02', false)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])
  })

  it('shows a block on a 7:00 to 22:00 grid exactly where it sits', () => {
    const span = spanOnDay(block('x', at(8), at(9)), D)
    const placed = span ? layoutDay([span], { start: 420, end: 1320 }) : []
    expect(placed[0]?.top).toBeCloseTo((60 / 900) * 100)
    expect(placed[0]?.height).toBeCloseTo((60 / 900) * 100)
  })
})

describe('quick add', () => {
  const NOW = Date.parse('2026-11-27T09:00:00+01:00')

  it('reads title, day and time, with a default length by kind', () => {
    const r = parseQuickAdd('run 6 km tomorrow 7:00', NOW)
    expect(r.kind).toBe('block')
    if (r.kind !== 'block') return
    expect(r.fields).toMatchObject({ title: 'Run 6 km', kind: 'training', start: isoAt('2026-11-28', 420), end: isoAt('2026-11-28', 480), status: 'planned' })
    expect(r.preview).toBe('Run 6 km · Sat 28 Nov · 07:00–08:00 · Training')
  })

  it('uses the end time when given and 90 minutes for study', () => {
    const range = parseQuickAdd('lecture tomorrow 10:00-11:30', NOW)
    expect(range.kind === 'block' && range.fields.end).toBe(isoAt('2026-11-28', 690))
    const study = parseQuickAdd('study tomorrow 14:00', NOW)
    expect(study.kind === 'block' && study.fields.end).toBe(isoAt('2026-11-28', 14 * 60 + 90))
  })

  it('falls back to a title when the text is not a block with a time', () => {
    expect(parseQuickAdd('buy milk', NOW)).toEqual({ kind: 'title', title: 'Buy milk' })
    expect(parseQuickAdd('thought: call mum', NOW)).toEqual({ kind: 'title', title: 'Thought: call mum' })
    expect(parseQuickAdd('   ', NOW)).toEqual({ kind: 'empty' })
  })

  it('understands the text the slot menu pre-fills', () => {
    const r = parseQuickAdd('Run 28.11.2026 07:00', NOW)
    expect(r.kind).toBe('block')
    expect(r.kind === 'block' && r.fields.start).toBe(isoAt('2026-11-28', 420))
  })

  it('previews a block', () => {
    expect(previewOf({ title: 'X', kind: 'study', start: at(9), end: at(10, 30), outdoor: false, status: 'planned' })).toBe('X · Mon 30 Nov · 09:00–10:30 · Study')
  })
})

describe('block menu', () => {
  const goals = [{ id: 'g1', title: 'Fitness', colour: 'goal-1' }, { id: 'g2', title: 'Uni', colour: 'goal-2' }] as unknown as Goal[]
  const calls: string[] = []
  const ops = new Proxy({}, { get: (_t, name) => (..._args: unknown[]) => calls.push(String(name)) }) as unknown as BlockOps
  const labels = (items: MenuEntry[]): string[] => items.map((i) => (i.kind === 'separator' ? '-' : i.label))
  const sub = (items: MenuEntry[], id: string): MenuEntry[] => {
    const found = items.find((i) => i.kind === 'submenu' && i.id === id)
    return found && found.kind === 'submenu' ? found.items : []
  }

  it('lists the single-block menu in order and marks the current values', () => {
    const b = block('run', at(7), at(8), { goal: 'g1', status: 'done', kind: 'study' })
    const menu = blockMenu(b, [], goals, ops)
    expect(labels(menu.items)).toEqual(['Edit', 'Duplicate', 'Copy', 'Copy to', '-', 'Change time', 'Change length', 'Status', 'Goal', 'Type', 'Feedback on this', '-', 'Delete'])
    expect(menu.subject).toContain('"run"')
    const checked = (id: string): string[] => sub(menu.items, id).flatMap((i) => (i.kind !== 'separator' && i.kind !== 'submenu' && i.checked ? [i.label] : []))
    expect(checked('length')).toEqual(['1 h'])
    expect(checked('status')).toEqual(['Done'])
    expect(checked('goal')).toEqual(['Fitness (Coral)'])
    expect(checked('kind')).toEqual(['Study'])
    expect(labels(sub(menu.items, 'goal'))[0]).toBe('None')
    expect(labels(sub(menu.items, 'time'))).toEqual(['15 min earlier', '15 min later', '1 h earlier', '1 h later', '-', 'Tomorrow', 'Next week'])
    const del = menu.items[menu.items.length - 1]
    expect(del && del.kind !== 'separator' && del.kind !== 'submenu' && del.danger).toBe(true)
  })

  it('becomes the bulk menu when the block is part of a selection', () => {
    const a = block('a', at(7), at(8))
    const b = block('b', at(9), at(10))
    const menu = blockMenu(a, [a, b], goals, ops)
    expect(menu.title).toBe('2 blocks')
    expect(labels(menu.items)).toEqual(['Move', 'Status', 'Goal', 'Duplicate', '-', 'Delete'])
    expect(labels(blockMenu(a, [b], goals, ops).items)).toContain('Edit')
  })

  it('runs the action of an entry', () => {
    calls.length = 0
    const menu = blockMenu(block('a', at(7), at(8)), [], goals, ops)
    const del = menu.items[menu.items.length - 1]
    if (del && del.kind !== 'separator' && del.kind !== 'submenu') del.onSelect()
    expect(calls).toEqual(['remove'])
  })
})
