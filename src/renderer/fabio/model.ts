/** Fabio's pure helpers: route, project time from Tito, wording. No DOM, no I/O. */
import type { ProjectView } from '../../main/wiring/types'
import type { TitoSample } from '../../tito/TitoRecorder'
import { weekDates } from '../orazio/dates'

export type FabioRoute = { kind: 'list' } | { kind: 'project'; id: string }

/** `#fabio` -> list, `#fabio/<id>` -> that project. */
export function parseFabioRoute(hash: string): FabioRoute {
  const segments = hash.replace(/^#\/?/, '').split('/')
  const id = segments[1]
  if (id === undefined || id === '') return { kind: 'list' }
  try {
    return { kind: 'project', id: decodeURIComponent(id) }
  } catch {
    return { kind: 'list' }
  }
}

export const projectHash = (id: string): string => `fabio/${encodeURIComponent(id)}`

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Lower-case words that mark a window title as belonging to the project: folder name, URL host (with port when local). */
export function matchTerms(project: { folder: string; url?: string }): string[] {
  const terms: string[] = []
  const folder = project.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (folder.length >= 3) terms.push(folder)
  if (project.url) {
    try {
      const u = new URL(project.url)
      const host = LOCAL_HOSTS.has(u.hostname) ? u.host : u.hostname
      if (host.length >= 3) terms.push(host.toLowerCase())
    } catch {
      // an invalid URL adds no term
    }
  }
  return terms
}

/** Seconds of active (not idle, not excluded) samples whose window title contains one of the terms. */
export function secondsFor(samples: readonly TitoSample[], terms: readonly string[]): number {
  if (terms.length === 0) return 0
  let total = 0
  for (const s of samples) {
    if (s.idle || s.title === 'excluded') continue
    const title = s.title.toLowerCase()
    if (!terms.some((t) => title.includes(t))) continue
    const span = (Date.parse(s.end) - Date.parse(s.start)) / 1000
    if (Number.isFinite(span) && span > 0) total += span
  }
  return Math.round(total)
}

/** Monday of `today`'s week up to `today` (YYYY-MM-DD each). */
export function weekSoFar(today: string): string[] {
  return weekDates(today).filter((d) => d <= today)
}

/** `2 h 15 min`, `40 min`, `0 min`. */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const DAY_MS = 86_400_000
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** `Today`, `Yesterday`, `3 days ago`, or the date; null = nothing in the folder. */
export function touchedText(ms: number | null, nowMs: number): string {
  if (ms === null) return 'No files yet'
  const days = Math.floor((nowMs - ms) / DAY_MS)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 14) return `${days} days ago`
  return dayFmt.format(new Date(ms))
}

/** FR-FAB-04 as words. A project without an address cannot be probed. */
export function runningText(view: Pick<ProjectView, 'status' | 'project'>): string {
  if (!view.project.url) return 'No address'
  return view.status === 'up' ? 'Running' : 'Stopped'
}

export function openTodoCount(view: Pick<ProjectView, 'statusFile'>): number | null {
  return view.statusFile === null ? null : view.statusFile.todos.filter((t) => !t.done).length
}

export const todoCountText = (n: number | null): string => (n === null ? 'No STATUS.md yet' : n === 1 ? '1 open to-do' : `${n} open to-dos`)
