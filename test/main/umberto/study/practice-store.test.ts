import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDataStore, type FileDataStore } from '../../../../src/main/data/FileDataStore'
import type { Brief, Topic } from '../../../../src/main/umberto/study/brief'
import { practiceDirFor, practiceRecordPathFor } from '../../../../src/main/umberto/study/paths'
import {
  appendMistakes,
  courseCards,
  listPractice,
  readMistakes,
  readPractice,
  savePractice,
  tagCourseCards,
  tagFromPages,
} from '../../../../src/main/umberto/study/practice-store'
import type { MockRecord, QuizRecord, TeachRecord, PracticeItem } from '../../../../src/main/umberto/types'
import { quizCardSchema } from '../../../../src/shared/types'
import type { Scope } from '../../../../src/shared/umberto'

const COURSE = 'WS2026/maths'
const PDF = 'WS2026/maths/lecture1.pdf'
let dir: string
let root: string
let store: FileDataStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'practice-'))
  root = join(dir, 'data')
  store = await createDataStore({ root, device: 'pc', watch: false })
})
afterEach(async () => {
  await store.close()
  await rm(dir, { recursive: true, force: true })
})

const item = (over: Partial<PracticeItem> = {}): PracticeItem => ({ id: 'i1', question: 'Q?', reference: 'ref', points: 4, topics: ['t_aaaaaaaa'], file: PDF, page: 2, ...over })
const scope: Scope = { kind: 'quiz', count: 6, difficulty: 'normal', only: [], weight: [] }
const quiz = (over: Partial<QuizRecord> = {}): QuizRecord => ({ id: ulid(), course: COURSE, kind: 'quiz', made: '2026-12-10T10:00:00.000Z', scope, items: [item()], answers: [], ...over })
const mock = (over: Partial<MockRecord> = {}): MockRecord => ({
  id: ulid(),
  course: COURSE,
  kind: 'mock',
  made: '2026-12-10T10:00:00.000Z',
  durationMin: 90,
  format: 'written',
  items: [item()],
  answers: [{ itemId: 'i1', text: 'a', at: '2026-12-10T10:05:00.000Z', grade: { score: 3, right: 'r', missing: 'm', page: 2, file: PDF, mistake: 'concept', provider: 'claude' } }],
  elapsedSec: 300,
  paused: true,
  finished: null,
  result: null,
  ...over,
})
const teach = (over: Partial<TeachRecord> = {}): TeachRecord => ({
  id: ulid(),
  course: COURSE,
  topic: 't_aaaaaaaa',
  made: '2026-12-10T10:00:00.000Z',
  turns: [{ at: '2026-12-10T10:00:00.000Z', role: 'user', text: 'hello' }],
  outcome: { ok: true, page: 2, file: PDF },
  ...over,
})

describe('card schema', () => {
  const old = { id: ulid(), type: 'quiz-card', created: '2026-12-01T00:00:00+01:00', updated: '2026-12-01T00:00:00+01:00', device: 'pc', pdfPath: PDF, page: 1, question: 'Q', answer: 'A', ease: 2.5, intervalDays: 0, due: '2026-12-02', history: [] }
  it('accepts old cards and the new optional fields', () => {
    expect(quizCardSchema.parse(old)).toMatchObject({ question: 'Q' })
    const r = quizCardSchema.parse({ ...old, topics: ['t_a'], source: 'legacy', course: COURSE })
    expect(r).toMatchObject({ topics: ['t_a'], source: 'legacy', course: COURSE })
    expect(quizCardSchema.safeParse({ ...old, source: 'nope' }).success).toBe(false)
  })
})

