import { describe, expect, it } from 'vitest'
import { fetchCalendar, parseCalendarCollections } from '../../../src/main/caldav/caldav'
import { planSogoImport, type SogoBlock } from '../../../src/main/caldav/plan'
import { syncSogoCalendar } from '../../../src/main/caldav/sync'
import type { IcsEvent } from '../../../src/main/calendar/ics'

const BASE = 'https://sogo.test/SOGo/dav/'
const NOW = '2026-11-26T10:00:00+01:00'

const multistatusCalendars = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:response><D:href>/SOGo/dav/ic25b001/Calendar/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><D:displayname>Calendar</D:displayname></D:prop></D:propstat></D:response>
<D:response><D:href>/SOGo/dav/ic25b001/Calendar/personal/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Personal</D:displayname></D:prop></D:propstat></D:response>
<D:response><D:href>/SOGo/dav/ic25b001/Calendar/course/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/><C:calendar/></D:resourcetype><D:displayname>Course &amp; Labs</D:displayname></D:prop></D:propstat></D:response>
</D:multistatus>`

const ics = (uid: string, summary: string, start = '20261201T090000Z', end = '20261201T100000Z'): string =>
  `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//t//EN\nBEGIN:VEVENT\nUID:${uid}\nDTSTAMP:20261101T000000Z\nDTSTART:${start}\nDTEND:${end}\nSUMMARY:${summary}\nEND:VEVENT\nEND:VCALENDAR`

const report = (...items: string[]): string =>
  `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${items
    .map((i) => `<D:response><D:href>/x.ics</D:href><D:propstat><D:prop><C:calendar-data>${i.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</C:calendar-data></D:prop></D:propstat></D:response>`)
    .join('')}</D:multistatus>`

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

function fakeFetch(handlers: { propfind?: string; reports?: Record<string, string>; status?: number }): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const f = (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = String(url)
    calls.push({ url: u, method: init?.method ?? 'GET', headers: init?.headers as Record<string, string>, body: String(init?.body ?? '') })
    const status = handlers.status ?? 207
    const body = init?.method === 'PROPFIND' ? (handlers.propfind ?? '') : (handlers.reports?.[u] ?? report())
    return Promise.resolve(new Response(body, { status }))
  }
  return { fetch: f as typeof fetch, calls }
}

const range = { from: new Date('2026-11-19T10:00:00Z'), to: new Date('2027-03-26T10:00:00Z') }

describe('fetchCalendar', () => {
  it('discovers two calendars, sends the right PROPFIND/REPORT bodies and parses both', async () => {
    const { fetch, calls } = fakeFetch({
      propfind: multistatusCalendars,
      reports: {
        'https://sogo.test/SOGo/dav/ic25b001/Calendar/personal/': report(ics('a', 'Dentist')),
        'https://sogo.test/SOGo/dav/ic25b001/Calendar/course/': report(ics('b', 'Lab'), ics('a', 'Dentist duplicate')),
      },
    })
    const res = await fetchCalendar({ baseUrl: BASE, user: 'ic25b001', password: 'pw', ...range, fetch })
    expect(res.calendars.map((c) => c.name)).toEqual(['Personal', 'Course & Labs'])
    expect(res.events.map((e) => e.summary).sort()).toEqual(['Dentist', 'Lab'])

    expect(calls[0]).toMatchObject({ method: 'PROPFIND', url: 'https://sogo.test/SOGo/dav/ic25b001/Calendar/' })
    expect(calls[0]?.body).toContain('<d:propfind')
    expect(calls[0]?.headers.Depth).toBe('1')
    expect(calls.slice(1).map((c) => c.method)).toEqual(['REPORT', 'REPORT'])
    expect(calls[1]?.body).toContain('<c:calendar-query')
    expect(calls[1]?.body).toContain('name="VEVENT"')
    expect(calls[1]?.body).toContain('start="20261119T100000Z" end="20270326T100000Z"')
    expect(calls[1]?.headers.Authorization).toBe(`Basic ${Buffer.from('ic25b001:pw').toString('base64')}`)
  })

  it('refuses http and never sends credentials', async () => {
    const { fetch, calls } = fakeFetch({ propfind: multistatusCalendars })
    await expect(fetchCalendar({ baseUrl: 'http://sogo.test/SOGo/dav/', user: 'u', password: 'pw', ...range, fetch })).rejects.toThrow(/https/)
    expect(calls).toHaveLength(0)
  })

  it('does not follow calendar links to another host', async () => {
    const xml = multistatusCalendars.replace('/SOGo/dav/ic25b001/Calendar/personal/', 'https://evil.test/steal/')
    const { fetch, calls } = fakeFetch({ propfind: xml })
    const res = await fetchCalendar({ baseUrl: BASE, user: 'u', password: 'pw', ...range, fetch })
    expect(res.calendars).toHaveLength(1)
    expect(calls.some((c) => c.url.includes('evil.test'))).toBe(false)
  })

  it('reports auth and server failures without the password', async () => {
    const bad = fakeFetch({ status: 401 })
    await expect(fetchCalendar({ baseUrl: BASE, user: 'u', password: 'secret-pw', ...range, fetch: bad.fetch })).rejects.toThrow(/credentials/)
    const boom = fakeFetch({ status: 500 })
    await expect(fetchCalendar({ baseUrl: BASE, user: 'u', password: 'secret-pw', ...range, fetch: boom.fetch })).rejects.toThrow(/HTTP 500/)
  })

  it('parses a multistatus without namespace prefix', () => {
    const xml = '<multistatus xmlns="DAV:"><response><href>/c/</href><propstat><prop><resourcetype><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype></prop></propstat></response></multistatus>'
    expect(parseCalendarCollections(xml, BASE)).toEqual([{ href: 'https://sogo.test/c/', name: '/c/' }])
  })
})

