/** Moodle's website (not the web-service API): a browser-style login and the gradebook page, read as HTML. */
import type { GradeComponent, GradeSetup } from '../../shared/umberto'
import { MoodleAuthError, MoodleError, type FetchLike } from './client'

export const MOODLE_SESSION_SECRET = 'moodle.session'

const stripSlash = (url: string): string => url.replace(/\/+$/, '')

export function cookieJar() {
  const jar = new Map<string, string>()
  return {
    take(res: Response): void {
      for (const line of res.headers.getSetCookie()) {
        const pair = line.split(';')[0] ?? ''
        const i = pair.indexOf('=')
        if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
      }
    },
    header: (): string => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
  }
}

const redirectsToLogin = (res: Response): boolean => res.status >= 300 && res.status < 400 && /\/login\//.test(res.headers.get('location') ?? '')

/** Signs in like a browser. Only the session cookie is returned; the password is not kept. */
export async function webLogin(baseUrl: string, username: string, password: string, doFetch: FetchLike = fetch): Promise<string> {
  const base = stripSlash(baseUrl)
  const jar = cookieJar()
  const page = await doFetch(`${base}/login/index.php`, { redirect: 'manual' })
  jar.take(page)
  const input = /<input[^>]*name="logintoken"[^>]*>/i.exec(await page.text())?.[0]
  const logintoken = input ? (/value="([^"]*)"/i.exec(input)?.[1] ?? '') : ''
  const post = await doFetch(`${base}/login/index.php`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
    body: new URLSearchParams({ username, password, logintoken, anchor: '' }).toString(),
  })
  jar.take(post)
  const check = await doFetch(`${base}/my/`, { redirect: 'manual', headers: { Cookie: jar.header() } })
  jar.take(check)
  if (post.status === 200 || redirectsToLogin(check) || !check.ok) throw new MoodleAuthError('invalidlogin', 'Moodle website sign-in failed')
  return jar.header()
}

/** One page of the Moodle site as HTML. An expired session (redirect to the login page) asks for a new sign-in. */
export async function fetchWebPage(baseUrl: string, cookie: string, path: string, doFetch: FetchLike = fetch): Promise<string> {
  const res = await doFetch(`${stripSlash(baseUrl)}${path}`, { redirect: 'manual', headers: { Cookie: cookie } })
  if (redirectsToLogin(res)) throw new MoodleAuthError('websession', 'Moodle website session expired: sign in again')
  if (!res.ok) throw new MoodleError('http', `Moodle page failed (HTTP ${res.status})`)
  return res.text()
}

export interface GradebookPart {
  name: string
  /** Percent of the course grade; null when the teacher shows no weights. */
  weight: number | null
  /** Result in percent; null while ungraded. */
  percent: number | null
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#39|\w+);/g, (m, e: string) => ENTITIES[e] ?? m)
    .replace(/\s+/g, ' ')
    .trim()
const numbers = (s: string): number[] => [...s.replace(/\s/g, '').matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(',', '.')))
const clamp = (n: number): number => Math.min(100, Math.max(0, Math.round(n * 100) / 100))

/**
 * Reads the user grade report (`grade/report/user`): the top-level rows only (course categories and loose items),
 * not the single quizzes inside them. Cells are found by the `column-*` classes, the row depth by `levelN`.
 * Without a weight column, a part's maximum points stand in for its weight when the maxima add up to 100.
 */
export function parseGradebook(html: string): GradebookPart[] {
  const rows: (GradebookPart & { max: number | undefined })[] = []
  for (const row of html.split(/<tr[\s>]/i).slice(1)) {
    const cells = new Map<string, string>()
    let level = 2
    let course = false
    for (const m of row.matchAll(/<(t[hd])\b[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const cls = m[2] ?? ''
      const col = /column-([a-z]+)/.exec(cls)?.[1]
      if (!col || cells.has(col)) continue
      const inner = m[3] ?? ''
      if (col === 'itemname') {
        level = Number(/\blevel(\d)\b/.exec(cls)?.[1] ?? 2)
        course = /courseitem/.test(inner)
        cells.set(col, text(/<div class="rowtitle">([\s\S]*?)<\/div>/i.exec(inner)?.[1] ?? inner))
      } else cells.set(col, text(inner))
    }
    const title = cells.get('itemname') ?? ''
    if (!title || course || level > 2 || /^(course total|kursgesamtsumme|gesamt)\b/i.test(title)) continue
    const name = title.replace(/\s+(total|gesamt)$/i, '')
    const weight = numbers(cells.get('weight') ?? '')[0]
    const max = numbers(cells.get('range') ?? '').at(-1)
    if (weight === undefined && max === undefined) continue
    const gradeText = cells.get('grade') ?? ''
    const grade = numbers(gradeText)[0]
    const shown = numbers(cells.get('percentage') ?? '')[0]
    const percent = shown ?? (grade === undefined ? undefined : gradeText.includes('%') ? grade : max ? (grade / max) * 100 : undefined)
    rows.push({ name: name.slice(0, 80), weight: weight === undefined ? null : clamp(weight), percent: percent === undefined ? null : clamp(percent), max })
  }
  const total = rows.reduce((sum, r) => sum + (r.max ?? 0), 0)
  const byPoints = rows.every((r) => r.weight === null && (r.max ?? 0) > 0) && Math.abs(total - 100) <= 0.5
  return rows.map(({ max, ...part }) => (byPoints ? { ...part, weight: clamp(max ?? 0) } : part))
}

const key = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Moodle's weights and grades laid over the saved parts (matched by name). Grades become Known; nothing is saved here. */
export function mergeGradebook(setup: GradeSetup, parts: GradebookPart[]): GradeSetup {
  const components: GradeComponent[] = setup.components.map((c) => ({ ...c }))
  for (const p of parts) {
    const found = components.find((c) => key(c.name) === key(p.name))
    if (found) {
      if (p.weight !== null) found.weight = p.weight
      if (p.percent !== null) {
        delete found.final
        found.result = { percent: p.percent, status: 'known' }
      }
    } else if (components.length < 10 && (p.weight !== null || p.percent !== null)) {
      const part: GradeComponent = { id: `moodle-${key(p.name).slice(0, 30) || components.length}`, name: p.name, weight: p.weight ?? 0 }
      if (p.percent === null) part.final = true
      else part.result = { percent: p.percent, status: 'known' }
      components.push(part)
    }
  }
  return { ...setup, components }
}
