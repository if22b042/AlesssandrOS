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

function parseLectureRefs(text: string): { numbers: number[]; stripped: string } {
  const numbers: number[] = []
  const stripped = text.replace(LECTURE_REF, (_m, a: string, b: string | undefined) => {
    const from = Number(a)
    const to = b === undefined ? from : Number(b)
    for (let n = Math.min(from, to); n <= Math.max(from, to); n++) numbers.push(n)
    return ' '
  })
  return { numbers, stripped }
}

function matchesTitle(lower: string, title: string): boolean {
  const t = title.toLowerCase()
  if (lower.includes(t)) return true
  const words = t.split(/[^\p{L}]+/u).filter((w) => w.length >= 4)
  if (words.length === 0) return false
  const hits = words.filter((w) => lower.includes(w)).length
  return hits >= Math.min(2, words.length)
}

export function parseScope(text: string, topics: ScopeTopic[], lectures: string[], kind?: Scope['kind']): Scope {
  const lower = text.toLowerCase()
  const { numbers, stripped } = parseLectureRefs(text)
  const strippedLower = stripped.toLowerCase()

  let resolvedKind: Scope['kind'] = kind ?? 'cards'
  if (/\b(?:mock|exam)\b/.test(lower)) resolvedKind = 'mock'
  else if (/\b(?:quiz|questions)\b/.test(lower)) resolvedKind = 'quiz'

  let difficulty: Scope['difficulty'] = 'normal'
  if (/\b(?:hard|harder|difficult|tough)\b/.test(lower)) difficulty = 'hard'
  else if (/\b(?:easy|simple)\b/.test(lower)) difficulty = 'easy'

  let count = 0
  if (resolvedKind !== 'mock') {
    const found =
      strippedLower.match(/(\d+)\s*(?:cards?|questions?|items?)\b/) ??
      strippedLower.match(/\b(?:cards?|questions?|items?)\s*(\d+)/) ??
      strippedLower.match(/\d+/)
    const [min, max] = COUNT_RANGE[resolvedKind]
    count = found ? Math.min(max, Math.max(min, Number(found[1] ?? found[0]))) : COUNT_DEFAULT[resolvedKind]
  }

  const refsByTopic: Record<string, number[]> = {}
  const knownNumbers = [...new Set(numbers)].filter(
    (n) => lectures.length === 0 || lectures.some((f) => hasLectureNumber(f, n)),
  )
  for (const t of topics) {
    const refs = knownNumbers.filter((n) => t.files.some((f) => hasLectureNumber(f, n)))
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

  const parts: string[] = []
  if (scope.kind === 'mock') {
    parts.push(scope.only.length > 0 ? `Mock exam, only ${label(scope.only)}` : 'Mock exam, whole subject')
  } else if (scope.only.length > 0) {
    parts.push(`Only ${label(scope.only)}`)
  } else {
    parts.push(`All ${lectureCount} lectures`)
  }
  if (scope.weight.length > 0) parts.push(`extra weight on ${label(scope.weight)}`)
  parts.push(scope.difficulty)
  if (scope.kind === 'cards') parts.push(`${scope.count} cards`)
  if (scope.kind === 'quiz') parts.push(`${scope.count} questions`)
  return parts.join(', ')
}

/**
 * Splits `count` items over topic ids. Without enough items for every topic, the first `count` topics
 * (weighted first, then the given order) get 1 each. Otherwise every topic gets 1, then the rest go
 * round-robin: weighted topics take 2 per round, unweighted 1; `boost` (0..1, weak topics) orders each round.
 * Weighted topics together stay within ceil(count / 2) unless every topic is weighted.
 */
export function allocate(
  count: number,
  topicIds: string[],
  weight: string[],
  boost: Record<string, number> = {},
): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(topicIds.map((id) => [id, 0]))
  if (topicIds.length === 0 || count <= 0) return out
  const weighted = new Set(weight.filter((id) => topicIds.includes(id)))
  const base = topicIds.map((id, i) => ({ id, i }))

  if (count < topicIds.length) {
    const order = [...base].sort((a, b) => Number(!weighted.has(a.id)) - Number(!weighted.has(b.id)) || a.i - b.i)
    for (const { id } of order.slice(0, count)) out[id] = 1
    return out
  }

  for (const id of topicIds) out[id] = 1
  let remaining = count - topicIds.length
  const cap = weighted.size === topicIds.length ? Infinity : Math.ceil(count / 2)
  let weightedTotal = [...weighted].reduce((sum, id) => sum + out[id]!, 0)
  const order = [...base]
    .sort((a, b) => (boost[b.id] ?? 0) - (boost[a.id] ?? 0) || a.i - b.i)
    .map((x) => x.id)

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

/** Own reader questions: at most 10% of a subject's cards, counting the one being added. */
export function ownQuestionAllowed(ownCards: number, totalCards: number): boolean {
  return (ownCards + 1) / (totalCards + 1) <= 0.1
}
