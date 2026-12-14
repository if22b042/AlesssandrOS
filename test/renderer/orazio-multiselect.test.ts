import { describe, expect, it } from 'vitest'
import type { Block } from '../../src/shared/types'
import { applyPick, blockIdsInDays, boxOf, boxesTouch, idsInBox, pickMode, selectionLabel, selectionSpan, weekRange } from '../../src/renderer/orazio/multiSelect'

const meta = { created: '2026-11-01T10:00:00+01:00', updated: '2026-11-01T10:00:00+01:00', device: 'test' }
const b = (id: string, start: string, extra: Partial<Block> = {}): Block => ({ ...meta, id, type: 'block', title: id, start, end: start.replace(/T(\d\d)/, (_, h: string) => `T${String(Number(h) + 1).padStart(2, '0')}`), kind: 'study', outdoor: false, source: 'manual', status: 'planned', ...extra })

describe('blockIdsInDays', () => {
  const list = [b('a', '2026-12-01T09:00:00+01:00'), b('c', '2026-12-02T09:00:00+01:00', { status: 'cancelled' }), b('d', '2026-12-03T09:00:00+01:00'), b('e', '2026-12-04T09:00:00+01:00'), b('v', '2026-12-02T00:00:00+01:00', { allDay: true })]
  it('picks timed, not cancelled blocks inside the days, both ends included', () => {
    expect(blockIdsInDays(list, { from: '2026-12-01', to: '2026-12-03' })).toEqual(['a', 'd'])
  })
  it('is empty outside the range', () => expect(blockIdsInDays(list, { from: '2026-12-10', to: '2026-12-11' })).toEqual([]))
})

describe('marquee', () => {
  it('orders the corners', () => expect(boxOf(10, 20, 2, 5)).toEqual({ left: 2, top: 5, right: 10, bottom: 20 }))
  it('touches on overlap, not on shared edges', () => {
    expect(boxesTouch(boxOf(0, 0, 10, 10), boxOf(5, 5, 20, 20))).toBe(true)
    expect(boxesTouch(boxOf(0, 0, 10, 10), boxOf(10, 0, 20, 10))).toBe(false)
  })
  it('picks the items it touches, across days', () => {
    const items = [{ id: 'mon', box: boxOf(0, 0, 50, 50) }, { id: 'tue', box: boxOf(60, 20, 110, 80) }, { id: 'fri', box: boxOf(300, 0, 350, 50) }]
    expect(idsInBox(items, boxOf(40, 30, 70, 40))).toEqual(['mon', 'tue'])
  })
})

describe('applyPick', () => {
  it('replace drops the old selection', () => expect(applyPick(['a'], ['b', 'c'], 'replace')).toEqual(['b', 'c']))
  it('add keeps the old and skips duplicates', () => expect(applyPick(['a', 'b'], ['b', 'c'], 'add')).toEqual(['a', 'b', 'c']))
  it('toggle removes when all picked are selected', () => expect(applyPick(['a', 'b', 'c'], ['b', 'c'], 'toggle')).toEqual(['a']))
  it('toggle adds when some are missing', () => expect(applyPick(['a', 'b'], ['b', 'c'], 'toggle')).toEqual(['a', 'b', 'c']))
  it('toggle of nothing keeps the selection', () => expect(applyPick(['a'], [], 'toggle')).toEqual(['a']))
})

describe('pickMode', () => {
  const k = (ctrlKey: boolean, shiftKey: boolean, metaKey = false) => ({ ctrlKey, shiftKey, metaKey })
  it('maps modifiers', () => {
    expect(pickMode(k(false, false), true)).toBe('replace')
    expect(pickMode(k(true, false), true)).toBe('toggle')
    expect(pickMode(k(true, false), false)).toBe('add')
    expect(pickMode(k(false, true, false), false)).toBe('add')
    expect(pickMode(k(false, false, true), true)).toBe('toggle')
  })
})

describe('labels', () => {
  it('spans the first to the last day', () => {
    const blocks = [b('a', '2026-12-04T09:00:00+01:00'), b('b', '2026-12-02T09:00:00+01:00')]
    expect(selectionSpan(blocks)).toEqual({ from: '2026-12-02', to: '2026-12-04' })
    expect(selectionLabel(2, selectionSpan(blocks))).toBe('2 blocks · Wed 2 – Fri 4 Dec, 3 days')
  })
  it('handles one, none', () => {
    expect(selectionLabel(1, null)).toBe('1 block')
    expect(selectionSpan([])).toBeNull()
    expect(weekRange([])).toBeNull()
    expect(weekRange(['2026-12-07', '2026-12-08', '2026-12-13'])).toEqual({ from: '2026-12-07', to: '2026-12-13' })
  })
})
