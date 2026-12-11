/** Topic-state rules for the Umberto subject pages (pure: dates are Vienna `YYYY-MM-DD` strings passed in). */
import { daysBetween } from '../plans/clock'

export type TopicStateName = 'new' | 'seen' | 'can-explain' | 'exam-ready'

export interface Evidence {
  /** ISO timestamp. */
  at: string
  topic: string
  kind: 'seen' | 'open' | 'teach' | 'mock' | 'card'
  ok: boolean
}

export interface TopicCard {
  topics: string[]
  /** Vienna date the card is next due. */
  due: string
  history: { date: string; grade: number }[]
}

export interface TopicState {
  state: TopicStateName
  refresh: boolean
}

export const TOPIC_THRESHOLDS = {
  canExplainOpenAnswers: 3,
  recallWindowDays: 14,
  recallMin: 0.8,
  recallMinReviews: 3,
}

export const TOPIC_STATE_LABELS: Record<TopicStateName, string> = {
  new: 'Not opened yet',
  seen: 'Seen',
  'can-explain': 'Can explain',
  'exam-ready': 'Exam-ready',
}

export const REFRESH_LABEL = 'Worth a refresh'

/** Follows alias chains to the final topic id; stops when a cycle is met. */
export function resolveTopic(id: string, aliases: Record<string, string>): string {
  const visited = new Set<string>([id])
  let current = id
  for (;;) {
    const next = aliases[current]
    if (next === undefined || visited.has(next)) return current
    visited.add(next)
    current = next
  }
}

interface Review {
  date: string
  grade: number
}

/** True when some review date D has >= recallMinReviews reviews in the window ending at D, with recalled share >= recallMin. */
function examReady(reviews: Review[], t: typeof TOPIC_THRESHOLDS): boolean {
  return reviews.some((anchor) => {
    const window = reviews.filter((r) => {
      const back = daysBetween(r.date, anchor.date)
      return back >= 0 && back < t.recallWindowDays
    })
    if (window.length < t.recallMinReviews) return false
    const recalled = window.filter((r) => r.grade >= 3).length
    return recalled / window.length >= t.recallMin
  })
}

/** Topic states for the given ids. Each state is the highest one reached; `refresh` flags a card due before `today`. */
export function topicStates(
  topicIds: string[],
  evidence: Evidence[],
  cards: TopicCard[],
  today: string,
  aliases: Record<string, string> = {},
  t: typeof TOPIC_THRESHOLDS = TOPIC_THRESHOLDS,
): Record<string, TopicState> {
  const wanted = new Set(topicIds)
  const resolve = (id: string): string => resolveTopic(id, aliases)

  const evidenceFor = new Map<string, Evidence[]>()
  for (const e of evidence) {
    const id = resolve(e.topic)
    if (!wanted.has(id)) continue
    evidenceFor.set(id, [...(evidenceFor.get(id) ?? []), e])
  }

  const cardsFor = new Map<string, TopicCard[]>()
  for (const c of cards) {
    const ids = new Set(c.topics.map(resolve).filter((id) => wanted.has(id)))
    for (const id of ids) cardsFor.set(id, [...(cardsFor.get(id) ?? []), c])
  }

  const out: Record<string, TopicState> = {}
  for (const id of topicIds) {
    const items = evidenceFor.get(id) ?? []
    const topicCards = cardsFor.get(id) ?? []
    const reviews: Review[] = topicCards.flatMap((c) => c.history)

    let state: TopicStateName = 'new'
    if (items.length > 0 || reviews.length > 0) state = 'seen'

    const okTeach = items.some((e) => e.ok && e.kind === 'teach')
    const okOpenOrMock = items.filter((e) => e.ok && (e.kind === 'open' || e.kind === 'mock')).length
    if (okTeach || okOpenOrMock >= t.canExplainOpenAnswers) state = 'can-explain'

    if (state === 'can-explain' && examReady(reviews, t)) state = 'exam-ready'

    const refresh = topicCards.some((c) => c.due < today)
    out[id] = { state, refresh }
  }
  return out
}
