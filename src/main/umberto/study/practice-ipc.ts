/** Umberto step 3 channels: the cards-and-quiz chat, quizzes, mocks and teach-back. */
import { z } from 'zod'
import { CHANNELS } from '../../../shared/ipc/channels'
import { parseScope, scopeLine, type Scope } from '../../../shared/umberto'
import { parsePayload, type Handle } from '../../wiring/util'
import { parseCourseId, UmbertoError } from '../paths'
import type { PracticeGoResult, PracticeList } from '../types'
import { appendTurn, readChat, writeChat } from './chats'
import { briefOrThrow, generateCards, generateMock, generateQuiz, scopeTopics, type PracticeEnv } from './generate'
import { createGrading, type GradeDeps } from './grade'
import { chatPathFor } from './paths'
import { listPractice, readPractice } from './practice-store'
import { coursePdfs } from './service'

const course = z.string().min(1).max(200)
const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
const elapsed = z.number().int().min(0).max(100_000)
const kind = z.enum(['cards', 'quiz', 'mock'])
const scopeSchema = z.strictObject({
  kind,
  count: z.number().int().min(0).max(30),
  difficulty: z.enum(['easy', 'normal', 'hard']),
  only: z.array(z.string()).max(200),
  weight: z.array(z.string()).max(200),
  lectureRefs: z.record(z.string(), z.array(z.number().int())).optional(),
})
const S = {
  course: z.strictObject({ course }),
  scope: z.strictObject({ course, text: z.string().trim().min(1).max(2000), kind: kind.optional(), only: z.array(z.string()).max(200).optional() }),
  go: z.strictObject({ course, scope: scopeSchema }),
  record: z.strictObject({ course, id }),
  answer: z.strictObject({ course, id, itemId: id, text: z.string().max(20_000) }),
  mockAnswer: z.strictObject({ course, id, itemId: id, text: z.string().max(20_000), elapsedSec: elapsed }),
  mockPause: z.strictObject({ course, id, elapsedSec: elapsed, paused: z.boolean() }),
  mockFinish: z.strictObject({ course, id, elapsedSec: elapsed }),
  pending: z.strictObject({ course, kind: z.enum(['quiz', 'mock']), id }),
  teachStart: z.strictObject({ course, topic: z.string().min(1).max(200) }),
  teachTurn: z.strictObject({ course, id, text: z.string().trim().min(1).max(20_000) }),
}

export type PracticeDeps = PracticeEnv & Omit<GradeDeps, 'env'> & { handle: Handle }

