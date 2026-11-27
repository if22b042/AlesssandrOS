import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import { MoodleAuthError } from '../../../src/main/moodle/client'
import { pickLanguage, safeFolderName, semesterOf, syncMoodle } from '../../../src/main/moodle/sync'

const NOW = new Date('2026-11-26T10:00:00Z')
const sec = (iso: string): number => Math.floor(new Date(iso).getTime() / 1000)

interface FakeState {
  courses: unknown[]
  contents: Record<number, unknown[]>
  assignments: unknown[]
  events: unknown[]
  downloads: string[]
  failDownload?: string
}

function makeClient(s: FakeState) {
  return {
    call: (fn: string, params: Record<string, unknown> = {}): Promise<never> => {
      const out = (v: unknown): Promise<never> => Promise.resolve(v as never)
      switch (fn) {
        case 'core_webservice_get_site_info':
          return out({ userid: 9 })
        case 'core_enrol_get_users_courses':
          return out(s.courses)
        case 'core_course_get_contents':
          return out(s.contents[params['courseid'] as number] ?? [])
        case 'mod_assign_get_assignments':
          return out({ courses: s.assignments })
        case 'core_calendar_get_action_events_by_timesort':
          return out({ events: s.events })
        default:
          return Promise.reject(new Error(`unexpected ${fn}`))
      }
    },
    download: (url: string, dest: string): Promise<void> => {
      if (s.failDownload === url) return Promise.reject(new Error(`failed ${url}?token=SECRET`))
      s.downloads.push(url)
      writeFileSync(dest, `content of ${url}`)
      return Promise.resolve()
    },
  }
}

const file = (name: string, modified: number) => ({
  type: 'file',
  filename: name,
  fileurl: `https://moodle.example.test/pluginfile.php/1/${name}`,
  timemodified: modified,
})
const section = (...contents: ReturnType<typeof file>[]) => [{ modules: [{ modname: 'resource', contents }] }]

describe('semester naming', () => {
  it('splits at the Sep / Mar boundaries', () => {
    expect(semesterOf(new Date('2026-09-01T12:00:00Z'))).toBe('WS2026')
    expect(semesterOf(new Date('2027-02-28T12:00:00Z'))).toBe('WS2026')
    expect(semesterOf(new Date('2027-03-01T12:00:00Z'))).toBe('SS2027')
    expect(semesterOf(new Date('2027-08-31T12:00:00Z'))).toBe('SS2027')
    expect(semesterOf(new Date('2027-01-15T12:00:00Z'))).toBe('WS2026')
    // Vienna local time decides: 00:30 on 1 Sep is still 31 Aug in UTC
    expect(semesterOf(new Date('2026-08-31T22:30:00Z'))).toBe('WS2026')
  })

  it('makes ASCII-safe folder names', () => {
    expect(safeFolderName('Mathematik 1 / Übung', 'x')).toBe('Mathematik-1-Ubung')
    expect(safeFolderName('???', 'course-5')).toBe('course-5')
    expect(safeFolderName('a'.repeat(100), 'x')).toHaveLength(80)
  })
  it('keeps the English part of Moodle multi-language names', () => {
    const name = '{mlang de}Jahrgangsvertretungswahl{mlang}{mlang en}Students Representatives Election{mlang}'
    expect(pickLanguage(name)).toBe('Students Representatives Election')
    expect(pickLanguage('{mlang de}Nur Deutsch{mlang}')).toBe('Nur Deutsch')
    expect(pickLanguage('MAD-BB-1')).toBe('MAD-BB-1')
    expect(safeFolderName(name, 'x')).toBe('Students-Representatives-Election')
  })
})