describe('practice records', () => {
  it('round-trips a quiz, a mock and a teach record', async () => {
    const q = quiz()
    const m = mock()
    const t = teach()
    await savePractice(root, q)
    await savePractice(root, m)
    await savePractice(root, t)
    expect(await readPractice(root, COURSE, 'quiz', q.id)).toEqual(q)
    expect(await readPractice(root, COURSE, 'mock', m.id)).toEqual(m)
    expect(await readPractice(root, COURSE, 'teach', t.id)).toEqual(t)
  })

  it('keeps a paused mock exactly (elapsedSec 300, paused)', async () => {
    const m = mock()
    await savePractice(root, m)
    const back = await readPractice(root, COURSE, 'mock', m.id)
    expect(back?.elapsedSec).toBe(300)
    expect(back?.paused).toBe(true)
    expect(back?.finished).toBeNull()
  })

  it('saving again overwrites the same file', async () => {
    const m = mock()
    await savePractice(root, m)
    await savePractice(root, { ...m, elapsedSec: 600, paused: false, finished: '2026-12-10T11:00:00.000Z', result: { percent: 80, grade: 2, costliest: 'concept' } })
    expect((await readPractice(root, COURSE, 'mock', m.id))?.result?.grade).toBe(2)
  })

  it('kind names from the prototype chain are refused', async () => {
    await expect(readPractice(root, COURSE, 'constructor' as never, ulid())).rejects.toThrow()
    await expect(listPractice(root, COURSE, '__proto__' as never)).rejects.toThrow()
  })

  it('missing record -> null; unknown or unsafe ids are refused', async () => {
    expect(await readPractice(root, COURSE, 'quiz', ulid())).toBeNull()
    await expect(readPractice(root, COURSE, 'quiz', '../x')).rejects.toThrow()
    await expect(savePractice(root, quiz({ id: '../evil' }))).rejects.toThrow()
    expect(() => practiceRecordPathFor(COURSE, 'quiz', 'a/b')).toThrow()
  })

  it('refuses a record that fails its schema', async () => {
    await expect(savePractice(root, { ...quiz(), kind: 'quiz', items: [{ ...item(), points: 'x' as never }] })).rejects.toThrow()
  })

  it('a corrupt record reads as null and is renamed aside', async () => {
    const id = ulid()
    const abs = join(root, 'uni', ...practiceRecordPathFor(COURSE, 'quiz', id).split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, '{ not json')
    expect(await readPractice(root, COURSE, 'quiz', id)).toBeNull()
    const names = await readdir(join(abs, '..'))
    expect(names.some((n) => n.includes('.corrupt-'))).toBe(true)
    expect(names).not.toContain(`${id}.json`)
  })

  it('a record that parses but has the wrong shape is also set aside', async () => {
    const id = ulid()
    const abs = join(root, 'uni', ...practiceRecordPathFor(COURSE, 'mock', id).split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, JSON.stringify({ id }))
    expect(await readPractice(root, COURSE, 'mock', id)).toBeNull()
    const names = await readdir(join(abs, '..'))
    expect(names).not.toContain(`${id}.json`)
    expect(names.some((n) => n.includes('.corrupt-'))).toBe(true)
  })

  it('saving over a corrupt file keeps the corrupt one aside', async () => {
    const q = quiz()
    const abs = join(root, 'uni', ...practiceRecordPathFor(COURSE, 'quiz', q.id).split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, 'garbage')
    await savePractice(root, q)
    expect(await readPractice(root, COURSE, 'quiz', q.id)).toEqual(q)
    const names = await readdir(join(abs, '..'))
    const aside = names.find((n) => n.includes('.corrupt-'))
    expect(aside).toBeDefined()
    expect(await readFile(join(abs, '..', aside ?? ''), 'utf8')).toBe('garbage')
  })

  it('concurrent saves of one record do not tear the file', async () => {
    const m = mock()
    await Promise.all(Array.from({ length: 10 }, (_, i) => savePractice(root, { ...m, elapsedSec: i })))
    const back = await readPractice(root, COURSE, 'mock', m.id)
    expect(back).not.toBeNull()
  })

  it('lists newest first with summary fields, skipping corrupt files', async () => {
    const a = quiz({ made: '2026-12-01T10:00:00.000Z' })
    const b = quiz({ made: '2026-12-09T10:00:00.000Z' })
    await savePractice(root, a)
    await savePractice(root, b)
    const dirAbs = join(root, 'uni', ...practiceDirFor(COURSE).split('/'), 'quizzes')
    await writeFile(join(dirAbs, `${ulid()}.json`), 'junk')
    await writeFile(join(dirAbs, 'notes.txt'), 'x')
    const list = await listPractice(root, COURSE, 'quiz')
    expect(list.map((e) => e.id)).toEqual([b.id, a.id])
  })

  it('lists mocks with finished and grade, teach with topic; empty when no folder', async () => {
    expect(await listPractice(root, COURSE, 'mock')).toEqual([])
    const m = mock({ finished: '2026-12-10T12:00:00.000Z', result: { percent: 70, grade: 3, costliest: 'misread' } })
    const t = teach()
    await savePractice(root, m)
    await savePractice(root, t)
    expect(await listPractice(root, COURSE, 'mock')).toEqual([{ id: m.id, made: m.made, finished: m.finished, grade: 3 }])
    expect(await listPractice(root, COURSE, 'teach')).toEqual([{ id: t.id, made: t.made, topic: 't_aaaaaaaa' }])
  })
})