export function registerPractice(deps: PracticeDeps): void {
  const { handle, env } = deps
  const grading = createGrading(deps)
  const chains = new Map<string, Promise<unknown>>()
  const C = CHANNELS.umberto

  function say(courseId: string, role: 'user' | 'assistant', message: string): Promise<void> {
    const path = chatPathFor(courseId, 'practice')
    const next = (chains.get(courseId) ?? Promise.resolve()).then(async () => {
      const log = appendTurn(await readChat(env.dataRoot, path), { at: env.now().toISOString(), role, text: message })
      await writeChat(env.dataRoot, path, log, env.now)
    })
    chains.set(
      courseId,
      next.catch(() => undefined),
    )
    return next
  }

  /** Parses the payload and checks the course id before any path is built from it. */
  function read<T extends { course: string }>(channel: string, schema: z.ZodType<T>, payload: unknown): T {
    const input = parsePayload(channel, schema, payload)
    parseCourseId(input.course)
    return input
  }

  handle(C.practiceChat, async (p) => (await readChat(env.dataRoot, chatPathFor(read(C.practiceChat, S.course, p).course, 'practice'))).turns)
  handle(C.practiceScope, async (p) => {
    const input = read(C.practiceScope, S.scope, p)
    const topics = scopeTopics(await briefOrThrow(env, input.course))
    const lectures = (await coursePdfs(env, input.course)).map((f) => f.split('/').pop() ?? f)
    const parsed = parseScope(input.text, topics, lectures, input.kind)
    // Topics ticked in the picker win over topics guessed from the text.
    const picked = (input.only ?? []).filter((t) => topics.some((x) => x.id === t))
    const scope = picked.length > 0 ? { ...parsed, only: picked, weight: [] } : parsed
    await say(input.course, 'user', input.text)
    return { scope, line: scopeLine(scope, topics, lectures.length) }
  })
  handle(C.practiceGo, async (p): Promise<PracticeGoResult> => {
    const input = read(C.practiceGo, S.go, p)
    const scope = input.scope as Scope
    const known = new Set((await briefOrThrow(env, input.course)).topics.map((t) => t.id))
    if (![...scope.only, ...scope.weight].every((t) => known.has(t))) throw new UmbertoError('Unknown topic')
    const within = (hi: number): Scope => ({ ...scope, count: Math.min(hi, Math.max(1, scope.count)) })
    if (scope.kind === 'cards') {
      const made = await generateCards(deps, input.course, within(30))
      await say(input.course, 'assistant', `Made ${made.created} card${made.created === 1 ? '' : 's'}.${made.provider === 'opencode' ? ' (backup model)' : ''}`)
      return { kind: 'cards', ...made }
    }
    if (scope.kind === 'quiz') {
      const quiz = await generateQuiz(deps, input.course, within(15))
      await say(input.course, 'assistant', `A quiz with ${quiz.items.length} question${quiz.items.length === 1 ? '' : 's'} is ready.`)
      return { kind: 'quiz', quiz }
    }
    const mock = await generateMock(deps, input.course, scope)
    await say(input.course, 'assistant', `A mock exam with ${mock.items.length} questions is ready.`)
    return { kind: 'mock', mock }
  })
  handle(C.practiceList, async (p): Promise<PracticeList> => {
    const input = read(C.practiceList, S.course, p)
    const list = (k: 'quiz' | 'mock' | 'teach') => listPractice(env.dataRoot, input.course, k)
    return { quizzes: await list('quiz'), mocks: await list('mock'), teach: await list('teach') }
  })
  handle(C.quizGet, async (p) => {
    const i = read(C.quizGet, S.record, p)
    return readPractice(env.dataRoot, i.course, 'quiz', i.id)
  })
  handle(C.mockGet, async (p) => {
    const i = read(C.mockGet, S.record, p)
    return readPractice(env.dataRoot, i.course, 'mock', i.id)
  })
  handle(C.teachGet, async (p) => {
    const i = read(C.teachGet, S.record, p)
    return readPractice(env.dataRoot, i.course, 'teach', i.id)
  })
  handle(C.quizAnswer, async (p) => {
    const i = read(C.quizAnswer, S.answer, p)
    return grading.answerQuiz(i.course, i.id, i.itemId, i.text)
  })
  handle(C.mockAnswer, async (p) => {
    const i = read(C.mockAnswer, S.mockAnswer, p)
    return grading.answerMock(i.course, i.id, i.itemId, i.text, i.elapsedSec)
  })
  handle(C.mockPause, async (p) => {
    const i = read(C.mockPause, S.mockPause, p)
    return grading.pauseMock(i.course, i.id, i.elapsedSec, i.paused)
  })
  handle(C.mockFinish, async (p) => {
    const i = read(C.mockFinish, S.mockFinish, p)
    return grading.finishMock(i.course, i.id, i.elapsedSec)
  })
  handle(C.gradePending, async (p) => {
    const i = read(C.gradePending, S.pending, p)
    return grading.gradePending(i.course, i.kind, i.id)
  })
  handle(C.teachStart, async (p) => {
    const i = read(C.teachStart, S.teachStart, p)
    return grading.startTeach(i.course, i.topic)
  })
  handle(C.teachTurn, async (p) => {
    const i = read(C.teachTurn, S.teachTurn, p)
    return grading.teachTurn(i.course, i.id, i.text)
  })
}
