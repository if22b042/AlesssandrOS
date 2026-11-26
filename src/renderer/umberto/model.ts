/** Pure helpers of the Umberto screens (no DOM, no React), so they can be tested without a browser. */

export const DEFAULT_MOODLE_URL = 'https://moodle.technikum-wien.at'
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024
export const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
export const COLLECTIONS = 'collections'

/** Window title while a PDF is open: Tito's study rule recognises `.pdf` in it (FR-UMB-12). */
export function windowTitle(pdfName: string | null): string {
  return pdfName === null ? 'AlessandrOS' : `AlessandrOS — ${pdfName}`
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'short', year: 'numeric' })
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : when.format(d)
}

/** "Last sync 10:15" today, "Last sync 3 Nov 2026" otherwise, "Not synced yet" when never. */
export function lastSyncText(lastRun: string | null, now: Date): string {
  if (lastRun === null) return 'Not synced yet'
  const d = new Date(lastRun)
  if (Number.isNaN(d.getTime())) return 'Not synced yet'
  return when.format(d) === when.format(now) ? `Last sync ${clock.format(d)}` : `Last sync ${when.format(d)}`
}

export function badgeText(badge: 'new' | 'updated' | null): string {
  return badge === 'new' ? 'New' : badge === 'updated' ? 'Updated' : ''
}

/** Calm wording for a sign-in failure (never shows raw network text or the user's input). */
export function signInErrorText(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e)).toLowerCase()
  if (/username|password|invalidlogin|credential|sign-in failed/.test(text)) return 'Wrong username or password'
  return 'Moodle not reachable'
}

/** An https URL without path tricks, or null. */
export function normalizeMoodleUrl(input: string): string | null {
  const trimmed = input.trim()
  if (trimmed === '') return null
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
    return url.origin + url.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** Same rule as the main side for folder names (`isFolderName`). */
export function isCollectionName(name: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,79}$/u.test(name) && !name.endsWith('.') && !name.endsWith(' ')
}

export function clampPage(page: number, count: number): number {
  if (!Number.isFinite(page)) return 1
  return Math.min(Math.max(1, Math.round(page)), Math.max(1, count))
}

export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction === 1) return ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? zoom
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001) ?? zoom
}

/** Pages whose text contains the query (case-insensitive), with the number of hits on each. */
export function matchPages(texts: readonly string[], query: string): { page: number; count: number }[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const out: { page: number; count: number }[] = []
  texts.forEach((text, i) => {
    const hay = text.toLowerCase()
    let count = 0
    for (let at = hay.indexOf(q); at !== -1; at = hay.indexOf(q, at + q.length)) count++
    if (count > 0) out.push({ page: i + 1, count })
  })
  return out
}

/** Binary to base64 in chunks (a spread of 100 MB would overflow the call stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(out)
}

/** Semester to show first: the newest one. */
export function pickSemester(semesters: readonly string[], current: string | null): string | null {
  if (current !== null && (current === COLLECTIONS || semesters.includes(current))) return current
  return semesters[0] ?? null
}

/** One-line quote preview for a note card. */
export function quotePreview(quote: string, max = 160): string {
  const flat = quote.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}