describe('mistakes', () => {
  it('appends and reads back; empty when nothing was saved', async () => {
    expect(await readMistakes(root, COURSE)).toEqual([])
    await appendMistakes(root, COURSE, [{ at: '2026-12-10T10:00:00.000Z', type: 'concept', topic: 't_a' }])
    await appendMistakes(root, COURSE, [{ at: '2026-12-10T11:00:00.000Z', type: 'misread', topic: 't_b' }])
    expect((await readMistakes(root, COURSE)).map((m) => m.type)).toEqual(['concept', 'misread'])
  })

  it('refuses an unknown mistake type; concurrent appends all land', async () => {
    await expect(appendMistakes(root, COURSE, [{ at: 'x', type: 'bad' as never, topic: 't' }])).rejects.toThrow()
    await Promise.all(Array.from({ length: 8 }, () => appendMistakes(root, COURSE, [{ at: '2026-12-10T10:00:00.000Z', type: 'calculation', topic: 't' }])))
    expect(await readMistakes(root, COURSE)).toHaveLength(8)
  })

  it('a corrupt mistakes file is renamed aside and a fresh one started', async () => {
    const abs = join(root, 'uni', ...practiceDirFor(COURSE).split('/'), 'mistakes.json')
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, '{{')
    expect(await readMistakes(root, COURSE)).toEqual([])
    await appendMistakes(root, COURSE, [{ at: '2026-12-10T10:00:00.000Z', type: 'concept', topic: 't' }])
    expect(await readMistakes(root, COURSE)).toHaveLength(1)
    expect((await readdir(join(abs, '..'))).some((n) => n.includes('.corrupt-'))).toBe(true)
  })
})

const topic = (id: string, pages: Topic['pages']): Topic => ({ id, title: id, summary: '', pages })
const brief = (topics: Topic[], aliases: Record<string, string> = {}): Brief => ({ course: COURSE, made: 'm', examInfo: '', topics, aliases, connections: '', weak: [], mistakes: '' })

describe('tagFromPages', () => {
  const topics = [topic('t_aaaaaaaa', [{ file: PDF, pages: [1, 2] }]), topic('t_bbbbbbbb', [{ file: PDF, pages: [2, 5] }]), topic('t_cccccccc', [{ file: 'WS2026/maths/other.pdf', pages: [2] }])]
  it('returns topics whose pages hold the card page', () => {
    expect(tagFromPages({ pdfPath: PDF, page: 2 }, topics)).toEqual(['t_aaaaaaaa', 't_bbbbbbbb'])
    expect(tagFromPages({ pdfPath: PDF, page: 5 }, topics)).toEqual(['t_bbbbbbbb'])
  })
  it('returns nothing for pages outside every topic', () => {
    expect(tagFromPages({ pdfPath: PDF, page: 9 }, topics)).toEqual([])
    expect(tagFromPages({ pdfPath: 'WS2026/maths/none.pdf', page: 1 }, topics)).toEqual([])
  })
})

