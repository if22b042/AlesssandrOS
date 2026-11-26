/** Owner: U4. Fuzzy name matching for projects and games. Pure. */

export function norm(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[b.length] ?? 0
}

function score(query: string, name: string): number {
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(query)) return 2
  const allowed = query.length <= 4 ? 1 : 2
  const d = distance(query, name)
  if (d <= allowed) return 3 + d
  // A typo in one word of a longer name.
  const best = Math.min(...name.split(' ').map((w) => distance(query, w)))
  return best <= allowed ? 6 + best : Infinity
}

export type FuzzyResult<T> = { kind: 'found'; item: T } | { kind: 'none' } | { kind: 'ambiguous'; names: string[] }

/** Best match by name; a tie at the best score is ambiguous (never guess between two projects). */
export function fuzzyFind<T extends { name: string }>(query: string, items: readonly T[]): FuzzyResult<T> {
  const q = norm(query)
  if (q === '') return { kind: 'none' }
  const scored = items.map((item) => ({ item, s: score(q, norm(item.name)) })).filter((x) => x.s !== Infinity)
  if (scored.length === 0) return { kind: 'none' }
  const best = Math.min(...scored.map((x) => x.s))
  const top = scored.filter((x) => x.s === best)
  if (top.length === 1 && top[0]) return { kind: 'found', item: top[0].item }
  return { kind: 'ambiguous', names: top.map((x) => x.item.name) }
}
