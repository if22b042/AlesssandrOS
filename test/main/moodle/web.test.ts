import { describe, expect, it } from 'vitest'
import { MoodleAuthError, type FetchLike } from '../../../src/main/moodle/client'
import { extractCriteria, pageText } from '../../../src/main/moodle/criteria'
import { fetchWebPage, mergeGradebook, parseGradebook, webLogin } from '../../../src/main/moodle/web'
import { defaultGradeSetup } from '../../../src/shared/umberto'

const BASE = 'https://moodle.example.test'

const row = (name: string, weight: string, grade: string, range: string, pct: string): string =>
  `<tr class="r0"><th class="level2 item column-itemname"><a href="#">${name}</a></th>` +
  `<td class="column-weight">${weight}</td><td class="column-grade">${grade}</td>` +
  `<td class="column-range">${range}</td><td class="column-percentage">${pct}</td></tr>`
const TABLE = `<table class="user-grade">${row('Midterm &amp; Quiz', '40,00&nbsp;%', '34,00', '0–50', '68,00 %')}${row('Final exam', '60,00 %', '-', '0–100', '-')}${row('Course total', '-', '34', '0–100', '-')}</table>`

describe('parseGradebook', () => {
  it('reads weights and results, skips the course total', () => {
    expect(parseGradebook(TABLE)).toEqual([
      { name: 'Midterm & Quiz', weight: 40, percent: 68 },
      { name: 'Final exam', weight: 60, percent: null },
    ])
  })
  it('works out the percent from grade and range when the column is missing', () => {
    const html = '<tr><th class="column-itemname">HW</th><td class="column-grade">8</td><td class="column-range">0–10</td></tr>'
    expect(parseGradebook(html)).toEqual([{ name: 'HW', weight: null, percent: 80 }])
  })
  it('returns nothing for a page without a grade table', () => {
    expect(parseGradebook('<html><body>Login</body></html>')).toEqual([])
  })
})

describe('mergeGradebook', () => {
  it('updates matching parts as Known and adds new ones, leaving the rest alone', () => {
    const setup = { ...defaultGradeSetup(), components: [{ id: 'a', name: 'midterm quiz', weight: 30, result: { percent: 10, status: 'guess' as const } }] }
    const out = mergeGradebook(setup, parseGradebook(TABLE))
    expect(out.components[0]).toEqual({ id: 'a', name: 'midterm quiz', weight: 40, result: { percent: 68, status: 'known' } })
    expect(out.components[1]).toMatchObject({ name: 'Final exam', weight: 60, final: true })
    expect(out.thresholds).toEqual(setup.thresholds)
    expect(setup.components[0]?.weight).toBe(30)
  })
  it('never grows past ten parts', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, weight: 5, percent: 50 }))
    expect(mergeGradebook(defaultGradeSetup(), many).components).toHaveLength(10)
  })
})

function res(status: number, body: string, headers: [string, string][] = []): Response {
  const h = new Headers()
  for (const [k, v] of headers) h.append(k, v)
  return new Response(body, { status, headers: h })
}

describe('webLogin', () => {
  it('sends the login token and cookie, keeps only the session cookie', async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    const f: FetchLike = (url, init) => {
      seen.push({ url, init })
      if (url.endsWith('/login/index.php') && init?.method === 'POST') return Promise.resolve(res(303, '', [['set-cookie', 'MoodleSession=new; path=/; HttpOnly'], ['location', `${BASE}/login/index.php?testsession=1`]]))
      if (url.endsWith('/login/index.php')) return Promise.resolve(res(200, '<input type="hidden" name="logintoken" value="LT">', [['set-cookie', 'MoodleSession=old; path=/']]))
      return Promise.resolve(res(200, 'dashboard'))
    }
    expect(await webLogin(BASE + '/', 'alice', 'pw&1', f)).toBe('MoodleSession=new')
    const post = seen.find((c) => c.init?.method === 'POST')!
    expect(post.url).not.toContain('alice')
    const body = new URLSearchParams(String(post.init?.body))
    expect([body.get('logintoken'), body.get('password')]).toEqual(['LT', 'pw&1'])
    expect((post.init?.headers as Record<string, string>)['Cookie']).toBe('MoodleSession=old')
  })
  it('fails when the site sends the user back to the login page', async () => {
    const f: FetchLike = (url, init) =>
      Promise.resolve(init?.method === 'POST' || url.endsWith('/my/') ? res(303, '', [['location', `${BASE}/login/index.php`]]) : res(200, '<input name="logintoken" value="x">'))
    await expect(webLogin(BASE, 'alice', 'bad', f)).rejects.toBeInstanceOf(MoodleAuthError)
  })
})

