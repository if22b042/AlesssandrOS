/** `#history` and `#history/file/<path>` (each path piece URI-encoded). Pure: no DOM. */
export interface HistoryRoute {
  /** File whose timeline opens first; '' = none. */
  path: string
}

export function parseHistoryRoute(hash: string): HistoryRoute {
  const [, kind, ...rest] = hash.replace(/^#\/?/, '').split('?')[0]!.split('/')
  if (kind !== 'file') return { path: '' }
  try {
    return { path: rest.filter((p) => p !== '').map(decodeURIComponent).join('/') }
  } catch {
    return { path: '' }
  }
}

export function formatHistoryHash(path = ''): string {
  return path === '' ? 'history' : `history/file/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** The ISO instant for a local date (YYYY-MM-DD) and time (HH:MM), or null when either is incomplete. */
export function localInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null
  const d = new Date(`${date}T${time}:59`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** True when the newest backup is older than 3 days (NFR-REL-02), or none exists. */
export function backupIsStale(lastBackupIso: string | null, now: Date): boolean {
  if (lastBackupIso === null) return true
  return now.getTime() - Date.parse(lastBackupIso) > 3 * 24 * 3_600_000
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`
}

export function formatWhen(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}
