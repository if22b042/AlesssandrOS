import { describe, expect, it } from 'vitest'
import { dayRows, hmm, listText, parseList, parseMinutes, rangeFor, rowsFor, weekStart } from '../../src/renderer/tito/format'
import type { TitoSummary } from '../../src/shared/tito'
import { resolveNudges } from '../../src/shared/tito'

describe('hmm', () => {
  it('formats minutes as h:mm', () => {
    expect(hmm(0)).toBe('0:00')
    expect(hmm(125)).toBe('2:05')
    expect(hmm(59.6)).toBe('1:00')
    expect(hmm(-3)).toBe('0:00')
  })
})

describe('ranges', () => {
  it('weeks run Monday to Sunday', () => {
    expect(weekStart('2026-03-10')).toBe('2026-03-09') // Tuesday
    expect(weekStart('2026-03-15')).toBe('2026-03-09') // Sunday
    expect(rangeFor('week', '2026-03-10')).toEqual({ from: '2026-03-09', to: '2026-03-15' })
    expect(rangeFor('today', '2026-03-10')).toEqual({ from: '2026-03-10', to: '2026-03-10' })
  })
})

const summary: TitoSummary = {
  from: '2026-03-09',
  to: '2026-03-15',
  activeMinutes: 100,
  idleMinutes: 0,
  apps: [{ label: 'code', minutes: 100, category: 'Development' }],
  sites: [],
  categories: [{ label: 'Development', minutes: 100 }],
  projects: [],
  devices: [{ device: 'pc', minutes: 100 }],
  days: [{ date: '2026-03-10', minutes: 100 }],
}

describe('rows', () => {
  it('fills the week with zero days', () => {
    const rows = dayRows(summary)
    expect(rows).toHaveLength(7)
    expect(rows[1]?.minutes).toBe(100)
    expect(rows.filter((r) => r.minutes === 0)).toHaveLength(6)
  })
  it('selects the grouping', () => {
    expect(rowsFor(summary, 'app')[0]?.label).toBe('code')
    expect(rowsFor(summary, 'device')).toEqual([{ label: 'pc', minutes: 100 }])
    expect(rowsFor(summary, 'project')).toEqual([])
  })
})

describe('settings text', () => {
  it('parses allowed lists and minute fields', () => {
    expect(parseList(' youtube, Spotify ,,youtube')).toEqual(['youtube', 'Spotify'])
    expect(listText(['a', 'b'])).toBe('a, b')
    expect(parseMinutes('5')).toBe(5)
    expect(parseMinutes('0')).toBeUndefined()
    expect(parseMinutes('2.5')).toBeUndefined()
    expect(parseMinutes('999')).toBeUndefined()
    expect(parseMinutes('')).toBeUndefined()
  })
  it('fills nudge defaults', () => {
    expect(resolveNudges(undefined)).toEqual({ enabled: true, notifyAfterMin: 5, fullscreenAfterMin: 10, allowed: {} })
    expect(resolveNudges({ notifyAfterMin: 3 }).notifyAfterMin).toBe(3)
  })
})
