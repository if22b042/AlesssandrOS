import { describe, expect, it } from 'vitest'
import { clampHours, gradePosition, rankExams, shouldCount, type GradeSetup } from '../../../src/shared/umberto'

const setup = (components: GradeSetup['components']): GradeSetup => ({ components, thresholds: [50, 62.5, 75, 87.5] })

describe('study time rule', () => {
  it('counts only a visible screen with recent input', () => {
    expect(shouldCount(179_000, 0, true)).toBe(true)
    expect(shouldCount(181_000, 0, true)).toBe(false)
    expect(shouldCount(1_000, 0, false)).toBe(false)
  })
})

describe('grade position', () => {
  it('says what is needed on the final', () => {
    const p = gradePosition(setup([{ id: 'm', name: 'Midterm', weight: 40, result: { percent: 70, status: 'known' } }]))
    expect(p.needs.find((n) => n.grade === 1)).toEqual({ grade: 1, needed: 99.17, state: 'open' })
    expect(p.needs.find((n) => n.grade === 2)?.needed).toBe(78.33)
    expect(p.estimate).toBe(false)
  })
  it('marks secured and out of reach', () => {
    const p = gradePosition(setup([{ id: 'm', name: 'Midterm', weight: 60, result: { percent: 100, status: 'guess' } }]))
    expect(p.needs.find((n) => n.grade === 4)?.state).toBe('secured')
    const low = gradePosition(setup([{ id: 'm', name: 'Midterm', weight: 60, result: { percent: 10, status: 'known' } }]))
    expect(low.needs.find((n) => n.grade === 1)?.state).toBe('out-of-reach')
    expect(p.estimate).toBe(true)
  })
  it('gives a range, never impossibility, while a result is not told yet', () => {
    const untold = setup([{ id: 'm', name: 'Midterm', weight: 60, result: { percent: 0, status: 'untold' } }])
    const p = gradePosition(untold)
    expect(p.range).toEqual({ min: 0, max: 100 })
    expect(p.needs.every((n) => n.state !== 'out-of-reach')).toBe(true)
    expect(gradePosition(untold, [60, 70, 80]).range).toEqual({ min: 36, max: 88 })
  })
})

describe('hours and ranking', () => {
  it('clamps hours to the days left', () => {
    expect(clampHours(30, 2)).toBe(8)
    expect(clampHours(0.2, 10)).toBe(1)
    expect(clampHours(5, 0)).toBe(1)
  })
  it('ranks hard first, then the most hours missing', () => {
    const e = (course: string, toughness: 'easy' | 'medium' | 'hard', hours: number) => ({ course, toughness, hours, done: 0 })
    expect(rankExams([e('a', 'easy', 9), e('b', 'hard', 2), e('c', 'hard', 5)]).map((x) => x.course)).toEqual(['c', 'b', 'a'])
  })
})
