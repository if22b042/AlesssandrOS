import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiRequest, AiResult } from '../../../../src/main/ai/AiLayer'
import { UMBERTO_TASKS } from '../../../../src/main/ai/routing'
import { serializeBrief, type Brief } from '../../../../src/main/umberto/study/brief'
import { type StudyEnv } from '../../../../src/main/umberto/study/digest'
import { serializeDigest, type Digest } from '../../../../src/main/umberto/study/digest-format'
import { digestPathFor, sheetPathFor, topicPathFor } from '../../../../src/main/umberto/study/paths'
import { appendEvidence, saveExamInfoText } from '../../../../src/main/umberto/study/records'
import { createStudyEnv } from '../../../../src/main/umberto/study/env'
import { registerSubject } from '../../../../src/main/umberto/study/subject'
import type { SubjectSummary, SubjectView } from '../../../../src/main/umberto/types'
import { CHANNELS } from '../../../../src/shared/ipc/channels'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'subject-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const NOW = new Date('2026-12-10T10:00:00Z')
const COURSE = 'WS2026/algo'
const L1 = 'WS2026/algo/L1.pdf'
const L2 = 'WS2026/algo/L2.pdf'

async function addFile(rel: string): Promise<void> {
  const abs = join(root, 'uni', ...rel.split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, 'pdf-bytes')
}

async function addDigest(pdf: string, texts: string[]): Promise<void> {
  const d: Digest = {
    source: pdf,
    hash: 'x',
    pages: texts.length,
    mode: 'visual',
    made: NOW.toISOString(),
    items: texts.map((text, i) => ({ page: i + 1, text, formulas: [], figures: [], topics: [] })),
  }
  const abs = join(root, 'uni', ...digestPathFor(pdf).split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, serializeDigest(d))
}

function brief(made = '2026-12-01T00:00:00.000Z', aliases: Record<string, string> = {}): Brief {
  return {
    course: COURSE,
    made,
    examInfo: '',
    topics: [
      { id: 'tA', title: 'Sorting', summary: 'Sort things', pages: [{ file: L1, pages: [1, 2] }] },
      { id: 'tB', title: 'Graphs', summary: 'Graph things', pages: [{ file: L2, pages: [1] }] },
    ],
    aliases,
    connections: 'Sorting then graphs.',
    weak: [],
    mistakes: '',
  }
}

async function writeBrief(b: Brief): Promise<void> {
  const abs = join(root, 'uni', 'study', 'WS2026', 'algo', 'brief.md')
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, serializeBrief(b))
}

function setup(opts: { ai?: (req: AiRequest) => AiResult; fallback?: () => boolean } = {}) {
  const calls: AiRequest[] = []
  const written: { frontmatter: Record<string, unknown> }[] = []
  const milestones: { frontmatter: Record<string, unknown> }[] = []
  const env: StudyEnv = {
    dataRoot: root,
    ai: {
      async run(req) {
        calls.push(req)
        return opts.ai ? opts.ai(req) : { ok: true, provider: 'claude', output: `answer ${calls.length}`, durationMs: 1 }
      },
    },
    now: () => NOW,
    pdfText: async () => ({ count: 0, texts: new Map() }),
    exams: async () => [
      { course: COURSE, date: '2026-12-20', milestoneId: 'm1', title: 'Algo exam' },
      { course: 'WS2026/other', date: '2026-12-15', milestoneId: 'm2', title: 'Other exam' },
    ],
    fallbackActive: opts.fallback ?? (() => false),
    splitPdf: async (abs) => ({ absPath: abs, cleanup: async () => {} }),
  }
  const store = {
    list: async (type: string) => (type === 'milestone' ? milestones : []),
    write: async (f: { frontmatter: Record<string, unknown> }) => {
      written.push(f)
      milestones.push(f)
      return f
    },
  }
  const handlers = new Map<string, (p: unknown) => unknown>()
  registerSubject({
    handle: ((c: string, fn: (p: unknown) => unknown) => void handlers.set(c, fn)) as never,
    env,
    store: store as never,
    device: 'test-device',
    queue: { prioritise: () => {}, scan: async () => {}, pending: () => ['WS2026/algo/L3.pdf', 'WS2026/other/X.pdf'] },
    now: () => NOW,
  })
  const call = <T>(channel: string, payload?: unknown): Promise<T> => Promise.resolve(handlers.get(channel)?.(payload)) as Promise<T>
  return { call, calls, written }
}

