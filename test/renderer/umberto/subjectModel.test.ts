import { describe, expect, it } from 'vitest'
import { digestWord, fileFromPath, examCountdown, examLabel, nextExam, rememberSubject, recalledSubject, stateChip } from '../../../src/renderer/umberto/subjectModel'

const exam = (date: string, daysLeft: number) => ({ milestoneId: date, title: 'x', date, daysLeft })

describe('subject model', () => {
  it('counts down to an exam', () => {
    expect(examCountdown('2026-12-10', '2026-12-10')).toBe('today')
    expect(examCountdown('2026-12-11', '2026-12-10')).toBe('tomorrow')
    expect(examCountdown('2027-02-12', '2027-02-03')).toBe('9 days')
    expect(examCountdown('2026-12-09', '2026-12-10')).toBe('passed')
  })
  it('labels an exam with date and countdown', () => {
    expect(examLabel('2027-02-12', '2027-02-03')).toBe('12 Feb · 9 days')
  })
  it('picks the nearest upcoming exam', () => {
    expect(nextExam([])).toBeNull()
    expect(nextExam([exam('2027-03-01', 40), exam('2027-02-12', 9), exam('2026-11-01', -3)])?.date).toBe('2027-02-12')
    expect(nextExam([exam('2026-11-01', -3)])).toBeNull()
  })
  it('chips are calm: never danger', () => {
    expect(stateChip('new', false)).toEqual({ label: 'Not opened yet', tone: 'quiet', refresh: null })
    expect(stateChip('seen', false).tone).toBe('quiet')
    expect(stateChip('can-explain', false).tone).toBe('warm')
    expect(stateChip('exam-ready', true)).toEqual({ label: 'Exam-ready', tone: 'good', refresh: 'Worth a refresh' })
    for (const s of ['new', 'seen', 'can-explain', 'exam-ready'] as const) expect(['quiet', 'warm', 'good']).toContain(stateChip(s, true).tone)
  })
  it('digest status in words', () => {
    expect(digestWord('current')).toBe('Read')
    expect(digestWord('missing')).toBe('Not read yet')
    expect(digestWord('stale')).toBe('Not read yet')
    expect(digestWord('missing', true)).toBe('Being read')
    expect(digestWord('stale', true)).toBe('Being read')
    expect(digestWord('text-only')).toBe('Text only for now')
  })
  it('remembers the last subject, tolerating a broken store', () => {
    const mem = new Map<string, string>()
    const ok = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    rememberSubject(ok, 'WS2026/algo')
    expect(recalledSubject(ok)).toBe('WS2026/algo')
    const broken = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
    expect(() => rememberSubject(broken, 'a')).not.toThrow()
    expect(recalledSubject(broken)).toBeNull()
  })
  it('builds a minimal file from a path', () => {
    expect(fileFromPath('WS2026/algo/L1.pdf')).toMatchObject({ name: 'L1.pdf', path: 'WS2026/algo/L1.pdf', kind: 'pdf' })
  })
})
