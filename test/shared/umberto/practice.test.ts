import { describe, expect, it } from 'vitest'
import {
  GRADE_NAMES,
  GRADE_THRESHOLDS,
  allocate,
  fairChoices,
  gradedAverage,
  gradeOverview,
  gradeFromPercent,
  mistakeLine,
  mistakePattern,
  ownQuestionAllowed,
  parseScope,
  scopeLine,
  type GradeSetup,
  type ScopeTopic,
} from '../../../src/shared/umberto'

const topics: ScopeTopic[] = [
  { id: 'limits', title: 'Limits', files: ['VO1-limits.pdf'] },
  { id: 'sequences', title: 'Sequences', files: ['VO2-sequences.pdf'] },
  { id: 'series', title: 'Series', files: ['VO3-series.pdf', 'VO4-series.pdf'] },
  { id: 'taylor', title: 'Taylor polynomials', files: ['VO5-taylor.pdf'] },
]
const lectures = [
  'VO1-limits.pdf',
  'VO2-sequences.pdf',
  'VO3-series.pdf',
  'VO4-series.pdf',
  'VO5-taylor.pdf',
  'VO13.pdf',
]

describe('gradeFromPercent', () => {
  it('maps percentages to the default grades at the thresholds', () => {
    const pcts = [0, 49.9, 50, 62.4, 62.5, 74.9, 75, 87.4, 87.5, 100]
    expect(pcts.map((p) => gradeFromPercent(p))).toEqual([5, 5, 4, 4, 3, 3, 2, 2, 1, 1])
  })

  it('uses the default thresholds', () => {
    expect(GRADE_THRESHOLDS).toEqual([50, 62.5, 75, 87.5])
    expect(GRADE_NAMES[1]).toBe('1 Sehr gut')
    expect(GRADE_NAMES[5]).toBe('5 Nicht genügend')
  })

  it('accepts custom thresholds', () => {
    expect(gradeFromPercent(60, [40, 50, 70, 80])).toBe(3)
    expect(gradeFromPercent(45, [40, 50, 70, 80])).toBe(4)
    expect(gradeFromPercent(85, [40, 50, 70, 80])).toBe(1)
  })
})

describe('parseScope', () => {
  it('reads weight, difficulty and count without narrowing', () => {
    const scope = parseScope('more on series, harder, 10 cards', topics, lectures)
    expect(scope).toEqual({ kind: 'cards', count: 10, difficulty: 'hard', only: [], weight: ['series'] })
  })

  it('narrows with an explicit narrowing word', () => {
    const scope = parseScope('only series', topics, lectures)
    expect(scope.only).toEqual(['series'])
    expect(scope.weight).toEqual([])
  })

  it('treats the German narrowing word nur as narrowing', () => {
    expect(parseScope('nur series', topics, lectures).only).toEqual(['series'])
  })

  it('does not treat "adjust" as the narrowing word just', () => {
    const scope = parseScope('adjust series', topics, lectures)
    expect(scope.only).toEqual([])
    expect(scope.weight).toEqual(['series'])
  })

  it('maps a lecture range to the topics of those lectures', () => {
    const scope = parseScope('VO 3-4', topics, lectures)
    expect(scope.weight).toEqual(['series'])
    expect(scope.only).toEqual([])
  })

  it('maps an en-dash lecture range and VO3 without space', () => {
    expect(parseScope('VO3–5', topics, lectures).weight).toEqual(['series', 'taylor'])
  })

  it('does not match 13.pdf for lecture 3 and does not count lecture numbers as cards', () => {
    const scope = parseScope('VO 3', topics, lectures)
    expect(scope.weight).toEqual(['series'])
    expect(scope.count).toBe(12)
  })

  it('defaults: cards 12, quiz 6, mock count 0', () => {
    expect(parseScope('', topics, lectures)).toMatchObject({ kind: 'cards', count: 12, difficulty: 'normal' })
    expect(parseScope('quiz', topics, lectures)).toMatchObject({ kind: 'quiz', count: 6 })
    expect(parseScope('mock exam', topics, lectures)).toMatchObject({ kind: 'mock', count: 0 })
  })

  it('uses the given kind when the text has no kind words', () => {
    expect(parseScope('4 items', topics, lectures, 'quiz')).toMatchObject({ kind: 'quiz', count: 4 })
  })

  it('clamps counts to the kind range', () => {
    expect(parseScope('40 cards', topics, lectures).count).toBe(30)
    expect(parseScope('40 questions', topics, lectures).count).toBe(15)
  })

  it('matches a topic on two significant words', () => {
    const scope = parseScope('only polynomials taylor', topics, lectures)
    expect(scope.only).toEqual(['taylor'])
  })
})

