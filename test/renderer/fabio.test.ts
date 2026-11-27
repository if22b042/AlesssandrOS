import { describe, expect, it } from 'vitest'
import { formatDuration, matchTerms, openTodoCount, parseFabioRoute, projectHash, runningText, secondsFor, todoCountText, touchedText, weekSoFar } from '../../src/renderer/fabio/model'
import type { TitoSample } from '../../src/tito/TitoRecorder'

const sample = (title: string, start: string, end: string, idle = false): TitoSample => ({ device: 'pc', process: 'x.exe', title, start, end, idle })

describe('fabio route', () => {
  it('parses list and project routes', () => {
    expect(parseFabioRoute('#fabio')).toEqual({ kind: 'list' })
    expect(parseFabioRoute('#fabio/')).toEqual({ kind: 'list' })
    expect(parseFabioRoute('#fabio/abc-1')).toEqual({ kind: 'project', id: 'abc-1' })
    expect(parseFabioRoute(`#${projectHash('a b')}`)).toEqual({ kind: 'project', id: 'a b' })
    expect(parseFabioRoute('#fabio/%E0%A4%A')).toEqual({ kind: 'list' })
  })
})

describe('project time from Tito', () => {
  it('terms: folder name and host, local hosts keep the port', () => {
    expect(matchTerms({ folder: 'A:\\Documents\\My-Site\\', url: 'https://www.example.com/x' })).toEqual(['my-site', 'www.example.com'])
    expect(matchTerms({ folder: 'C:/dev/app', url: 'http://localhost:5173' })).toEqual(['app', 'localhost:5173'])
    expect(matchTerms({ folder: 'C:/x', url: 'not a url' })).toEqual([])
  })
  it('sums active samples whose title matches, never idle or excluded ones', () => {
    const t = '2026-11-26T10:00:00+01:00'
    const samples = [
      sample('index.ts - My-Site - Visual Studio Code', t, '2026-11-26T10:10:00+01:00'),
      sample('Other window', t, '2026-11-26T10:30:00+01:00'),
      sample('my-site docs', t, '2026-11-26T10:05:00+01:00', true),
      sample('excluded', t, '2026-11-26T11:00:00+01:00'),
      sample('www.example.com - Chrome', '2026-11-26T12:00:00+01:00', '2026-11-26T12:01:30+01:00'),
    ]
    expect(secondsFor(samples, ['my-site', 'www.example.com'])).toBe(690)
    expect(secondsFor(samples, [])).toBe(0)
  })
  it('the week runs Monday to today', () => {
    expect(weekSoFar('2026-11-26')).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'])
    expect(weekSoFar('2026-11-23')).toEqual(['2026-11-23'])
    expect(weekSoFar('2026-11-29')).toHaveLength(7)
  })
})

describe('wording', () => {
  it('durations', () => {
    expect(formatDuration(0)).toBe('0 min')
    expect(formatDuration(40 * 60)).toBe('40 min')
    expect(formatDuration(2 * 3600)).toBe('2 h')
    expect(formatDuration(2 * 3600 + 15 * 60)).toBe('2 h 15 min')
  })
  it('last touched', () => {
    const now = Date.parse('2026-11-26T12:00:00Z')
    expect(touchedText(null, now)).toBe('No files yet')
    expect(touchedText(now - 3600_000, now)).toBe('Today')
    expect(touchedText(now - 36 * 3600_000, now)).toBe('Yesterday')
    expect(touchedText(now - 4 * 86_400_000, now)).toBe('4 days ago')
    expect(touchedText(Date.parse('2026-01-05T12:00:00Z'), now)).toMatch(/Jan 2026/)
  })
  it('running state as text', () => {
    const project = { id: '1', name: 'p', folder: 'C:/p', url: 'http://localhost:3000' }
    expect(runningText({ status: 'up', project })).toBe('Running')
    expect(runningText({ status: 'down', project })).toBe('Stopped')
    expect(runningText({ status: 'down', project: { ...project, url: undefined } })).toBe('No address')
  })
  it('open to-dos', () => {
    expect(openTodoCount({ statusFile: null })).toBeNull()
    expect(openTodoCount({ statusFile: { goal: '', todos: [{ text: 'a', done: false }, { text: 'b', done: true }], open: [], progress: [] } })).toBe(1)
    expect(todoCountText(null)).toBe('No STATUS.md yet')
    expect(todoCountText(1)).toBe('1 open to-do')
    expect(todoCountText(0)).toBe('0 open to-dos')
  })
})
