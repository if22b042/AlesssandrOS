import { describe, expect, it } from 'vitest'
import type { PlanBlockDraft, PlanPreviewData } from '../../src/shared/plans'
import { isQuizHash } from '../../src/renderer/umberto/quiz/route'
import { chartGeometry, dueIn, ghostBlocks, gapToTarget, groupByDay, hostOf, lengthLabel, pdfTitle, planHeading, shuffledChoices } from '../../src/renderer/plans/model'

const draft = (id: string, start: string, end: string, title = 'Study'): PlanBlockDraft => ({ id, title, start, end, kind: 'study', outdoor: false, goal: 'g1' })

describe('plan preview model', () => {
  it('groups drafts by Vienna day in time order', () => {
    const groups = groupByDay([draft('b2', '2026-12-02T09:00:00+01:00', '2026-12-02T10:00:00+01:00'), draft('b1', '2026-12-01T23:30:00+01:00', '2026-12-02T00:30:00+01:00'), draft('b3', '2026-12-01T08:00:00+01:00', '2026-12-01T09:00:00+01:00')])
    expect(groups.map((g) => [g.date, g.blocks.map((b) => b.id)])).toEqual([
      ['2026-12-01', ['b3', 'b1']],
      ['2026-12-02', ['b2']],
    ])
  })

  it('ghost blocks come only from previews and carry unique ids', () => {
    const plan = (planId: string, status: PlanPreviewData['status']): PlanPreviewData => ({ planId, kind: 'study', goalId: 'g1', status, notes: [], blocks: [draft('b1', '2026-12-01T09:00:00+01:00', '2026-12-01T10:00:00+01:00')] })
    expect(ghostBlocks([plan('p1', 'preview'), plan('p2', 'preview'), plan('p3', 'applied'), plan('p4', 'archived')]).map((g) => g.id)).toEqual(['p1:b1', 'p2:b1'])
  })

  it('names the plan', () => {
    expect(planHeading({ kind: 'training', blocks: [draft('b1', 'a', 'b')] }, 'Half marathon')).toBe('Training plan for Half marathon: 1 block')
  })
})

describe('prediction chart', () => {
  it('draws faster times higher, breaks the line at gaps and places the target', () => {
    const g = chartGeometry(
      [
        { weekStart: '2026-11-02', seconds: 3000 },
        { weekStart: '2026-11-09', seconds: null },
        { weekStart: '2026-11-16', seconds: 2800 },
        { weekStart: '2026-11-23', seconds: 2700 },
      ],
      2700,
      400,
      100,
    )
    expect(g.points).toHaveLength(3)
    expect(g.path.match(/M/g)).toHaveLength(2)
    expect(g.points[2]!.y).toBeLessThan(g.points[0]!.y)
    expect(g.targetY).toBe(g.points[2]!.y)
    expect(chartGeometry([], null, 400, 100).path).toBe('')
  })

  it('describes the gap to the target', () => {
    expect(gapToTarget(2640, 2700)).toBe('1:00 faster than the target')
    expect(gapToTarget(2760, 2700)).toBe('1:00 slower than the target')
    expect(gapToTarget(2700, 2700)).toBe('On target')
    expect(gapToTarget(null, 2700)).toBeNull()
  })
})

describe('videos and quiz helpers', () => {
  it('formats lengths, hosts and titles', () => {
    expect(lengthLabel(14)).toBe('14 min')
    expect(lengthLabel(75)).toBe('1 h 15 min')
    expect(lengthLabel(undefined)).toBe('')
    expect(hostOf('https://www.example.com/watch?v=1')).toBe('example.com')
    expect(hostOf('nonsense')).toBe('')
    expect(pdfTitle('WS2026/algorithms/slides.pdf')).toBe('slides')
    expect(dueIn(0)).toBe('later today')
    expect(dueIn(1)).toBe('tomorrow')
    expect(dueIn(6)).toBe('in 6 days')
  })

  it('shuffles choices stably per card without losing any', () => {
    const choices = ['a', 'b', 'c', 'd']
    const one = shuffledChoices(choices, 'card-1')
    expect(shuffledChoices(choices, 'card-1')).toEqual(one)
    expect([...one].sort()).toEqual(choices)
    expect(choices).toEqual(['a', 'b', 'c', 'd'])
  })

  it('recognises the quiz route', () => {
    expect(isQuizHash('#umberto/quiz')).toBe(true)
    expect(isQuizHash('#/umberto/quiz?x=1')).toBe(true)
    expect(isQuizHash('#umberto')).toBe(false)
    expect(isQuizHash('#umberto/quizzes')).toBe(false)
  })
})