describe('cards and legacy tagging', () => {
  const base = { type: 'quiz-card', created: '2026-12-01T00:00:00+01:00', updated: '2026-12-01T00:00:00+01:00', device: 'pc', ease: 2.5, intervalDays: 0, due: '2026-12-02', history: [], answer: 'A' } as const
  const card = async (over: Record<string, unknown>): Promise<string> => {
    const id = ulid()
    await store.write({ frontmatter: quizCardSchema.parse({ ...base, id, pdfPath: PDF, page: 1, question: `Q ${id}`, ...over }), body: '' })
    return id
  }
  const fm = async (id: string) => (await store.read('quiz-card', id))?.frontmatter

  it('courseCards uses the course field, else the pdf path', async () => {
    const a = await card({})
    const b = await card({ pdfPath: 'WS2026/other/x.pdf', course: COURSE })
    await card({ pdfPath: 'WS2026/other/x.pdf' })
    const ids = (await courseCards(store, COURSE)).map((f) => f.frontmatter.id).sort()
    expect(ids).toEqual([a, b].sort())
  })

  it('tags untagged cards from the brief pages and marks them legacy', async () => {
    const id = await card({ page: 2 })
    const n = await tagCourseCards(store, COURSE, brief([topic('t_aaaaaaaa', [{ file: PDF, pages: [2] }])]))
    expect(n).toBe(1)
    expect(await fm(id)).toMatchObject({ topics: ['t_aaaaaaaa'], source: 'legacy', course: COURSE })
  })

  it('keeps an existing source and leaves tagged cards alone', async () => {
    const own = await card({ page: 2, source: 'own' })
    const tagged = await card({ page: 2, topics: ['t_zzzzzzzz'], source: 'chat' })
    const before = await store.read('quiz-card', tagged)
    await tagCourseCards(store, COURSE, brief([topic('t_aaaaaaaa', [{ file: PDF, pages: [2] }])]))
    expect((await fm(own))?.source).toBe('own')
    expect((await fm(own))?.topics).toEqual(['t_aaaaaaaa'])
    expect((await store.read('quiz-card', tagged))?.frontmatter.updated).toBe(before?.frontmatter.updated)
    expect((await fm(tagged))?.topics).toEqual(['t_zzzzzzzz'])
  })

  it('leaves a card with no matching topic untouched and counts only writes', async () => {
    const id = await card({ page: 9 })
    expect(await tagCourseCards(store, COURSE, brief([topic('t_aaaaaaaa', [{ file: PDF, pages: [2] }])]))).toBe(0)
    expect((await fm(id))?.topics).toBeUndefined()
  })

  it('rewrites vanished topic ids through aliases', async () => {
    const id = await card({ page: 2, topics: ['t_old00000', 't_bbbbbbbb'], source: 'chat' })
    const n = await tagCourseCards(store, COURSE, brief([topic('t_bbbbbbbb', []), topic('t_aaaaaaaa', [])], { t_old00000: 't_aaaaaaaa' }))
    expect(n).toBe(1)
    expect((await fm(id))?.topics).toEqual(['t_aaaaaaaa', 't_bbbbbbbb'])
    expect(await tagCourseCards(store, COURSE, brief([topic('t_bbbbbbbb', []), topic('t_aaaaaaaa', [])], { t_old00000: 't_aaaaaaaa' }))).toBe(0)
  })

  it('keeps a review made between list and write (fresh copy is written)', async () => {
    const id = await card({ page: 2 })
    const racing: typeof store = Object.assign(Object.create(store), {
      list: async (...a: Parameters<typeof store.list>) => {
        const out = await store.list(...a)
        const cur = await store.read('quiz-card', id)
        if (cur) await store.write<'quiz-card'>({ frontmatter: { ...cur.frontmatter, history: [{ date: '2026-12-05', grade: 4 }], intervalDays: 6 }, body: '' })
        return out
      },
    })
    expect(await tagCourseCards(racing, COURSE, brief([topic('t_aaaaaaaa', [{ file: PDF, pages: [2] }])]))).toBe(1)
    expect(await fm(id)).toMatchObject({ topics: ['t_aaaaaaaa'], intervalDays: 6, history: [{ date: '2026-12-05', grade: 4 }] })
  })

  it('one failing card does not stop the others, and nothing about the card is logged', async () => {
    const a = await card({ page: 2, question: 'SECRET QUESTION' })
    const b = await card({ page: 2 })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let first = true
    const flaky: typeof store = Object.assign(Object.create(store), {
      write: async (f: Parameters<typeof store.write>[0]) => {
        if (first) {
          first = false
          throw new Error('SECRET QUESTION boom')
        }
        return store.write(f)
      },
    })
    expect(await tagCourseCards(flaky, COURSE, brief([topic('t_aaaaaaaa', [{ file: PDF, pages: [2] }])]))).toBe(1)
    expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET')
    spy.mockRestore()
    const tagged = [(await fm(a))?.topics, (await fm(b))?.topics].filter((t) => t !== undefined)
    expect(tagged).toHaveLength(1)
  })

  it('courseCards matches backslash paths', async () => {
    const id = await card({ pdfPath: 'WS2026\\maths\\x.pdf' })
    expect((await courseCards(store, COURSE)).map((f) => f.frontmatter.id)).toContain(id)
  })

  it('ignores cards of other courses', async () => {
    const id = await card({ pdfPath: 'WS2026/other/x.pdf', page: 2 })
    await tagCourseCards(store, COURSE, brief([topic('t_aaaaaaaa', [{ file: 'WS2026/other/x.pdf', pages: [2] }])]))
    expect((await fm(id))?.topics).toBeUndefined()
  })
})
