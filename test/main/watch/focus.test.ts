import { describe, expect, it } from 'vitest'
import { duePushes, ntfyTarget, sendPush } from '../../../src/main/watch/focus'
import { block } from './fixtures'

const ms = (iso: string): number => Date.parse(iso)
const study = block(1, 'Study Algo', '2026-12-03T14:00+01:00', '2026-12-03T15:30+01:00', { kind: 'study' })
const lecture = block(2, 'Math', '2026-12-03T14:00+01:00', '2026-12-03T15:30+01:00')

describe('duePushes', () => {
  it('pushes at the start and end of study blocks only, with the exact bodies', () => {
    expect(duePushes([study, lecture], ms('2026-12-03T13:59:30+01:00'), ms('2026-12-03T14:00:10+01:00'))).toEqual([
      { key: `${study.id}|start`, title: 'Focus', body: 'Study Algo starts · until 15:30' },
    ])
    expect(duePushes([study, lecture], ms('2026-12-03T15:29:50+01:00'), ms('2026-12-03T15:30:00+01:00'))).toEqual([
      { key: `${study.id}|end`, title: 'Focus', body: 'Study Algo done' },
    ])
  })

  it('only fires for times in (since, now], never for stale ones after a sleep, never for cancelled blocks', () => {
    expect(duePushes([study], ms('2026-12-03T14:00:00+01:00'), ms('2026-12-03T14:00:30+01:00'))).toEqual([])
    expect(duePushes([study], ms('2026-12-03T13:00:00+01:00'), ms('2026-12-03T14:06:00+01:00'))).toEqual([])
    expect(duePushes([{ ...study, status: 'cancelled' }], ms('2026-12-03T13:59:30+01:00'), ms('2026-12-03T14:00:10+01:00'))).toEqual([])
  })

  it('expands recurring study series', () => {
    const series = block(3, 'Study Physics', '2026-11-26T14:00+01:00', '2026-11-26T15:00+01:00', {
      kind: 'study',
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [4], exceptions: [] },
    })
    const due = duePushes([series], ms('2026-12-03T13:59:30+01:00'), ms('2026-12-03T14:00:10+01:00'))
    expect(due.map((d) => d.body)).toEqual(['Study Physics starts · until 15:00'])
  })
})

describe('sendPush', () => {
  it('joins URL and topic', () => {
    expect(ntfyTarget('http://127.0.0.1:8090', 'focus')).toBe('http://127.0.0.1:8090/focus')
    expect(ntfyTarget('http://127.0.0.1:8090/', '/focus')).toBe('http://127.0.0.1:8090/focus')
    expect(ntfyTarget('', 'focus')).toBeNull()
    expect(ntfyTarget('http://127.0.0.1:8090', '')).toBeNull()
    expect(ntfyTarget('not a url', 'focus')).toBeNull()
  })

  it('posts the body with a Title header', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const ok = await sendPush(async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} })
      return new Response('{}', { status: 200 })
    }, 'http://127.0.0.1:8090/focus', { key: 'k', title: 'Focus', body: 'Study Algo done' })
    expect(ok).toBe(true)
    expect(calls).toEqual([{ url: 'http://127.0.0.1:8090/focus', init: expect.objectContaining({ method: 'POST', body: 'Study Algo done', headers: { Title: 'Focus' } }) }])
  })

  it('never throws when ntfy is down', async () => {
    expect(await sendPush(async () => Promise.reject(new Error('ECONNREFUSED')), 'http://127.0.0.1:1/x', { key: 'k', title: 'Focus', body: 'b' })).toBe(false)
  })
})