describe('planSogoImport', () => {
  const ev = (uid: string, start: string, over: Partial<IcsEvent> = {}): IcsEvent => ({
    uid,
    summary: 'Meeting',
    start,
    end: start.replace('10:00', '11:00'),
    categories: [],
    ...over,
  })
  const block = (over: Partial<SogoBlock> = {}): SogoBlock => ({
    id: '01JDXK2V8M3QZ7R5T9WBN4C001',
    created: NOW,
    updated: NOW,
    device: 'pc',
    type: 'block',
    title: 'Meeting',
    start: '2026-12-01T10:00:00+01:00',
    end: '2026-12-01T11:00:00+01:00',
    kind: 'appointment',
    outdoor: false,
    source: 'sogo',
    status: 'planned',
    sogoUid: 'u1',
    sogoTitle: 'Meeting',
    sogoLocation: '',
    sogoStart: '2026-12-01T10:00:00+01:00',
    sogoEnd: '2026-12-01T11:00:00+01:00',
    ...over,
  })

  it('creates blocks with source sogo and sogoUid baseline', () => {
    const plan = planSogoImport([ev('u1', '2026-12-01T10:00:00+01:00', { location: 'Room 1' })], [], NOW)
    expect(plan.create).toHaveLength(1)
    expect(plan.create[0]).toMatchObject({ source: 'sogo', sogoUid: 'u1', sogoTitle: 'Meeting', sogoLocation: 'Room 1', kind: 'appointment', status: 'planned' })
    expect(plan.create[0]).not.toHaveProperty('cisUid')
  })

  it('updates changed events with sogo* patches and leaves unchanged ones alone', () => {
    const same = planSogoImport([ev('u1', '2026-12-01T10:00:00+01:00')], [block()], NOW)
    expect(same.update).toEqual([])
    const moved = planSogoImport([ev('u1', '2026-12-02T10:00:00+01:00')], [block()], NOW)
    expect(moved.update[0]?.patch).toMatchObject({ start: '2026-12-02T10:00:00+01:00', sogoStart: '2026-12-02T10:00:00+01:00' })
    expect(moved.update[0]?.patch).not.toHaveProperty('cisStart')
  })

  it('keeps manual edits and reports a conflict', () => {
    const edited = block({ sogoEdited: true, start: '2026-12-01T12:00:00+01:00', end: '2026-12-01T13:00:00+01:00' })
    const plan = planSogoImport([ev('u1', '2026-12-02T10:00:00+01:00')], [edited], NOW)
    expect(plan.conflicts[0]).toContain('SOGo times changed')
    expect(plan.update[0]?.patch).not.toHaveProperty('start')
  })

  it('cancels only future missing events, never deletes, ignores non-sogo blocks', () => {
    const future = block()
    const past = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C002', sogoUid: 'u2', start: '2026-11-01T10:00:00+01:00', end: '2026-11-01T11:00:00+01:00' })
    const cis = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C003', sogoUid: 'u3', source: 'cis' })
    const plan = planSogoImport([], [future, past, cis], NOW)
    expect(plan.cancel).toEqual([future.id])
  })

  it('does not cancel blocks outside the fetched window, and cancels on STATUS:CANCELLED', () => {
    const far = block({ start: '2027-06-01T10:00:00+02:00', end: '2027-06-01T11:00:00+02:00' })
    const win = { from: new Date('2026-11-19T00:00:00Z'), to: new Date('2027-03-26T00:00:00Z') }
    expect(planSogoImport([], [far], NOW, win).cancel).toEqual([])
    expect(planSogoImport([ev('u1', '2026-12-01T10:00:00+01:00', { status: 'CANCELLED' })], [block()], NOW).cancel).toEqual(['01JDXK2V8M3QZ7R5T9WBN4C001'])
  })
})

describe('syncSogoCalendar', () => {
  it('reports a calm error when no password is stored and never calls fetch', async () => {
    const { fetch, calls } = fakeFetch({})
    const res = await syncSogoCalendar({ user: 'u', secrets: { get: () => null }, store: {} as never, fetch, now: () => new Date(NOW) })
    expect(res.error).toContain('no password')
    expect(calls).toHaveLength(0)
  })

  it('uses sogo.password, falling back to the mail password, and hides it in errors', async () => {
    const seen: string[] = []
    const store = { list: () => Promise.resolve([]), write: () => Promise.resolve({}) } as never
    const throwing = ((_: unknown, init?: RequestInit) => {
      seen.push(String((init?.headers as Record<string, string>).Authorization))
      return Promise.reject(new Error('connect failed pw-from-mail'))
    }) as unknown as typeof fetch
    const res = await syncSogoCalendar({
      user: 'u',
      secrets: { get: (n) => (n === 'mail.sogo.password' ? 'pw-from-mail' : null) },
      store,
      fetch: throwing,
      now: () => new Date(NOW),
    })
    expect(seen[0]).toBe(`Basic ${Buffer.from('u:pw-from-mail').toString('base64')}`)
    expect(res.error).toBeDefined()
    expect(res.error).not.toContain('pw-from-mail')
  })
})