describe('fetchWebPage', () => {
  it('asks for a new sign-in when the session expired', async () => {
    const f: FetchLike = () => Promise.resolve(res(303, '', [['location', `${BASE}/login/index.php`]]))
    await expect(fetchWebPage(BASE, 'MoodleSession=x', '/grade/report/user/index.php?id=7', f)).rejects.toBeInstanceOf(MoodleAuthError)
  })
  it('returns the page text', async () => {
    const f: FetchLike = (url, init) => {
      expect(url).toBe(`${BASE}/grade/report/user/index.php?id=7`)
      expect((init?.headers as Record<string, string>)['Cookie']).toBe('MoodleSession=x')
      return Promise.resolve(res(200, 'page'))
    }
    expect(await fetchWebPage(BASE, 'MoodleSession=x', '/grade/report/user/index.php?id=7', f)).toBe('page')
  })
})

describe('extractCriteria', () => {
  const ai = (output: string | undefined, ok = true) => ({ run: (r: unknown) => Promise.resolve({ ok, provider: 'claude' as const, output, durationMs: 1, _r: r }) })
  it('keeps valid weights, drops bad ones, sends no password-like data', async () => {
    const seen: unknown[] = []
    const layer = { run: (r: unknown) => (seen.push(r), Promise.resolve({ ok: true, provider: 'claude' as const, output: '```json\n{"parts":[{"name":"Midterm","weight":40},{"name":"Bad","weight":140}]}\n```', durationMs: 1 })) }
    expect(await extractCriteria(layer as never, 'Grading: midterm 40%')).toEqual([{ name: 'Midterm', weight: 40, percent: null }])
    expect(JSON.stringify(seen[0])).toContain('umberto-grade')
  })
  it('returns nothing for empty text or unusable output, and fails calmly when Claude is down', async () => {
    expect(await extractCriteria(ai('x') as never, '  ')).toEqual([])
    expect(await extractCriteria(ai('no json') as never, 'text')).toEqual([])
    await expect(extractCriteria(ai(undefined, false) as never, 'text')).rejects.toThrow(/Claude could not read/)
  })
})

describe('pageText', () => {
  it('drops scripts and tags, keeps the text', () => {
    expect(pageText('<script>x()</script><div>Exam <b>60%</b></div><p>Quiz&nbsp;40%</p>')).toBe('Exam 60%\nQuiz 40%')
  })
})

describe('parseGradebook on the real report layout', () => {
  const th = (level: number, extra: string, inner: string): string => `<th class="level${level} ${extra} column-itemname cell c0"><div class="${extra.includes('baggt') ? 'categoryitem' : 'item'}"><span class="small">Label</span><div class="rowtitle">${inner}</div></div></th>`
  const td = (col: string, v: string): string => `<td class="itemcenter column-${col} cell">${v}</td>`
  const tr = (...c: string[]): string => `<tr>${c.join('')}</tr>`
  const course = `<tr><th class="level1 d1 baggt column-itemname"><div class="courseitem"><div class="rowtitle"><span>Course total</span></div></div></th>${td('grade', '23.25')}${td('range', '0–100')}</tr>`
  const html =
    `<table class="user-grade">` +
    tr(th(2, 'item', '<a href="#">Group Project</a>'), td('grade', '-'), td('range', '0–70')) +
    tr('<th class="level2 category column-itemname"><div class="rowtitle">Tests</div></th>') +
    tr(th(3, 'item', '<a href="#">Python Quiz</a>'), td('grade', '10.00'), td('range', '0–10')) +
    tr(th(2, 'd2 baggt', '<span title="Tests total">Tests total</span>'), td('grade', '23.25'), td('range', '0–30')) +
    course +
    `</table>`

  it('keeps the top-level parts, not the single quizzes, and takes weights from the points', () => {
    expect(parseGradebook(html)).toEqual([
      { name: 'Group Project', weight: 70, percent: null },
      { name: 'Tests', weight: 30, percent: 77.5 },
    ])
  })
  it('leaves weights empty when the points do not add up to 100, and reads a percent display as it is', () => {
    const odd = tr(th(2, 'd2 baggt', '<span>Normal Grade total</span>'), td('grade', '33.25 % (5)'), td('range', '0–100')) + tr(th(2, 'item', '<a>Exam</a>'), td('grade', '95,00 %'), td('range', '0–10'))
    expect(parseGradebook(`<table>${odd}</table>`)).toEqual([
      { name: 'Normal Grade', weight: null, percent: 33.25 },
      { name: 'Exam', weight: null, percent: 95 },
    ])
  })
  it('does not add parts that have neither a weight nor a result', () => {
    const merged = mergeGradebook(defaultGradeSetup(), [{ name: 'Re-take exams', weight: null, percent: null }])
    expect(merged.components).toEqual([])
  })
})