describe('syncMoodle', () => {
  let root: string
  let store: FileDataStore
  let state: FakeState

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'moodle-sync-'))
    store = await createDataStore({ root, device: 'test-pc', watch: false })
    state = {
      courses: [
        { id: 1, shortname: 'MATH 1', startdate: sec('2026-09-15T00:00:00Z'), enddate: 0 },
        { id: 2, shortname: 'OLD', startdate: sec('2026-03-01T00:00:00Z'), enddate: sec('2026-07-01T00:00:00Z') },
      ],
      contents: { 1: section(file('a.pdf', 100), file('b.pdf', 100)), 2: section(file('old.pdf', 1)) },
      assignments: [],
      events: [],
      downloads: [],
    }
  })
  afterEach(async () => {
    await store.close()
    rmSync(root, { recursive: true, force: true })
  })

  const run = () => syncMoodle({ client: makeClient(state), dataRoot: root, store, now: () => NOW })

  it('downloads new files of current courses into uni/<semester>/<course>/ and writes the manifest', async () => {
    const r = await run()
    expect(r).toMatchObject({ newFiles: 2, updatedFiles: 0, errors: [] })
    const dir = join(root, 'uni', 'WS2026', 'MATH-1')
    expect(existsSync(join(dir, 'a.pdf'))).toBe(true)
    expect(existsSync(join(root, 'uni', 'SS2026'))).toBe(false)
    const manifest = JSON.parse(readFileSync(join(dir, '.moodle.json'), 'utf8')) as { files: Record<string, { name: string; timemodified: number }> }
    expect(Object.values(manifest.files).map((f) => f.name).sort()).toEqual(['a.pdf', 'b.pdf'])
  })

  it('distinguishes unchanged and updated files', async () => {
    await run()
    state.downloads.length = 0
    expect(await run()).toMatchObject({ newFiles: 0, updatedFiles: 0 })
    expect(state.downloads).toEqual([])
    state.contents[1] = section(file('a.pdf', 200), file('b.pdf', 100), file('c.pdf', 50))
    expect(await run()).toMatchObject({ newFiles: 1, updatedFiles: 1 })
  })

  it('re-downloads a file the user deleted locally, as new', async () => {
    await run()
    rmSync(join(root, 'uni', 'WS2026', 'MATH-1', 'a.pdf'))
    expect(await run()).toMatchObject({ newFiles: 1, updatedFiles: 0 })
  })

  it('keeps local files that disappear from Moodle and marks them in the manifest', async () => {
    await run()
    state.contents[1] = section(file('a.pdf', 100))
    const r = await run()
    expect(r).toMatchObject({ newFiles: 0, updatedFiles: 0 })
    const dir = join(root, 'uni', 'WS2026', 'MATH-1')
    expect(existsSync(join(dir, 'b.pdf'))).toBe(true)
    const manifest = JSON.parse(readFileSync(join(dir, '.moodle.json'), 'utf8')) as { files: Record<string, { name: string; removed?: boolean }> }
    const b = Object.values(manifest.files).find((f) => f.name === 'b.pdf')
    expect(b?.removed).toBe(true)
  })

  it('reports download errors without secrets and continues', async () => {
    state.failDownload = 'https://moodle.example.test/pluginfile.php/1/a.pdf'
    const r = await run()
    expect(r.newFiles).toBe(1)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).not.toContain('SECRET')
  })

  it('reports an auth error as a single error', async () => {
    const client = {
      call: () => Promise.reject(new MoodleAuthError('invalidtoken', 'Moodle session expired: sign in again')),
      download: () => Promise.resolve(),
    }
    const r = await syncMoodle({ client, dataRoot: root, store, now: () => NOW })
    expect(r.errors).toEqual(['Moodle session expired: sign in again'])
  })

  it('creates milestones from assignments and events, updates by moodleId, never duplicates', async () => {
    state.assignments = [{ id: 1, assignments: [{ id: 11, name: 'Homework 1', duedate: sec('2026-12-10T22:59:00Z') }, { id: 12, name: 'No due date', duedate: 0 }] }]
    state.events = [
      { id: 500, name: 'Homework 1 is due', timesort: sec('2026-12-10T22:59:00Z'), modulename: 'assign', instance: 11, course: { shortname: 'MATH 1' } },
      { id: 501, name: 'Quiz 2 closes', timesort: sec('2026-12-15T09:00:00Z'), modulename: 'quiz', instance: 3, course: { shortname: 'MATH 1' } },
    ]
    const first = await run()
    expect(first).toMatchObject({ milestonesCreated: 2, milestonesUpdated: 0, errors: [] })
    let list = await store.list('milestone')
    expect(list).toHaveLength(2)
    const hw = list.find((m) => (m.frontmatter as unknown as Record<string, unknown>)['moodleId'] === 'assign:11')!
    expect(hw.frontmatter.title).toBe('MATH 1: Homework 1')
    expect(hw.frontmatter.date).toBe('2026-12-10')
    expect((hw.frontmatter as unknown as Record<string, unknown>)['time']).toBe('23:59')
    const quiz = list.find((m) => (m.frontmatter as unknown as Record<string, unknown>)['moodleId'] === 'event:501')!
    expect(quiz.frontmatter.title).toBe('MATH 1: Quiz 2 closes')

    expect(await run()).toMatchObject({ milestonesCreated: 0, milestonesUpdated: 0 })

    // due date moved by a day
    state.assignments = [{ id: 1, assignments: [{ id: 11, name: 'Homework 1', duedate: sec('2026-12-11T22:59:00Z') }] }]
    state.events = []
    const third = await run()
    expect(third).toMatchObject({ milestonesCreated: 0, milestonesUpdated: 1 })
    list = await store.list('milestone')
    expect(list).toHaveLength(2)
    expect(list.find((m) => m.frontmatter.id === hw.frontmatter.id)?.frontmatter.date).toBe('2026-12-11')

    // removed on Moodle: left alone
    state.assignments = []
    expect(await run()).toMatchObject({ milestonesCreated: 0, milestonesUpdated: 0 })
    expect(await store.list('milestone')).toHaveLength(2)
  })
})
