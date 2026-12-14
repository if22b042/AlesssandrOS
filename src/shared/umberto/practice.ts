/** Practice logic for the Umberto subject pages (pure: no Node or DOM imports). */

export const GRADE_THRESHOLDS: readonly [number, number, number, number] = [50, 62.5, 75, 87.5]

export const GRADE_NAMES: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: '1 Sehr gut',
  2: '2 Gut',
  3: '3 Befriedigend',
  4: '4 Genügend',
  5: '5 Nicht genügend',
}

/** Percent below thresholds[0] is grade 5, below thresholds[1] is 4, and so on; at or above the last is 1. */
export function gradeFromPercent(pct: number, thresholds: readonly number[] = GRADE_THRESHOLDS): 1 | 2 | 3 | 4 | 5 {
  for (let i = 0; i < 4; i++) {
    if (pct < thresholds[i]!) return (5 - i) as 1 | 2 | 3 | 4 | 5
  }
  return 1
}

export interface ScopeTopic {
  id: string
  title: string
  /** Lecture file names of this topic. */
  files: string[]
}

export interface Scope {
  kind: 'cards' | 'quiz' | 'mock'
  /** cards 1..30 (default 12), quiz 1..15 (default 6), mock 0 (mock ignores count). */
  count: number
  difficulty: 'easy' | 'normal' | 'hard'
  /** Topic ids the user narrowed to; [] = whole subject. */
  only: string[]
  /** Topic ids that get extra weight. */
  weight: string[]
  /** Lecture numbers that referenced a topic (e.g. `VO 3–4`), keyed by topic id. Only present when some exist. */
  lectureRefs?: Record<string, number[]>
}

const COUNT_DEFAULT = { cards: 12, quiz: 6 } as const
const COUNT_RANGE = { cards: [1, 30], quiz: [1, 15] } as const

const LECTURE_REF = /\b(?:VO|lectures?|L)\s*(\d+)(?:\s*[–-]\s*(\d+))?/gi
const NARROWING = /\b(?:only|nothing but|just|exclusively|nur)\b/i

/** True when the file name contains the number as a separate digit run (VO3, VO 03, 03-series.pdf); not 13.pdf for 3. */
function hasLectureNumber(file: string, n: number): boolean {
  return (file.match(/\d+/g) ?? []).some((run) => Number(run) === n)
}

/** Lecture numbers that exist in the subject (digit runs of the lecture file names). */
function availableLectureNumbers(lectures: string[]): Set<number> {
  return new Set(lectures.flatMap((f) => (f.match(/\d+/g) ?? []).map(Number)))
}