describe('umberto:subject', () => {
  it('without a brief lists lectures and counts only this course queued PDFs', async () => {
    await addFile(L1)
    await addFile(L2)
    const { call } = setup()
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: COURSE })
    expect(v.brief).toBeNull()
    expect(v.lectures.map((l) => l.path)).toEqual([L1, L2])
    expect(v.reading).toBe(1)
    expect(v.lectures.map((l) => l.queued)).toEqual([false, false])
    expect(v.current).toBe(true)
    expect(v.examInfoEmpty).toBe(true)
    expect(v.sheet).toBeNull()
    expect(v.exams).toEqual([{ milestoneId: 'm1', title: 'Algo exam', date: '2026-12-20', daysLeft: 10 }])
  })

  it('flags queued lectures and leaves out lectures Moodle marked removed', async () => {
    await addFile('WS2026/algo/L3.pdf')
    await addFile(L1)
    await addFile(L2)
    await writeFile(join(root, 'uni', 'WS2026', 'algo', '.moodle.json'), JSON.stringify({ files: { a: { name: 'L2.pdf', timemodified: 1, removed: true } } }))
    const { call } = setup()
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: COURSE })
    expect(v.lectures.map((l) => [l.name, l.queued])).toEqual([['L1.pdf', false], ['L3.pdf', true]])
  })

  it('marks a topic seen from seen.json; the others stay new', async () => {
    await addFile(L1)
    await addFile(L2)
    await writeBrief(brief())
    await writeFile(join(root, 'uni', 'study', 'WS2026', 'algo', 'seen.json'), JSON.stringify({ version: 1, pages: { [L1]: [2] } }))
    const { call } = setup()
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: COURSE })
    expect(v.brief?.topics.map((t) => [t.id, t.state])).toEqual([
      ['tA', 'seen'],
      ['tB', 'new'],
    ])
  })

  it('counts evidence logged against an alias for the merged topic', async () => {
    await addFile(L1)
    await addFile(L2)
    await writeBrief(brief('2026-12-01T00:00:00.000Z', { old: 'tA' }))
    await appendEvidence(root, COURSE, [{ at: NOW.toISOString(), topic: 'old', kind: 'teach', ok: true }])
    const { call } = setup()
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: COURSE })
    expect(v.brief?.topics.find((t) => t.id === 'tA')?.state).toBe('can-explain')
    expect(v.sheetCanUpdate).toBe(true)
  })

  it('works for a course of another semester (no exams)', async () => {
    await addFile('WS2025/old/a.pdf')
    const { call } = setup()
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: 'WS2025/old' })
    expect(v.exams).toEqual([])
    expect(v.current).toBe(false)
    expect(v.lectures).toHaveLength(1)
  })
})

describe('umberto:subjects', () => {
  it('lists only the current semester, nearest exam first, collections excluded', async () => {
    await addFile('WS2026/zeta/a.pdf')
    await addFile('WS2026/algo/a.pdf')
    await addFile('WS2026/other/a.pdf')
    await addFile('SS2026/old/a.pdf')
    await addFile('collections/prep/a.pdf')
    const { call } = setup()
    const list = await call<SubjectSummary[]>(CHANNELS.umberto.subjects)
    expect(list.map((s) => s.course)).toEqual(['WS2026/other', 'WS2026/algo', 'WS2026/zeta'])
    expect(list[0]?.exams[0]?.daysLeft).toBe(5)
  })
})

