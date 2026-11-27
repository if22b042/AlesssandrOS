import { describe, expect, it } from 'vitest'
import { aggregateHourly, summarize, totalMinutes } from '../../../src/main/tito-insights/aggregate'
import type { TitoSample } from '../../../src/tito/TitoRecorder'

const ctx = { mappings: { processes: {}, sites: {} } }
const projects = [{ name: 'Alpha', folder: 'C:\\work\\alpha' }]

function s(device: string, process: string, title: string, start: string, end: string, idle = false): TitoSample {
  return { device, process, title, start, end, idle }
}

const samples: TitoSample[] = [
  s('pc', 'code', 'main.ts - alpha - Visual Studio Code', '2026-03-10T09:00:00+01:00', '2026-03-10T09:30:00+01:00'),
  s('pc', 'chrome', 'Cats - YouTube', '2026-03-10T09:30:00+01:00', '2026-03-10T09:45:00+01:00'),
  s('pc', 'chrome', '', '2026-03-10T09:45:00+01:00', '2026-03-10T10:00:00+01:00', true),
  s('laptop', 'code', 'x.ts - alpha - Visual Studio Code', '2026-03-11T08:00:00+01:00', '2026-03-11T08:10:00+01:00'),
]

describe('summarize', () => {
  const sum = summarize(samples, ctx, projects, { from: '2026-03-10', to: '2026-03-11' })

  it('splits active from idle time', () => {
    expect(sum.activeMinutes).toBe(55)
    expect(sum.idleMinutes).toBe(15)
  })
  it('totals per app, site, category, project, device and day', () => {
    expect(sum.apps.map((r) => [r.label, r.minutes])).toEqual([
      ['code', 40],
      ['chrome', 15],
    ])
    expect(sum.sites).toEqual([{ label: 'youtube', minutes: 15, category: 'Video' }])
    expect(sum.categories.map((r) => [r.label, r.minutes])).toEqual([
      ['Development', 40],
      ['Video', 15],
    ])
    expect(sum.projects).toEqual([{ label: 'Alpha', minutes: 40 }])
    expect(sum.devices).toEqual([
      { device: 'pc', minutes: 45 },
      { device: 'laptop', minutes: 10 },
    ])
    expect(sum.days).toEqual([
      { date: '2026-03-10', minutes: 45 },
      { date: '2026-03-11', minutes: 10 },
    ])
  })
  it('keeps every grouping equal to the active total', () => {
    for (const rows of [sum.apps, sum.categories]) expect(rows.reduce((t, r) => t + r.minutes, 0)).toBeCloseTo(sum.activeMinutes, 5)
    expect(sum.devices.reduce((t, r) => t + r.minutes, 0)).toBeCloseTo(sum.activeMinutes, 5)
  })
  it('never contains a window title', () => {
    expect(JSON.stringify(sum)).not.toContain('main.ts')
    expect(JSON.stringify(sum)).not.toContain('Cats')
  })
})

describe('aggregateHourly', () => {
  it('preserves the sum of minutes, idle included', () => {
    const rows = aggregateHourly(samples, ctx, projects)
    expect(totalMinutes(rows)).toBeCloseTo(70, 6)
    expect(totalMinutes(rows.filter((r) => !r.idle))).toBeCloseTo(55, 6)
  })
  it('splits a sample across hours by overlap and uses Vienna hours', () => {
    const rows = aggregateHourly([s('pc', 'code', 'a - alpha', '2026-03-10T09:50:00+01:00', '2026-03-10T10:20:00+01:00')], ctx, projects)
    expect(rows.map((r) => [r.hour, r.minutes])).toEqual([
      [9, 10],
      [10, 20],
    ])
    expect(rows[0]).toMatchObject({ day: '2026-03-10', process: 'code', category: 'Development', project: 'Alpha' })
  })
  it('keeps the Vienna day of each hour around midnight', () => {
    const rows = aggregateHourly([s('pc', 'code', '', '2026-03-10T23:30:00+01:00', '2026-03-11T00:30:00+01:00')], ctx, projects)
    expect(rows.map((r) => [r.day, r.hour, r.minutes])).toEqual([
      ['2026-03-10', 23, 30],
      ['2026-03-11', 0, 30],
    ])
  })
  it('merges equal keys and drops titles', () => {
    const rows = aggregateHourly(
      [s('pc', 'chrome', 'a - YouTube', '2026-03-10T09:00:00+01:00', '2026-03-10T09:10:00+01:00'), s('pc', 'chrome', 'b - YouTube', '2026-03-10T09:20:00+01:00', '2026-03-10T09:30:00+01:00')],
      ctx,
      projects,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ site: 'youtube', minutes: 20 })
    expect(JSON.stringify(rows)).not.toContain(' - ')
  })
})