describe('scopeLine', () => {
  it('writes the weighted example shape', () => {
    const scope = parseScope('more on series, VO 3-4, hard, 12 cards', topics, lectures)
    expect(scopeLine(scope, topics, 9)).toBe('All 9 lectures, extra weight on Series (VO 3–4), hard, 12 cards')
  })

  it('writes the narrowed example shape', () => {
    const scope = parseScope('only series and taylor polynomials, normal, 6 questions', topics, lectures)
    expect(scopeLine(scope, topics, 9)).toBe('Only Series, Taylor polynomials, normal, 6 questions')
  })

  it('writes the mock shape', () => {
    expect(scopeLine(parseScope('mock exam', topics, lectures), topics, 9)).toBe(
      'Mock exam, whole subject, normal',
    )
  })

  it('omits lecture parentheses for title matches', () => {
    const scope = parseScope('more on series', topics, lectures)
    expect(scopeLine(scope, topics, 4)).toBe('All 4 lectures, extra weight on Series, normal, 12 cards')
  })
})

describe('allocate', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const sum = (r: Record<string, number>) => Object.values(r).reduce((x, y) => x + y, 0)

  it('gives every topic at least one item and caps weighted topics', () => {
    const r = allocate(12, ids, ['c'])
    expect(Object.values(r).every((v) => v >= 1)).toBe(true)
    expect(r.c!).toBeLessThanOrEqual(6)
    expect(r.c!).toBeGreaterThan(r.a!)
    expect(sum(r)).toBe(12)
  })

  it('gives one item each to the first count topics when count is below the topic count', () => {
    const r = allocate(3, ids, [])
    expect(Object.values(r).filter((v) => v === 1)).toHaveLength(3)
    expect(sum(r)).toBe(3)
    expect(r.a).toBe(1)
    expect(r.d).toBe(0)
  })

  it('puts weighted topics first when count is below the topic count', () => {
    const r = allocate(2, ids, ['e'])
    expect(r.e).toBe(1)
    expect(r.a).toBe(1)
    expect(r.b).toBe(0)
  })

  it('lets every topic be weighted without a cap', () => {
    const r = allocate(12, ['a', 'b'], ['a', 'b'])
    expect(sum(r)).toBe(12)
    expect(Math.abs(r.a! - r.b!)).toBeLessThanOrEqual(2)
  })
})

describe('mistakePattern and mistakeLine', () => {
  it('is null under 6 typed mistakes', () => {
    expect(mistakePattern(['calculation', 'calculation', 'calculation', 'calculation', 'calculation'])).toBeNull()
  })

  it('is null when no type reaches 50%', () => {
    expect(
      mistakePattern(['concept', 'concept', 'calculation', 'calculation', 'misread', 'misread']),
    ).toBeNull()
  })

  it('shows a pattern when one type holds at least 50% of 6 or more', () => {
    const p = mistakePattern(['calculation', 'calculation', 'calculation', 'calculation', 'concept', 'misread'])
    expect(p).toEqual({ type: 'calculation', share: 4 / 6 })
  })

  it('writes calm lines for each type', () => {
    expect(mistakeLine({ type: 'calculation', share: 0.6 })).toBe(
      'Points went mostly to calculation slips, not concepts.',
    )
    expect(mistakeLine({ type: 'concept', share: 0.6 })).toContain('concept gaps')
    expect(mistakeLine({ type: 'misread', share: 0.6 })).toContain('misread questions')
  })
})

describe('ownQuestionAllowed', () => {
  it('allows own questions up to 10% of cards', () => {
    expect(ownQuestionAllowed(0, 9)).toBe(true)
    expect(ownQuestionAllowed(1, 9)).toBe(false)
  })
})

