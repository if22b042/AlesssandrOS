import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiRequest } from '../../../../src/main/ai/AiLayer'
import { serializeBrief, type Brief } from '../../../../src/main/umberto/study/brief'
import type { StudyEnv } from '../../../../src/main/umberto/study/digest'
import { generateCards, generateMock, generateQuiz, makeStarterCards, type PracticeEnv } from '../../../../src/main/umberto/study/generate'
import { createGrading } from '../../../../src/main/umberto/study/grade'
import { readMistakes } from '../../../../src/main/umberto/study/practice-store'
import { readEvidence } from '../../../../src/main/umberto/study/records'
import type { Scope } from '../../../../src/shared/umberto'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'practice-flow-'))
  const brief: Brief = {
    course: COURSE,
    made: NOW.toISOString(),
    examInfo: '',
    topics: [
      { id: 'tA', title: 'Sorting', summary: 's', pages: [{ file: L1, pages: [1, 2] }] },
      { id: 'tB', title: 'Graphs', summary: 'g', pages: [{ file: L1, pages: [3] }] },
    ],
    aliases: {},
    connections: '',
    weak: [],
    mistakes: '',
  }
  await mkdir(join(root, 'uni', 'study', 'WS2026', 'algo', 'digests'), { recursive: true })
  await writeFile(join(root, 'uni', 'study', 'WS2026', 'algo', 'brief.md'), serializeBrief(brief))
  await mkdir(join(root, 'uni', 'WS2026', 'algo'), { recursive: true })
  await writeFile(join(root, 'uni', ...L1.split('/')), 'pdf')
})
afterEach(() => rm(root, { recursive: true, force: true }))

const NOW = new Date('2026-12-11T10:00:00Z')
const COURSE = 'WS2026/algo'
const L1 = 'WS2026/algo/L1.pdf'
const scope = (over: Partial<Scope> = {}): Scope => ({ kind: 'cards', count: 4, difficulty: 'normal', only: [], weight: [], ...over })
const item = (question: string, topic: string, extra: object = {}) => ({ question, answer: 'a', reference: 'r', points: 10, topics: [topic], file: 'L1.pdf', page: 1, ...extra })

function setup(answer: (req: AiRequest) => string | null) {
  const calls: AiRequest[] = []
  const cards: { frontmatter: Record<string, unknown>; body: string }[] = []
  const env: StudyEnv = {
    dataRoot: root,
    ai: {
      async run(req) {
        calls.push(req)
        const output = answer(req)
        return output === null ? { ok: false, provider: 'claude', durationMs: 1 } : { ok: true, provider: 'claude', output, durationMs: 1 }
      },
    },
    now: () => NOW,
    pdfText: async () => ({ count: 0, texts: new Map() }),
    exams: async () => [],
    fallbackActive: () => false,
    splitPdf: async (abs) => ({ absPath: abs, cleanup: async () => {} }),
  }
  const store = {
    list: async () => cards,
    read: async () => null,
    write: async (f: { frontmatter: Record<string, unknown>; body: string }) => {
      cards.push(f)
      return f
    },
  }
  const p: PracticeEnv = { env, store: store as never, device: 'test' }
  return { p, env, calls, cards }
}

