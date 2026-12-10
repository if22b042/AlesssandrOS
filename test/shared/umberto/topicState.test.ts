import { describe, expect, it } from 'vitest'
import {
  REFRESH_LABEL,
  TOPIC_STATE_LABELS,
  TOPIC_THRESHOLDS,
  resolveTopic,
  topicStates,
  type Evidence,
  type TopicCard,
} from '../../../src/shared/umberto'

const TODAY = '2026-12-10'
const ISO = '2026-12-01T10:00:00+01:00'

const ev = (topic: string, kind: Evidence['kind'], ok = true): Evidence => ({ at: ISO, topic, kind, ok })
const card = (topics: string[], due: string, history: { date: string; grade: number }[] = []): TopicCard => ({
  topics,
  due,
  history,
})

const one = (evidence: Evidence[], cards: TopicCard[] = [], aliases?: Record<string, string>) =>
  topicStates(['t'], evidence, cards, TODAY, aliases)['t']!

describe('topicStates', () => {
  it('no evidence gives new', () => {
    expect(one([])).toEqual({ state: 'new', refresh: false })
  })

  it('one seen item gives seen', () => {
    expect(one([ev('t', 'seen')]).state).toBe('seen')
  })

  it('a failed item still counts as seen', () => {
    expect(one([ev('t', 'open', false)]).state).toBe('seen')
  })

  it('two ok open answers stay seen', () => {
    expect(one([ev('t', 'open'), ev('t', 'open')]).state).toBe('seen')
  })

  it('three ok open or mock items give can-explain', () => {
    expect(one([ev('t', 'open'), ev('t', 'mock'), ev('t', 'open')]).state).toBe('can-explain')
  })

  it('an ok teach item gives can-explain', () => {
    expect(one([ev('t', 'teach')]).state).toBe('can-explain')
  })

  it('a failed teach item gives seen only', () => {
    expect(one([ev('t', 'teach', false)]).state).toBe('seen')
  })

  it('card kind evidence only counts toward seen', () => {
    expect(one([ev('t', 'card'), ev('t', 'card')]).state).toBe('seen')
  })

  it('can-explain plus three recalled reviews in 14 days gives exam-ready', () => {
    const cards = [card(['t'], '2026-12-20', [{ date: '2026-12-02', grade: 4 }, { date: '2026-12-05', grade: 4 }, { date: '2026-12-09', grade: 4 }])]
    expect(one([ev('t', 'teach')], cards).state).toBe('exam-ready')
  })

  it('two reviews are not enough for exam-ready', () => {
    const cards = [card(['t'], '2026-12-20', [{ date: '2026-12-05', grade: 4 }, { date: '2026-12-09', grade: 4 }])]
    expect(one([ev('t', 'teach')], cards).state).toBe('can-explain')
  })

  it('exam-ready is kept after the reviews are old', () => {
    const cards = [card(['t'], '2026-12-20', [{ date: '2026-11-05', grade: 4 }, { date: '2026-11-06', grade: 4 }, { date: '2026-11-10', grade: 5 }])]
    expect(one([ev('t', 'teach')], cards).state).toBe('exam-ready')
  })

  it('a card due before today sets refresh and keeps the state', () => {
    const cards = [card(['t'], '2026-12-09', [{ date: '2026-12-01', grade: 4 }])]
    expect(one([ev('t', 'teach')], cards)).toEqual({ state: 'can-explain', refresh: true })
  })

  it('a card due today does not set refresh', () => {
    const cards = [card(['t'], TODAY)]
    expect(one([], cards).refresh).toBe(false)
  })

  it('card reviews alone give seen', () => {
    const cards = [card(['t'], '2026-12-20', [{ date: '2026-12-01', grade: 2 }])]
    expect(one([], cards).state).toBe('seen')
  })

  it('evidence on an alias counts for the target topic', () => {
    const states = topicStates(['t_new'], [ev('t_old', 'teach')], [], TODAY, { t_old: 't_new' })
    expect(states['t_new']?.state).toBe('can-explain')
  })

  it('an alias cycle terminates', () => {
    const states = topicStates(['a', 'b'], [ev('a', 'seen')], [], TODAY, { a: 'b', b: 'a' })
    expect(['a', 'b'].map((id) => states[id]?.state)).toContain('seen')
    expect(['a', 'b'].map((id) => states[id]?.state).filter((s) => s === 'seen')).toHaveLength(1)
  })

  it('evidence for unknown topic ids is ignored', () => {
    const states = topicStates(['t'], [ev('other', 'teach')], [], TODAY)
    expect(Object.keys(states)).toEqual(['t'])
    expect(states['t']?.state).toBe('new')
  })

  it('returns a state for every requested topic id', () => {
    const states = topicStates(['a', 'b'], [ev('a', 'seen')], [], TODAY)
    expect(states['a']?.state).toBe('seen')
    expect(states['b']).toEqual({ state: 'new', refresh: false })
  })
})

describe('resolveTopic', () => {
  it('follows alias chains', () => {
    expect(resolveTopic('a', { a: 'b', b: 'c' })).toBe('c')
  })

  it('returns the id itself when there is no alias', () => {
    expect(resolveTopic('x', {})).toBe('x')
  })

  it('stops on cycles', () => {
    expect(['a', 'b']).toContain(resolveTopic('a', { a: 'b', b: 'a' }))
  })
})

describe('constants', () => {
  it('uses the agreed thresholds and labels', () => {
    expect(TOPIC_THRESHOLDS).toEqual({ canExplainOpenAnswers: 3, recallWindowDays: 14, recallMin: 0.8, recallMinReviews: 3 })
    expect(TOPIC_STATE_LABELS).toEqual({
      new: 'Not opened yet',
      seen: 'Seen',
      'can-explain': 'Can explain',
      'exam-ready': 'Exam-ready',
    })
    expect(REFRESH_LABEL).toBe('Worth a refresh')
  })
})
