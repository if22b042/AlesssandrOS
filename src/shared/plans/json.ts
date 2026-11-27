/** Defensive JSON extraction from model output that may carry code fences or chatter around it. */

/** Index just after the balanced value starting at `start` (`{` or `[`), respecting strings; -1 if unbalanced. */
function balancedEnd(text: string, start: number): number {
  const open = text[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === open) depth++
    else if (c === close && --depth === 0) return i + 1
  }
  return -1
}

/** First parseable JSON object or array found in `output`; undefined when there is none. */
export function extractJson(output: string | undefined): unknown {
  if (!output) return undefined
  const text = output.replace(/```[a-z]*/gi, ' ')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c !== '{' && c !== '[') continue
    const end = balancedEnd(text, i)
    if (end < 0) continue
    const slice = text.slice(i, end)
    try {
      return JSON.parse(slice)
    } catch {
      try {
        // Trailing commas are the commonest model slip.
        return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'))
      } catch {
        // keep scanning from the next bracket
      }
    }
  }
  return undefined
}

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
export const asString = (v: unknown, max = 500): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined)
export const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : undefined
}