describe('practice generation', () => {
  it('never lets one topic take more than planned and skips repeats', async () => {
    const many = [1, 2, 3, 4, 5, 6].map((n) => item(`sorting ${n}`, 'tA'))
    const { p, cards, calls } = setup(() => JSON.stringify({ items: [...many, item('graphs 1', 'tB'), item('graphs 2', 'tB')] }))
    await generateCards(p, COURSE, scope({ weight: ['tA'] }))
    expect(cards.map((c) => (c.frontmatter['topics'] as string[])[0]).sort()).toEqual(['tA', 'tA', 'tB', 'tB'])
    expect(calls[0]?.task).toBe('umberto-practice')
    expect(calls[0]?.input[0]?.text).toContain('tB "Graphs": 2 items')
    cards.length = 2
    await generateCards(p, COURSE, scope()).catch(() => undefined)
    const questions = cards.map((c) => c.frontmatter['question'])
    expect(new Set(questions).size).toBe(questions.length)
  })

  it('keeps no own-question item when none was offered', async () => {
    const { p, cards } = setup(() => JSON.stringify({ items: [item('q1', 'tA', { own: true }), item('q2', 'tA')] }))
    await generateCards(p, COURSE, scope())
    expect(cards.map((c) => c.frontmatter['question'])).toEqual(['q2'])
  })

  it('makes starter cards once per lecture digest', async () => {
    const digest = ['---', `source: ${L1}`, 'hash: h1', 'pages: 3', 'mode: visual', `made: ${NOW.toISOString()}`, '---', '## Page 1', '', 'text', ''].join('\n')
    await writeFile(join(root, 'uni', 'study', 'WS2026', 'algo', 'digests', 'L1.md'), digest)
    const { p, calls } = setup(() => JSON.stringify({ items: [item('starter', 'tA')] }))
    await makeStarterCards(p, COURSE)
    await makeStarterCards(p, COURSE)
    expect(calls).toHaveLength(1)
  })
})

describe('grading', () => {
  it('keeps an answer ungraded when Claude is away, then grades it and records the result', async () => {
    let away = true
    const { p, env } = setup((req) => {
      if (req.task === 'umberto-practice') return JSON.stringify({ items: [item('q1', 'tA')] })
      return away ? null : JSON.stringify({ score: 4, right: 'r', missing: 'm', mistake: 'calculation' })
    })
    const quiz = await generateQuiz(p, COURSE, scope({ kind: 'quiz', count: 1 }))
    const grading = createGrading({ env })
    const first = await grading.answerQuiz(COURSE, quiz.id, quiz.items[0]!.id, 'my answer')
    expect(first.answers[0]?.grade).toBeUndefined()
    expect(await readEvidence(root, COURSE)).toEqual([])
    away = false
    const later = await grading.gradePending(COURSE, 'quiz', quiz.id)
    expect(later.answers[0]?.grade?.score).toBe(4)
    expect((await readEvidence(root, COURSE))[0]).toMatchObject({ topic: 'tA', kind: 'open', ok: false })
    expect((await readMistakes(root, COURSE))[0]?.type).toBe('calculation')
  })

  it('grades a finished mock with the Austrian scale, unanswered questions counting zero', async () => {
    const { p, env } = setup((req) =>
      req.task === 'umberto-practice'
        ? JSON.stringify({ items: [item('m1', 'tA', { points: 62 }), item('m2', 'tB', { points: 38 })] })
        : JSON.stringify({ score: 61.9, right: '', missing: '', mistake: null }),
    )
    const mock = await generateMock(p, COURSE, scope({ kind: 'mock', count: 0 }))
    expect(mock.format).toBe('Estimated from the slides')
    const grading = createGrading({ env })
    await grading.answerMock(COURSE, mock.id, mock.items[0]!.id, 'x', 60)
    const done = await grading.finishMock(COURSE, mock.id, 90)
    expect(done.result).toMatchObject({ percent: 61.9, grade: 4 })
    expect(done.result?.costliest).toContain('Graphs')
  })

  it('turns a teach verdict into evidence and hides the verdict line', async () => {
    const { env } = setup(() => 'Not quite, look again.\nVERDICT: reread L1.pdf p. 2')
    const grading = createGrading({ env })
    const t = await grading.startTeach(COURSE, 'tA')
    const next = await grading.teachTurn(COURSE, t.id, 'sorting is...')
    expect(next.outcome).toEqual({ ok: false, page: 2, file: L1 })
    expect(next.turns.at(-1)?.text).toBe('Not quite, look again.')
  })
})
