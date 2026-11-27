import type { TitoSample } from '../../tito/TitoRecorder'
import type { TitoDeviceRow, TitoRow, TitoSummary } from '../../shared/tito'
import { viennaDay } from '../wiring/util'
import { classify, projectOf, type CategoryContext, type ProjectRef } from './categories'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

const round2 = (n: number): number => Math.round(n * 100) / 100

function ms(iso: string): number {
  return Date.parse(iso)
}

function bump(map: Map<string, TitoRow>, key: string, minutes: number, init: () => TitoRow): void {
  const row = map.get(key) ?? init()
  row.minutes += minutes
  map.set(key, row)
}

function sorted(map: Map<string, TitoRow>): TitoRow[] {
  return [...map.values()]
    .map((r) => ({ ...r, minutes: round2(r.minutes) }))
    .sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label))
}

/** FR-TIT-05: totals per app, site, category, project, device and day. Active time only; idle is counted apart. */
export function summarize(
  samples: readonly TitoSample[],
  ctx: CategoryContext,
  projects: readonly ProjectRef[],
  range: { from: string; to: string },
): TitoSummary {
  const apps = new Map<string, TitoRow>()
  const sites = new Map<string, TitoRow>()
  const categories = new Map<string, TitoRow>()
  const projectRows = new Map<string, TitoRow>()
  const devices = new Map<string, number>()
  const days = new Map<string, number>()
  let active = 0
  let idle = 0

  for (const s of samples) {
    const minutes = Math.max(0, (ms(s.end) - ms(s.start)) / MINUTE_MS)
    if (minutes === 0) continue
    if (s.idle) {
      idle += minutes
      continue
    }
    active += minutes
    const c = classify(s.process, s.title, ctx)
    const appCategory = classify(s.process, '', ctx).category
    bump(apps, c.app, minutes, () => ({ label: c.app, minutes: 0, category: appCategory }))
    if (c.site) bump(sites, c.site, minutes, () => ({ label: c.site as string, minutes: 0, category: c.category }))
    bump(categories, c.category, minutes, () => ({ label: c.category, minutes: 0 }))
    const project = projectOf(s.title, projects)
    if (project) bump(projectRows, project, minutes, () => ({ label: project, minutes: 0 }))
    devices.set(s.device, (devices.get(s.device) ?? 0) + minutes)
    const day = viennaDay(s.start)
    days.set(day, (days.get(day) ?? 0) + minutes)
  }

  const deviceRows: TitoDeviceRow[] = [...devices]
    .map(([device, minutes]) => ({ device, minutes: round2(minutes) }))
    .sort((a, b) => b.minutes - a.minutes || a.device.localeCompare(b.device))
  return {
    from: range.from,
    to: range.to,
    activeMinutes: round2(active),
    idleMinutes: round2(idle),
    apps: sorted(apps),
    sites: sorted(sites),
    categories: sorted(categories),
    projects: sorted(projectRows),
    devices: deviceRows,
    days: [...days].map(([date, minutes]) => ({ date, minutes: round2(minutes) })).sort((a, b) => a.date.localeCompare(b.date)),
  }
}

// ---- Retention aggregate (FR-TIT-11) -----------------------------------------------------------------

export interface AggRow {
  /** Vienna date. */
  day: string
  /** Vienna hour 0..23. */
  hour: number
  process: string
  site?: string
  category: string
  project?: string
  idle: boolean
  minutes: number
}

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', hourCycle: 'h23' })
const viennaHour = (t: number): number => Number(hourFmt.format(new Date(t)))

/**
 * Per hour per process/category rows. A sample that crosses an hour is split by overlap, so the sum of minutes is exactly
 * the sum of the samples. Titles are not kept; the site, category and project derived from them are.
 */
export function aggregateHourly(samples: readonly TitoSample[], ctx: CategoryContext, projects: readonly ProjectRef[]): AggRow[] {
  const rows = new Map<string, AggRow>()
  for (const s of samples) {
    const start = ms(s.start)
    const end = ms(s.end)
    if (!(end > start)) continue
    const c = s.idle ? { app: classify(s.process, '', ctx).app, category: 'Idle' } : classify(s.process, s.title, ctx)
    const project = s.idle ? undefined : projectOf(s.title, projects)
    for (let hourStart = Math.floor(start / HOUR_MS) * HOUR_MS; hourStart < end; hourStart += HOUR_MS) {
      const overlap = (Math.min(end, hourStart + HOUR_MS) - Math.max(start, hourStart)) / MINUTE_MS
      if (overlap <= 0) continue
      const day = viennaDay(new Date(hourStart))
      const hour = viennaHour(hourStart)
      const key = [day, hour, c.app, c.site ?? '', c.category, project ?? '', s.idle].join('|')
      const row = rows.get(key) ?? {
        day,
        hour,
        process: c.app,
        ...(c.site ? { site: c.site } : {}),
        category: c.category,
        ...(project ? { project } : {}),
        idle: s.idle,
        minutes: 0,
      }
      row.minutes += overlap
      rows.set(key, row)
    }
  }
  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.process.localeCompare(b.process))
}

export const totalMinutes = (rows: readonly AggRow[]): number => rows.reduce((sum, r) => sum + r.minutes, 0)
