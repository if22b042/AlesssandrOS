import { isAbsolute, posix } from 'node:path'

/**
 * Validates a caller-supplied path relative to the data folder: no `..`, not absolute, no drive letter, not inside `.git`.
 * Returns it normalised with forward slashes; `.` (the whole folder) only when `allowRoot`.
 */
export function normalizeRel(input: unknown, opts: { allowRoot?: boolean } = {}): string {
  const fail = (why: string): never => {
    throw new Error(`Invalid path "${String(input)}": ${why}`)
  }
  if (typeof input !== 'string' || input === '') return fail('empty')
  if (input.includes('\0')) return fail('contains a NUL character')
  if (isAbsolute(input) || /^[a-zA-Z]:/.test(input) || input.startsWith('/') || input.startsWith('\\')) return fail('must be relative')
  const unified = input.replace(/\\/g, '/')
  if (unified.split('/').includes('..')) return fail('contains ..')
  const rel = posix.normalize(unified).replace(/\/+$/, '')
  if (rel === '.' || rel === '') return opts.allowRoot ? '.' : fail('must name a file')
  if (rel.split('/')[0]?.toLowerCase() === '.git') return fail('inside .git')
  return rel
}

const COMMIT = /^[0-9a-f]{7,64}$/i

export function assertCommitId(value: unknown): string {
  if (typeof value !== 'string' || !COMMIT.test(value)) throw new Error(`Invalid commit id "${String(value)}"`)
  return value
}

/** ISO 8601 with the local offset, e.g. `2026-11-26T10:12:00+01:00`. */
export function isoLocal(d: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  const off = -d.getTimezoneOffset()
  const sign = off < 0 ? '-' : '+'
  const a = Math.abs(off)
  return `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`
}
