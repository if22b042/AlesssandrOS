import { describe, expect, it } from 'vitest'
import { gradeSummary, hoursLabel, visibleNeeds } from '../../../src/renderer/umberto/home/homeModel'
import { gradePosition } from '../../../src/shared/umberto'

describe('home helpers', () => {
  it('labels hours without reading as a deficit', () => {
    expect(hoursLabel(6, 14)).toBe('6 of 14 h')
  })
  it('hides grades above the first one out of reach', () => {
    const p = gradePosition({ components: [{ id: 'm', name: 'Midterm', weight: 60, result: { percent: 40, status: 'known' } }], thresholds: [50, 62.5, 75, 87.5] })
    expect(visibleNeeds(p).map((n) => n.grade)).toEqual([4, 3, 2])
    expect(gradeSummary(p)).toBe('Grade 4 needs 65% on what is left')
  })
})
