import { describe, expect, it } from 'vitest'
import { CisError, cisLogin, parseEcts, parseIds, parseInfo, parseMoodleId, parseQuotas, parseSessions, readCisStudy } from '../../../src/main/cis/cis'
import type { FetchLike } from '../../../src/main/moodle/client'

const BASE = 'https://cis.example.test'

const PROFILE = { data: { retval: [{ student_uid: 'x1', person_id: 7, vorname: 'A' }] }, meta: { status: 'success' } }
const QUOTAS = {
  meta: { $aktuellesSem: { studiensemester_kurzbz: 'WS2099' }, status: 'success' },
  data: [
    { bezeichnung: 'Course A', lehrveranstaltung_id: 11, prestudent_id: 1, anwesenheit: 92.857 },
    { bezeichnung: 'Course B', lehrveranstaltung_id: 12, prestudent_id: 1, anwesenheit: 100 },
    { bezeichnung: 'broken', lehrveranstaltung_id: 'x', anwesenheit: 5 },
  ],
}

const ENTRIES = {
  data: [
    {
      retval: [
        { lehrveranstaltung_id: 11, student_status: 'anwesend' },
        { lehrveranstaltung_id: 11, student_status: 'anwesend' },
        { lehrveranstaltung_id: 11, student_status: 'abwesend' },
        { lehrveranstaltung_id: 11, student_status: 'entschuldigt' },
        { lehrveranstaltung_id: 12, student_status: 'anwesend' },
        { lehrveranstaltung_id: 12, student_status: 'other' },
      ],
    },
  ],
}
const MENU = { data: [{ name: 'Mail', link: '' }, { name: 'Moodle', link: 'https://moodle.example.test/course/view.php?id=777' }] }
const INFO = {
  retval: {
    lvinfo: {
      English: [
        { header: 'Assessment Methods', body: ['Quizzes', 'Final exam'] },
        { header: 'Attendance', body: 'At least 75 % attendance is mandatory.' },
      ],
      German: [{ header: 'Leistungsbeurteilung', body: ['Tests'] }],
    },
  },
}

function res(status: number, body: unknown, headers: [string, string][] = []): Response {
  const h = new Headers()
  for (const [k, v] of headers) h.append(k, v)
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: h })
}

describe('parsers', () => {
  it('reads the ids, attendance rows and ECTS, ignoring broken rows', () => {
    expect(parseIds(PROFILE)).toEqual({ uid: 'x1', personId: 7 })
    expect(parseIds({})).toBeNull()
    expect(parseQuotas(QUOTAS)).toEqual({
      semester: 'WS2099',
      courses: [
        { name: 'Course A', lvId: 11, attendance: 92.86 },
        { name: 'Course B', lvId: 12, attendance: 100 },
      ],
    })
    expect(parseEcts({ data: { ects: '2.00' } })).toBe(2)
    expect(parseEcts({ data: { ects: null } })).toBeNull()
    expect(parseEcts('nonsense')).toBeNull()
  })
})

describe('parseSessions and parseInfo', () => {
  it('counts sessions per course and ignores unknown statuses', () => {
    expect(parseSessions(ENTRIES).get(11)).toEqual({ present: 2, excused: 1, absent: 1 })
    expect(parseSessions(ENTRIES).get(12)).toEqual({ present: 1, excused: 0, absent: 0 })
    expect(parseSessions(null).size).toBe(0)
  })
  it('reads the criteria, preferring English, and the minimum attendance', () => {
    expect(parseInfo(INFO)).toEqual({ assessment: ['Quizzes', 'Final exam'], attendanceRule: 'At least 75 % attendance is mandatory.', minAttendance: 75 })
    const german = { retval: { lvinfo: { German: [{ header: 'Leistungsbeurteilung', body: 'Klausur' }, { header: 'Anwesenheit', body: 'Mindestens 80,5 % Anwesenheit.' }] } } }
    expect(parseInfo(german)).toEqual({ assessment: ['Klausur'], attendanceRule: 'Mindestens 80,5 % Anwesenheit.', minAttendance: 80.5 })
    expect(parseInfo(null)).toEqual({ assessment: [], attendanceRule: null, minAttendance: null })
  })
})

describe('parseMoodleId', () => {
  it('finds the Moodle course id in the course menu', () => {
    expect(parseMoodleId(MENU)).toBe(777)
    expect(parseMoodleId({ data: [{ link: '#' }] })).toBeNull()
    expect(parseMoodleId(null)).toBeNull()
  })
})

describe('cisLogin', () => {
  it('sends Basic auth once and keeps only the cookie', async () => {
    let auth = ''
    const f: FetchLike = (_url, init) => {
      auth = (init?.headers as Record<string, string>)['Authorization'] ?? ''
      return Promise.resolve(res(302, '', [['set-cookie', 'PHPSESSID=abc; path=/']]))
    }
    expect(await cisLogin(BASE, 'alice', 'pw', f)).toBe('PHPSESSID=abc')
    expect(auth).toBe(`Basic ${Buffer.from('alice:pw').toString('base64')}`)
  })
  it('fails on 401 and when no session starts', async () => {
    await expect(cisLogin(BASE, 'a', 'bad', () => Promise.resolve(res(401, '')))).rejects.toBeInstanceOf(CisError)
    await expect(cisLogin(BASE, 'a', 'pw', () => Promise.resolve(res(200, '')))).rejects.toThrow('did not start a session')
  })
})

describe('readCisStudy', () => {
  const fake: FetchLike = (url, init) => {
    expect((init?.headers as Record<string, string>)['Cookie']).toBe('S=1')
    if (url.endsWith('/getProfileViewData')) return Promise.resolve(res(200, PROFILE))
    if (url.includes('/getAllAnwQuotasForLvaByUID?')) {
      expect(new URL(url).searchParams.get('uid')).toBe('x1')
      return Promise.resolve(res(200, QUOTAS))
    }
    if (url.endsWith('/getLvMenu/11/WS2099')) return Promise.resolve(res(200, MENU))
    if (url.includes('/getAllAnwByUID?')) return Promise.resolve(res(200, ENTRIES))
    if (url.endsWith('/Mylv/Info/WS2099/11')) return Promise.resolve(res(200, INFO))
    if (url.endsWith('/Lehre/LV/WS2099/11')) return Promise.resolve(res(200, { data: { ects: '5.00' } }))
    return Promise.resolve(res(500, ''))
  }
  it('joins attendance, sessions, ECTS and criteria; a failed per-course call leaves that part empty', async () => {
    expect(await readCisStudy(BASE, 'S=1', fake)).toEqual({
      semester: 'WS2099',
      courses: [
        { name: 'Course A', lvId: 11, moodleId: 777, attendance: 92.86, ects: 5, sessions: { present: 2, excused: 1, absent: 1 }, assessment: ['Quizzes', 'Final exam'], attendanceRule: 'At least 75 % attendance is mandatory.', minAttendance: 75 },
        { name: 'Course B', lvId: 12, moodleId: null, attendance: 100, ects: null, sessions: { present: 1, excused: 0, absent: 0 }, assessment: [], attendanceRule: null, minAttendance: null },
      ],
    })
  })
  it('asks for a new sign-in when the session expired', async () => {
    await expect(readCisStudy(BASE, 'S=1', () => Promise.resolve(res(302, '', [['location', '/login']])))).rejects.toThrow('sign in again')
  })
})