/** Expands references like `VO 3-5` to the lecture numbers that exist; ranges never expand past them. */
function parseLectureRefs(text: string, available: Set<number>): { numbers: number[]; stripped: string } {
  const numbers: number[] = []
  const stripped = text.replace(LECTURE_REF, (_m, a: string, b: string | undefined) => {
    const from = Number(a)
    const to = b === undefined ? from : Number(b)
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    for (const n of available) if (n >= lo && n <= hi) numbers.push(n)
    return ' '
  })
  return { numbers, stripped }
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Case-insensitive whole-word match: the word is not part of a longer letter run. */
function hasWord(text: string, word: string): boolean {
  return new RegExp(`(?<!\\p{L})${escapeRegExp(word)}(?!\\p{L})`, 'iu').test(text)
}

function matchesTitle(lower: string, title: string): boolean {
  const t = title.trim()
  if (t === '') return false
  if (hasWord(lower, t)) return true
  const words = t.split(/[^\p{L}]+/u).filter((w) => w.length >= 4)
  if (words.length === 0) return false
  const hits = words.filter((w) => hasWord(lower, w)).length
  return hits >= Math.min(2, words.length)
}

/** Rounds to an integer and clamps to the kind's range; a non-finite value gives the default. */
function clampCount(kind: 'cards' | 'quiz', value: number): number {
  if (!Number.isFinite(value)) return COUNT_DEFAULT[kind]
  const [min, max] = COUNT_RANGE[kind]
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function parseScope(text: string, topics: ScopeTopic[], lectures: string[], kind?: Scope['kind']): Scope {
  const lower = text.toLowerCase()
  const available = availableLectureNumbers(lectures)
  const { numbers, stripped } = parseLectureRefs(text, available)
  const strippedLower = stripped.toLowerCase()

  let resolvedKind: Scope['kind'] = kind ?? 'cards'
  if (/\b(?:mock|exam)\b/.test(lower)) resolvedKind = 'mock'
  else if (/\b(?:quiz|questions)\b/.test(lower)) resolvedKind = 'quiz'

  let difficulty: Scope['difficulty'] = 'normal'
  if (/\b(?:hard|harder|difficult|tough)\b/.test(lower)) difficulty = 'hard'
  else if (/\b(?:easy|simple)\b/.test(lower)) difficulty = 'easy'

  let count = 0
  if (resolvedKind !== 'mock') {
    // Number next to a count word first, then a number after one, then any number (decimals are rounded).
    const found =
      strippedLower.match(/(\d+(?:[.,]\d+)?)\s*(?:cards?|questions?|items?)\b/) ??
      strippedLower.match(/\b(?:cards?|questions?|items?)\s*(\d+(?:[.,]\d+)?)/) ??
      strippedLower.match(/\d+(?:[.,]\d+)?/)
    const value = found ? Number((found[1] ?? found[0]).replace(',', '.')) : NaN
    count = clampCount(resolvedKind, value)
  }

  const refsByTopic: Record<string, number[]> = {}
  const refNumbers = [...new Set(numbers)]
  for (const t of topics) {
    const refs = refNumbers.filter((n) => t.files.some((f) => hasLectureNumber(f, n)))
    if (refs.length > 0) refsByTopic[t.id] = refs.sort((a, b) => a - b)
  }

  const matched = topics.filter((t) => refsByTopic[t.id] !== undefined || matchesTitle(lower, t.title))
  const ids = matched.map((t) => t.id)
  const narrow = NARROWING.test(text)

  const scope: Scope = {
    kind: resolvedKind,
    count,
    difficulty,
    only: narrow ? ids : [],
    weight: narrow ? [] : ids,
  }
  if (Object.keys(refsByTopic).length > 0) scope.lectureRefs = refsByTopic
  return scope
}

/** Lecture numbers as ranges: [3, 4] -> "3–4", [1, 3, 4] -> "1, 3–4". */
function formatLectureNumbers(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b)
  const parts: string[] = []
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    parts.push(j > i ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`)
    i = j + 1
  }
  return parts.join(', ')
}

export function scopeLine(scope: Scope, topics: ScopeTopic[], lectureCount: number): string {
  const label = (ids: string[]): string =>
    topics
      .filter((t) => ids.includes(t.id))
      .map((t) => {
        const refs = scope.lectureRefs?.[t.id]
        return refs && refs.length > 0 ? `${t.title} (VO ${formatLectureNumbers(refs)})` : t.title
      })
      .join(', ')

  const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)
  const parts: string[] = []
  if (scope.kind === 'mock') {
    parts.push(scope.only.length > 0 ? `Mock exam, only ${label(scope.only)}` : 'Mock exam, whole subject')
  } else if (scope.only.length > 0) {
    parts.push(`Only ${label(scope.only)}`)
  } else {
    parts.push(`All ${lectureCount} ${plural(lectureCount, 'lecture', 'lectures')}`)
  }
  if (scope.weight.length > 0) parts.push(`extra weight on ${label(scope.weight)}`)
  parts.push(scope.difficulty)
  if (scope.kind === 'cards') parts.push(`${scope.count} ${plural(scope.count, 'card', 'cards')}`)
  if (scope.kind === 'quiz') parts.push(`${scope.count} ${plural(scope.count, 'question', 'questions')}`)
  return parts.join(', ')
}

/**
 * Splits `count` items over topic ids.
 *
 * Weighted-first ordering: weighted topics come before unweighted ones, each group in the given order.
 * - count < topic count: walk that order and give the first `count` topics 1 each, but a weighted topic
 *   only while weighted topics stay within the cap.
 * - count >= topic count: every topic gets 1 first (coverage wins, so the weighted total can exceed the cap
 *   when there are more weighted topics than the cap). The remaining items go round-robin in `boost` order
 *   (highest first, ties in the given order): weighted topics take up to 2 per round, but only while the
 *   weighted total is under the cap; unweighted topics take 1.
 * The cap is ceil(count / 2) weighted items, unless every topic is weighted (then there is no cap).
 * Weighted total = max(cap, number of weighted topics).
 */
export function allocate(
  count: number,
  topicIds: string[],
  weight: string[],
  boost: Record<string, number> = {},
): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(topicIds.map((id) => [id, 0]))
  const total = Number.isFinite(count) ? Math.round(count) : 0
  if (topicIds.length === 0 || total <= 0) return out
  const weighted = new Set(weight.filter((id) => topicIds.includes(id)))
  const cap = weighted.size === topicIds.length ? Infinity : Math.ceil(total / 2)
  const ordered = [...topicIds.filter((id) => weighted.has(id)), ...topicIds.filter((id) => !weighted.has(id))]

  if (total < topicIds.length) {
    let picked = 0
    let weightedPicked = 0
    for (const id of ordered) {
      if (picked === total) break
      if (weighted.has(id)) {
        if (weightedPicked >= cap) continue
        weightedPicked++
      }
      out[id] = 1
      picked++
    }
    return out
  }

  // Coverage first: every topic gets 1 (weighted or not). The cap only limits extra items for weighted topics.
  for (const id of topicIds) out[id] = 1
  let weightedTotal = weighted.size
  let remaining = total - Object.values(out).reduce((sum, v) => sum + v, 0)
  const order = [...topicIds].sort((a, b) => (boost[b] ?? 0) - (boost[a] ?? 0))

  while (remaining > 0) {
    for (const id of order) {
      if (remaining === 0) break
      if (weighted.has(id)) {
        const take = Math.min(2, cap - weightedTotal, remaining)
        if (take <= 0) continue
        out[id]! += take
        weightedTotal += take
        remaining -= take
      } else {
        out[id]! += 1
        remaining -= 1
      }
    }
  }
  return out
}

export type MistakeType = 'concept' | 'calculation' | 'misread'

const MISTAKE_ORDER: MistakeType[] = ['concept', 'calculation', 'misread']

/** A pattern shows from 6 typed mistakes when one type holds at least 50%. */
export function mistakePattern(types: MistakeType[]): { type: MistakeType; share: number } | null {
  if (types.length < 6) return null
  let best: { type: MistakeType; share: number } | null = null
  for (const type of MISTAKE_ORDER) {
    const share = types.filter((t) => t === type).length / types.length
    if (!best || share > best.share) best = { type, share }
  }
  return best && best.share >= 0.5 ? best : null
}

export function mistakeLine(p: { type: MistakeType; share: number }): string {
  if (p.type === 'calculation') return 'Points went mostly to calculation slips, not concepts.'
  if (p.type === 'concept') return 'Points went mostly to concept gaps.'
  return 'Points went mostly to misread questions.'
}

/** Multiple-choice options only when they are usable and the right one is not the longest (a tell); otherwise undefined and the card stays open. */
export function fairChoices(choices: string[] | undefined, answer: string): string[] | undefined {
  if (!choices || choices.length < 2 || choices.length > 6 || !choices.includes(answer)) return undefined
  const longest = Math.max(...choices.filter((c) => c !== answer).map((c) => c.length))
  return answer.length > longest ? undefined : choices
}

/** Own reader questions: at most 10% of a subject's cards, counting the one being added. */
export function ownQuestionAllowed(ownCards: number, totalCards: number): boolean {
  return (ownCards + 1) / (totalCards + 1) <= 0.1
}
