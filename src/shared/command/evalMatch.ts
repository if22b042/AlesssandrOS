/** Owner: B8b. Partial matching of an interpreted action against an eval-set expectation. */

export interface EvalEntry {
  text: string
  /** Partial action: listed fields must equal; arrays need equal length with partially matching elements. */
  expected: Record<string, unknown>
  ambiguous?: boolean
  /** Other action types that are acceptable answers for an ambiguous text. */
  alsoAccept?: string[]
}

export interface EvalSet {
  now: string
  entries: EvalEntry[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function partialMatch(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => partialMatch(e, actual[i]))
  }
  if (isRecord(expected)) {
    return isRecord(actual) && Object.entries(expected).every(([key, value]) => partialMatch(value, actual[key]))
  }
  return expected === actual
}

/** Full match, or (for ambiguous entries) an accepted alternative action type. */
export function entryMatches(entry: EvalEntry, actual: { action: string }): boolean {
  if (partialMatch(entry.expected, actual)) return true
  return entry.alsoAccept?.includes(actual.action) ?? false
}
