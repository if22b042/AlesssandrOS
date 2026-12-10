import { describe, expect, it } from 'vitest'
import { isoAt, parseClock } from '../../src/renderer/orazio/dates'
import { editedTimes } from '../../src/renderer/orazio/drag'
import { parseQuickAdd } from '../../src/renderer/orazio/quickAdd'

const NOW = Date.parse('2026-12-10T09:00:00+01:00') // a Thursday

function block(text: string, defaultDate?: string) {
  const r = parseQuickAdd(text, NOW, defaultDate)
  if (r.kind !== 'block') throw new Error(`"${text}" was not read as a block`)
  return { title: r.fields.title, start: r.fields.start, end: r.fields.end }
}
const want = (title: string, date: string, from: number, to: number, toDate = date) => ({ title, start: isoAt(date, from), end: isoAt(toDate, to) })
const H = 60

describe('quick add reads the way people type', () => {
  it.each([
    ['dinner 20:00', want('Dinner', '2026-12-10', 20 * H, 21 * H)],
    ['meeting 3pm', want('Meeting', '2026-12-10', 15 * H, 16 * H)],
    ['tomorrow 9:30 call Ana', want('Call Ana', '2026-12-11', 9.5 * H, 10.5 * H)],
    ['tomorrow 9 study', want('Study', '2026-12-11', 9 * H, 10.5 * H)],
    ['call mom at 5', want('Call mom', '2026-12-10', 17 * H, 18 * H)],
    ['study 23:00-24:00', want('Study', '2026-12-10', 23 * H, 24 * H)],
    ['party friday 22-02', want('Party', '2026-12-11', 22 * H, 2 * H, '2026-12-12')],
    ['lunch with Ana 12:30 for 1h', want('Lunch with Ana', '2026-12-10', 12.5 * H, 13.5 * H)],
    ['review 14:00 45 min', want('Review', '2026-12-10', 14 * H, 14.75 * H)],
    ['shift from 3 to 5pm tomorrow', want('Shift', '2026-12-11', 15 * H, 17 * H)],
    ['read chapter 5 tomorrow 18', want('Read chapter 5', '2026-12-11', 18 * H, 19 * H)],
    ['party 22-2 tomorrow', want('Party', '2026-12-11', 22 * H, 2 * H, '2026-12-12')],
    ['from 3 to 5 tomorrow gym', want('Gym', '2026-12-11', 15 * H, 17 * H)],
    ['dinner 20.00', want('Dinner', '2026-12-10', 20 * H, 21 * H)],
    ['dentist 15 dec 10:00', want('Dentist', '2026-12-15', 10 * H, 11 * H)],
    ['exam on Dec 18th 9:00', want('Exam', '2026-12-18', 9 * H, 10 * H)],
    ['Zahnarzt 5. Januar 14:00', want('Zahnarzt', '2027-01-05', 14 * H, 15 * H)],
    ['gym tomorrow 18', want('Gym', '2026-12-11', 18 * H, 19 * H)],
    ['study friday 9', want('Study', '2026-12-11', 9 * H, 10.5 * H)],
    ['breakfast 8:00', want('Breakfast', '2026-12-11', 8 * H, 9 * H)], // already past today
  ])('%s', (text, expected) => {
    expect(block(text)).toEqual(expected)
  })

  it('puts a time without a date on the day being viewed', () => {
    expect(block('dinner 20:00', '2026-12-15')).toEqual(want('Dinner', '2026-12-15', 20 * H, 21 * H))
  })

  it('keeps the day of a line without a time, and the time of a line without a title', () => {
    expect(parseQuickAdd('party friday', NOW)).toEqual({ kind: 'title', title: 'Party', date: '2026-12-11' })
    expect(parseQuickAdd('tomorrow 14:00', NOW)).toEqual({ kind: 'title', title: '', date: '2026-12-11', startMin: 14 * H })
  })

  it('does not take a version or a price for a time', () => {
    for (const text of ['release version 2.50', 'pay 12.50 back']) expect(parseQuickAdd(text, NOW).kind).toBe('title')
  })

  it('keeps a named day without a time', () => {
    expect(parseQuickAdd('party 15 dec', NOW)).toEqual({ kind: 'title', title: 'Party', date: '2026-12-15' })
  })

  it('does not take a plain number for a time', () => {
    expect(parseQuickAdd('buy 5 eggs', NOW)).toEqual({ kind: 'title', title: 'Buy 5 eggs' })
  })
})

describe('editor times', () => {
  const same = { start: isoAt('2026-12-10', 22 * H), end: isoAt('2026-12-10', 23 * H) }

  it('ends at midnight', () => {
    for (const end of [0, 24 * H]) expect(editedTimes(same, '2026-12-10', 23 * H, end)).toEqual({ start: isoAt('2026-12-10', 23 * H), end: isoAt('2026-12-11', 0) })
  })

  it('runs past midnight, and back again', () => {
    const night = editedTimes(same, '2026-12-10', 22 * H, 2 * H)
    expect(night).toEqual({ start: isoAt('2026-12-10', 22 * H), end: isoAt('2026-12-11', 2 * H) })
    expect(editedTimes(night!, '2026-12-10', 22 * H, 23 * H)).toEqual(same)
  })

  it('keeps an entry longer than a day that long', () => {
    const long = { start: isoAt('2026-12-10', 9 * H), end: isoAt('2026-12-12', 17 * H) }
    expect(editedTimes(long, '2026-12-10', 10 * H, 17 * H)?.end).toBe(long.end)
  })

  it('refuses an empty length', () => {
    expect(editedTimes(same, '2026-12-10', 9 * H, 9 * H)).toBeNull()
  })

  it('reads typed clock times', () => {
    expect(['9', '930', '09:30', '21.15', '9pm', '12am', '24:00'].map(parseClock)).toEqual([540, 570, 570, 1275, 1260, 0, 1440])
    expect(['', '25', '9:75', 'soon', '24:15'].map(parseClock).every(Number.isNaN)).toBe(true)
  })
})
