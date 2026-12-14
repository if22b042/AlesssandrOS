/** CIS (FH Technikum Wien, CIS4): ECTS and attendance from its JSON API. How it was found and where: docs/cis-scrape.md. */
import type { FetchLike } from '../moodle/client'
import { cookieJar } from '../moodle/web'
import type { CisCourse, CisSessions, CisStudy } from './types'

export const CIS_BASE_URL = 'https://cis.technikum-wien.at'
export const CIS_SESSION_SECRET = 'cis.session'

export class CisError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CisError'
  }
}

export type { CisCourse, CisStudy } from './types'

const ANW = '/cis.php/extensions/FHC-Core-Anwesenheiten/api/ProfilApi'

/** Signs in with HTTP Basic auth once; only the session cookie is returned, the password is not kept. */
export async function cisLogin(baseUrl: string, user: string, password: string, doFetch: FetchLike = fetch): Promise<string> {
  const jar = cookieJar()
  const res = await doFetch(`${baseUrl.replace(/\/+$/, '')}/cis/index_login.php?login=1`, {
    redirect: 'manual',
    headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` },
  })
  if (res.status === 401 || res.status === 403) throw new CisError('CIS sign-in failed: check username and password')
  jar.take(res)
  const cookie = jar.header()
  if (cookie === '') throw new CisError('CIS did not start a session')
  return cookie
}

async function getJson(baseUrl: string, cookie: string, path: string, post = false, doFetch: FetchLike = fetch): Promise<unknown> {
  const res = await doFetch(`${baseUrl.replace(/\/+$/, '')}${path}`, { method: post ? 'POST' : 'GET', redirect: 'manual', headers: { Cookie: cookie } })
  if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403) throw new CisError('CIS session expired: sign in again')
  if (!res.ok) throw new CisError(`CIS request failed (HTTP ${res.status})`)
  try {
    return await res.json()
  } catch {
    throw new CisError('CIS returned an unreadable response')
  }
}

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** `getProfileViewData`: the ids the attendance calls need. */
export function parseIds(json: unknown): { uid: string; personId: number } | null {
  const first = rec(Array.isArray(rec(rec(json)['data'])['retval']) ? (rec(rec(json)['data'])['retval'] as unknown[])[0] : null)
  const uid = first['student_uid']
  const personId = first['person_id']
  return typeof uid === 'string' && uid !== '' && typeof personId === 'number' ? { uid, personId } : null
}

/** `getAllAnwQuotasForLvaByUID`: attendance per course of the current semester. */
export function parseQuotas(json: unknown): { semester: string; courses: { name: string; lvId: number; attendance: number }[] } {
  const j = rec(json)
  const semester = rec(rec(j['meta'])['$aktuellesSem'])['studiensemester_kurzbz']
  const courses: { name: string; lvId: number; attendance: number }[] = []
  for (const row of Array.isArray(j['data']) ? j['data'] : []) {
    const r = rec(row)
    if (typeof r['bezeichnung'] === 'string' && typeof r['lehrveranstaltung_id'] === 'number' && typeof r['anwesenheit'] === 'number') {
      courses.push({ name: r['bezeichnung'], lvId: r['lehrveranstaltung_id'], attendance: Math.round(r['anwesenheit'] * 100) / 100 })
    }
  }
  return { semester: typeof semester === 'string' ? semester : '', courses }
}

/** `Lehre/LV/<semester>/<lvId>`: ECTS is a string like "2.00". */
export function parseEcts(json: unknown): number | null {
  const ects = Number(rec(rec(json)['data'])['ects'])
  return Number.isFinite(ects) && ects > 0 ? ects : null
}

/** `getAllAnwByUID`: every class session with its status, counted per course. */
export function parseSessions(json: unknown): Map<number, CisSessions> {
  const rows = rec((Array.isArray(rec(json)['data']) ? (rec(json)['data'] as unknown[]) : [])[0])['retval']
  const out = new Map<number, CisSessions>()
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = rec(row)
    const id = r['lehrveranstaltung_id']
    const key = ({ anwesend: 'present', entschuldigt: 'excused', abwesend: 'absent' } as const)[String(r['student_status']) as 'anwesend']
    if (typeof id !== 'number' || key === undefined) continue
    const sessions = out.get(id) ?? { present: 0, excused: 0, absent: 0 }
    sessions[key]++
    out.set(id, sessions)
  }
  return out
}

/** `LvMenu/getLvMenu/<lvId>/<semester>`: the course menu has a Moodle entry linking to `course/view.php?id=<moodleId>`. */
export function parseMoodleId(json: unknown): number | null {
  const items = rec(json)['data']
  for (const item of Array.isArray(items) ? items : []) {
    const id = /moodle[^/]*\/course\/view\.php\?id=(\d+)/i.exec(String(rec(item)['link'] ?? ''))?.[1]
    if (id !== undefined) return Number(id)
  }
  return null
}

type Info = Pick<CisCourse, 'assessment' | 'attendanceRule' | 'minAttendance'>
const text = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim())

/** `components/Cis/Mylv/Info/<semester>/<lvId>`: JSON with the course info per language; English is preferred. */
export function parseInfo(json: unknown): Info {
  const lvinfo = rec(rec(rec(json)['retval'])['lvinfo'])
  const sections = [lvinfo['English'], lvinfo['German']].find((l) => Array.isArray(l)) as unknown[] | undefined
  const body = (re: RegExp): string[] => text(rec((sections ?? []).find((s) => re.test(String(rec(s)['header'] ?? ''))))['body'])
  const rule = body(/attendance|anwesenheit/i).join(' ')
  const min = /(\d{1,3}(?:[.,]\d+)?)\s*%/.exec(rule)?.[1]
  return { assessment: body(/assessment|leistungsbeurteilung/i), attendanceRule: rule === '' ? null : rule, minAttendance: min === undefined ? null : Number(min.replace(',', '.')) }
}

/** The current semester's courses: attendance and session counts, ECTS and grading criteria. A failing per-course call leaves that part empty. */
export async function readCisStudy(baseUrl: string, cookie: string, doFetch: FetchLike = fetch): Promise<CisStudy> {
  const ids = parseIds(await getJson(baseUrl, cookie, `${ANW}/getProfileViewData`, true, doFetch))
  if (!ids) throw new CisError('CIS did not return your student ids')
  const query = new URLSearchParams({ uid: ids.uid, person_id: String(ids.personId) })
  const { semester, courses } = parseQuotas(await getJson(baseUrl, cookie, `${ANW}/getAllAnwQuotasForLvaByUID?${query}`, false, doFetch))
  const sessions = parseSessions(await getJson(baseUrl, cookie, `${ANW}/getAllAnwByUID?${query}`, false, doFetch).catch(() => null))
  const out: CisCourse[] = []
  for (const c of courses) {
    const get = (path: string): Promise<unknown> => getJson(baseUrl, cookie, path, false, doFetch).catch(() => null)
    const ects = semester === '' ? null : parseEcts(await get(`/cis.php/api/frontend/v1/Lehre/LV/${semester}/${c.lvId}`))
    const info = semester === '' ? parseInfo(null) : parseInfo(await get(`/cis.php/components/Cis/Mylv/Info/${semester}/${c.lvId}`))
    const moodleId = semester === '' ? null : parseMoodleId(await get(`/cis.php/api/frontend/v1/LvMenu/getLvMenu/${c.lvId}/${semester}`))
    out.push({ ...c, moodleId, ects, sessions: sessions.get(c.lvId) ?? null, ...info })
  }
  return { semester, courses: out }
}