describe('allocate weighted cap and boost', () => {
  const sum = (r: Record<string, number>) => Object.values(r).reduce((x, y) => x + y, 0)

  it('keeps weighted topics within the cap when there are fewer items than topics', () => {
    const r = allocate(2, ['a', 'b', 'c'], ['a', 'b'])
    expect(sum(r)).toBe(2)
    expect(r.a! + r.b!).toBeLessThanOrEqual(1)
    expect(r.a).toBe(1)
    expect(r.c).toBe(1)
  })

  it('puts a weighted topic first when there are fewer items than topics', () => {
    expect(allocate(2, ['a', 'b', 'c'], ['c'])).toEqual({ a: 1, b: 0, c: 1 })
  })

  it('gives every topic 1 when weighted topics exceed the cap (coverage wins)', () => {
    expect(allocate(4, ['a', 'b', 'c', 'd'], ['a', 'b', 'c'])).toEqual({ a: 1, b: 1, c: 1, d: 1 })
  })

  it('keeps coverage for 4 weighted of 6 topics', () => {
    const r = allocate(6, ['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'b', 'c', 'd'])
    expect(Object.values(r).every((v) => v === 1)).toBe(true)
    expect(sum(r)).toBe(6)
  })

  it('adds extra items to weighted topics only up to the cap, then to the rest', () => {
    const r = allocate(8, ['a', 'b', 'c', 'd'], ['a', 'b', 'c'])
    expect(r.a! + r.b! + r.c!).toBe(4)
    expect(r.d).toBe(4)
    expect(sum(r)).toBe(8)
  })

  it('lets boost decide who gets the leftover item', () => {
    expect(allocate(4, ['a', 'b', 'c'], [])).toEqual({ a: 2, b: 1, c: 1 })
    expect(allocate(4, ['a', 'b', 'c'], [], { c: 1 })).toEqual({ a: 1, b: 1, c: 2 })
  })

  it('rounds fractional counts and gives nothing for NaN', () => {
    expect(allocate(2.6, ['a', 'b', 'c'], [])).toEqual({ a: 1, b: 1, c: 1 })
    expect(allocate(Number.NaN, ['a', 'b'], [])).toEqual({ a: 0, b: 0 })
  })
})

describe('title and count matching', () => {
  const series: ScopeTopic = { id: 'series', title: 'Series', files: ['VO3-series.pdf'] }
  const limits: ScopeTopic = { id: 'limits', title: 'Limits', files: ['VO1-limits.pdf'] }

  it('never matches an empty title', () => {
    const empty: ScopeTopic = { id: 'x', title: '', files: [] }
    expect(parseScope('anything at all', [empty], []).weight).toEqual([])
  })

  it('matches a single-word title only as a whole word', () => {
    expect(parseScope('serieslike', [series], []).weight).toEqual([])
    expect(parseScope('delimits', [limits], []).weight).toEqual([])
    expect(parseScope('the SERIES', [series], []).weight).toEqual(['series'])
  })

  it('matches two-word rules on whole words only', () => {
    expect(parseScope('taylor polynomialsx', topics, lectures).weight).toEqual([])
    expect(parseScope('taylor and polynomials', topics, lectures).weight).toEqual(['taylor'])
  })

  it('rounds decimal counts and clamps them', () => {
    expect(parseScope('2.6 cards', topics, lectures).count).toBe(3)
    expect(parseScope('0 cards', topics, lectures).count).toBe(1)
  })

  it('caps unbounded lecture ranges to the lectures that exist', () => {
    const scope = parseScope('VO 1-999', topics, lectures)
    expect(scope.lectureRefs).toEqual({ limits: [1], sequences: [2], series: [3, 4], taylor: [5] })
  })
})

describe('scopeLine grammar', () => {
  const base = { difficulty: 'normal' as const, only: [], weight: [] }

  it('uses singular nouns for one lecture, card and question', () => {
    expect(scopeLine({ ...base, kind: 'cards', count: 1 }, topics, 1)).toBe('All 1 lecture, normal, 1 card')
    expect(scopeLine({ ...base, kind: 'quiz', count: 1 }, topics, 1)).toBe('All 1 lecture, normal, 1 question')
  })
})

describe('fairChoices', () => {
  it('drops choices when the right one is the longest, keeps them otherwise', () => {
    expect(fairChoices(['a long correct answer', 'short', 'also short'], 'a long correct answer')).toBeUndefined()
    expect(fairChoices(['right one', 'a wrong but longer one', 'meh'], 'right one')).toHaveLength(3)
    expect(fairChoices(['x', 'y'], 'z')).toBeUndefined()
  })
})

describe('grade overview', () => {
  const setup = (components: GradeSetup['components']): GradeSetup => ({ components, thresholds: [50, 62.5, 75, 87.5] })
  it('averages only the parts graded as known', () => {
    const s = setup([
      { id: 'a', name: 'A', weight: 20, result: { percent: 80, status: 'known' } },
      { id: 'b', name: 'B', weight: 20, result: { percent: 60, status: 'guess' } },
      { id: 'c', name: 'C', weight: 60, final: true },
    ])
    expect(gradedAverage(s)).toBe(80)
    expect(gradedAverage(setup([]))).toBeNull()
  })
  it('weights grades by ECTS and skips courses without credits or results', () => {
    const rows = [
      { course: 'a', name: 'A', percent: 90, grade: 1 as const, ects: 6 },
      { course: 'b', name: 'B', percent: 60, grade: 4 as const, ects: 3 },
      { course: 'c', name: 'C', percent: null, grade: null, ects: 5 },
      { course: 'd', name: 'D', percent: 70, grade: 3 as const, ects: null },
    ]
    expect(gradeOverview(rows)).toEqual({ average: 2, counted: 2, ects: 9 })
  })
})
