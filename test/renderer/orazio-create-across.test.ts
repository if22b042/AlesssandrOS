import { describe, expect, it } from 'vitest'
import { createSpanAcross, timesOfSpan } from '../../src/renderer/orazio/drag'

describe('createSpanAcross', () => {
  it('runs from 21:00 to 10:00 the next day', () => {
    const span = createSpanAcross({ date: '2026-12-14', min: 21 * 60 }, { date: '2026-12-15', min: 10 * 60 })
    expect(span).toEqual({ date: '2026-12-14', startMin: 1260, endMin: 600, endDate: '2026-12-15' })
    const t = timesOfSpan(span)
    expect(Date.parse(t.end) - Date.parse(t.start)).toBe(13 * 3600_000)
  })
  it('works dragging backwards', () => {
    expect(createSpanAcross({ date: '2026-12-15', min: 600 }, { date: '2026-12-14', min: 1260 })).toMatchObject({ date: '2026-12-14', startMin: 1260, endDate: '2026-12-15' })
  })
  it('stays on one day when both points are on it', () => {
    expect(createSpanAcross({ date: '2026-12-14', min: 540 }, { date: '2026-12-14', min: 600 })).toEqual({ date: '2026-12-14', startMin: 540, endMin: 600 })
  })
})
