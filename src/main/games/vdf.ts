export type VdfValue = string | VdfObject
export interface VdfObject {
  [key: string]: VdfValue | VdfValue[] | undefined
}

interface ParseState {
  src: string
  i: number
}

function skipWsAndComments(s: ParseState): void {
  while (s.i < s.src.length) {
    const ch = s.src[s.i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      s.i += 1
      continue
    }
    if (ch === '/' && s.src[s.i + 1] === '/') {
      s.i += 2
      while (s.i < s.src.length && s.src[s.i] !== '\n' && s.src[s.i] !== '\r') s.i += 1
      continue
    }
    break
  }
}

function readQuoted(s: ParseState): string {
  if (s.src[s.i] !== '"') throw new Error(`Expected " at ${s.i}`)
  s.i += 1
  let out = ''
  while (s.i < s.src.length) {
    const ch = s.src[s.i] as string
    if (ch === '"') {
      s.i += 1
      return out
    }
    if (ch === '\\') {
      const next = s.src[s.i + 1]
      if (next === '"' || next === '\\') {
        out += next
        s.i += 2
        continue
      }
      if (next === 'n') {
        out += '\n'
        s.i += 2
        continue
      }
      if (next === 't') {
        out += '\t'
        s.i += 2
        continue
      }
      // Unknown escape: keep the backslash and the char.
      if (next !== undefined) {
        out += '\\' + next
        s.i += 2
        continue
      }
    }
    out += ch
    s.i += 1
  }
  throw new Error('Unterminated quoted string')
}

function parseObject(s: ParseState): VdfObject {
  if (s.src[s.i] !== '{') throw new Error(`Expected { at ${s.i}`)
  s.i += 1
  const obj: VdfObject = {}
  while (true) {
    skipWsAndComments(s)
    if (s.i >= s.src.length) throw new Error('Unterminated object')
    if (s.src[s.i] === '}') {
      s.i += 1
      return obj
    }
    const key = readQuoted(s).toLowerCase()
    skipWsAndComments(s)
    if (s.i >= s.src.length) throw new Error('Unterminated object')
    let value: VdfValue
    if (s.src[s.i] === '{') {
      value = parseObject(s)
    } else if (s.src[s.i] === '"') {
      value = readQuoted(s)
    } else {
      throw new Error(`Expected value at ${s.i}`)
    }
    const existing = obj[key]
    if (existing === undefined) {
      obj[key] = value
    } else if (Array.isArray(existing)) {
      existing.push(value)
    } else {
      obj[key] = [existing, value]
    }
  }
}

/** Minimal Valve KeyValues parser. Keys are normalized to lower case. */
export function parseVdf(text: string): VdfObject {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const s: ParseState = { src, i: 0 }
  skipWsAndComments(s)
  const root: VdfObject = {}
  while (s.i < s.src.length) {
    skipWsAndComments(s)
    if (s.i >= s.src.length) break
    if (s.src[s.i] !== '"') throw new Error(`Expected key at ${s.i}`)
    const key = readQuoted(s).toLowerCase()
    skipWsAndComments(s)
    let value: VdfValue
    if (s.src[s.i] === '{') value = parseObject(s)
    else if (s.src[s.i] === '"') value = readQuoted(s)
    else throw new Error(`Expected value at ${s.i}`)
    const existing = root[key]
    if (existing === undefined) root[key] = value
    else if (Array.isArray(existing)) existing.push(value)
    else root[key] = [existing, value]
    skipWsAndComments(s)
  }
  return root
}

export function vdfString(value: VdfValue | VdfValue[] | undefined): string | null {
  return typeof value === 'string' ? value : null
}

export function vdfObject(value: VdfValue | VdfValue[] | undefined): VdfObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as VdfObject) : null
}