describe('umberto:topic', () => {
  it('caches by key, regenerates on a changed brief or on request', async () => {
    await addFile(L1)
    await addFile(L2)
    await addDigest(L1, ['sorting page one', 'sorting page two'])
    await writeBrief(brief())
    const { call, calls } = setup()
    const a = await call<{ markdown: string }>(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    const b = await call<{ markdown: string }>(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(1)
    expect(b.markdown).toBe(a.markdown)
    expect(calls[0]?.task).toBe('umberto-topic')
    expect(calls[0]?.retry).toBe(false)
    expect(JSON.stringify(calls[0]?.input)).toContain('sorting page two')

    // a new brief time alone does not redo the topic
    await writeBrief(brief('2026-12-05T00:00:00.000Z'))
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(1)
    // a changed summary does
    const changed = brief()
    changed.topics[0] = { ...(changed.topics[0] as Brief['topics'][number]), summary: 'Sort things differently' }
    await writeBrief(changed)
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(2)
    // so does a changed digest of its files
    await writeFile(join(root, 'uni', ...digestPathFor(L1).split('/')), serializeDigest({ source: L1, hash: 'y', pages: 1, mode: 'visual', made: NOW.toISOString(), items: [{ page: 1, text: 'new text', formulas: [], figures: [], topics: [] }] }))
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(3)
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA', regenerate: true })
    expect(calls).toHaveLength(4)
  })

  it('sends the brief without its exam-info mirror', async () => {
    await addFile(L1)
    await addDigest(L1, ['p1', 'p2'])
    const b = brief()
    b.examInfo = 'MIRROR-EXAM-TEXT'
    await writeBrief(b)
    const { call, calls } = setup()
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(JSON.stringify(calls[0]?.input)).not.toContain('MIRROR-EXAM-TEXT')
  })

  it('redoes an answer of the backup model once Claude is back', async () => {
    await addFile(L1)
    await addDigest(L1, ['p1', 'p2'])
    await writeBrief(brief())
    let backup = true
    const { call, calls } = setup({ fallback: () => backup, ai: () => ({ ok: true, provider: backup ? 'opencode' : 'claude', output: 'text', durationMs: 1 }) })
    const a = await call<{ provider: string }>(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(a.provider).toBe('opencode')
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(1)
    backup = false
    const b = await call<{ provider: string }>(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(2)
    expect(b.provider).toBe('claude')
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    expect(calls).toHaveLength(2)
  })

  it('rejects an unknown topic and a failed AI call calmly', async () => {
    await addFile(L1)
    await writeBrief(brief())
    const { call } = setup({ ai: () => ({ ok: false, provider: 'claude', durationMs: 1 }) })
    await expect(call(CHANNELS.umberto.topic, { course: COURSE, topic: '../x' })).rejects.toThrow()
    await expect(call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })).rejects.toThrow('Umberto could not write this right now')
  })

  it('uses only instruction, course-material and uni-study parts', async () => {
    await addFile(L1)
    await addDigest(L1, ['p1', 'p2'])
    await writeBrief(brief())
    await saveExamInfoText(root, COURSE, 'Open book exam', () => NOW)
    const { call, calls } = setup()
    await call(CHANNELS.umberto.topic, { course: COURSE, topic: 'tA' })
    const sources = new Set((calls[0]?.input ?? []).map((p) => p.source))
    expect([...sources].every((s) => ['instruction', 'course-material', 'uni-study'].includes(s))).toBe(true)
    expect(JSON.stringify(calls[0]?.input)).toContain('Open book exam')
  })
})

describe('umberto:sheet', () => {
  it('throws the calm error when no topic can be explained yet', async () => {
    await addFile(L1)
    await writeBrief(brief())
    const { call, calls } = setup()
    await expect(call(CHANNELS.umberto.sheet, { course: COURSE })).rejects.toThrow('No topic can be explained yet')
    expect(calls).toHaveLength(0)
  })

  it('makes the sheet from can-explain topics only, writes it, and is then up to date', async () => {
    await addFile(L1)
    await addFile(L2)
    await addDigest(L1, ['SORTING-DIGEST one', 'SORTING-DIGEST two'])
    await addDigest(L2, ['GRAPH-DIGEST one'])
    await writeBrief(brief())
    await appendEvidence(root, COURSE, [{ at: NOW.toISOString(), topic: 'tA', kind: 'teach', ok: true }])
    const { call, calls } = setup()
    const r = await call<{ markdown: string; made: string; provider: string }>(CHANNELS.umberto.sheet, { course: COURSE })
    expect(r.markdown).toBe('answer 1')
    const input = JSON.stringify(calls[0]?.input)
    expect(input).toContain('SORTING-DIGEST')
    expect(input).not.toContain('GRAPH-DIGEST')
    expect(calls[0]?.task).toBe('umberto-sheet')
    const file = await readFile(join(root, 'uni', ...sheetPathFor(COURSE).split('/')), 'utf8')
    expect(file).toContain('answer 1')
    const v = await call<SubjectView>(CHANNELS.umberto.subject, { course: COURSE })
    expect(v.sheet?.markdown).toBe('answer 1')
    expect(v.sheetCanUpdate).toBe(false)
    await expect(readFile(join(root, 'uni', ...topicPathFor(COURSE, 'tA').split('/')), 'utf8')).rejects.toThrow()
  })
})

describe('umberto:exam-add', () => {
  it('writes a milestone titled "<name> exam" for a 2-char course and env.exams then matches it', async () => {
    await addFile('WS2026/ab/a.pdf')
    const { call, written } = setup()
    const view = await call<{ milestoneId: string; title: string; date: string; daysLeft: number }>(CHANNELS.umberto.examAdd, { course: 'WS2026/ab', date: '2026-12-24' })
    expect(view).toMatchObject({ title: 'ab exam', date: '2026-12-24', daysLeft: 14 })
    expect(written).toHaveLength(1)
    expect(written[0]?.frontmatter).toMatchObject({ type: 'milestone', title: 'ab exam', date: '2026-12-24', device: 'test-device', id: view.milestoneId })
    expect(written[0]?.frontmatter['goal']).toBeUndefined()

    const env = createStudyEnv({ dataRoot: root, store: { list: (async (t: string) => (t === 'milestone' ? written : [])) as never }, ai: { run: async () => ({ ok: false, provider: 'claude', durationMs: 1 }) }, fallbackActive: () => false, now: () => NOW })
    const found = await env.exams()
    expect(found).toEqual([{ course: 'WS2026/ab', date: '2026-12-24', milestoneId: view.milestoneId, title: 'ab exam' }])
  })

  it('rejects a past date, a bad date and a collection', async () => {
    await addFile('WS2026/ab/a.pdf')
    await addFile('collections/prep/a.pdf')
    const { call, written } = setup()
    await expect(call(CHANNELS.umberto.examAdd, { course: 'WS2026/ab', date: '2026-12-09' })).rejects.toThrow()
    await expect(call(CHANNELS.umberto.examAdd, { course: 'WS2026/ab', date: '2026-02-31' })).rejects.toThrow()
    await expect(call(CHANNELS.umberto.examAdd, { course: 'collections/prep', date: '2027-01-10' })).rejects.toThrow()
    await addFile('WS2025/old/a.pdf')
    await expect(call(CHANNELS.umberto.examAdd, { course: 'WS2025/old', date: '2027-01-10' })).rejects.toThrow("Exam dates can be added for this semester's subjects")
    expect(written).toHaveLength(0)
    await expect(call(CHANNELS.umberto.examAdd, { course: 'WS2026/ab', date: '2026-12-10' })).resolves.toMatchObject({ daysLeft: 0 })
  })
})

describe('routing', () => {
  it('lists the new tasks as Umberto tasks', () => {
    expect(UMBERTO_TASKS.has('umberto-topic')).toBe(true)
    expect(UMBERTO_TASKS.has('umberto-sheet')).toBe(true)
  })
})
