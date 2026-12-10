import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiRequest, AiResult } from '../../../../src/main/ai/AiLayer'
import type { StudyEnv } from '../../../../src/main/umberto/study/digest'
import { serializeDigest, type Digest } from '../../../../src/main/umberto/study/digest-format'
import { appendTurn, readChat, writeChat, type ChatLog } from '../../../../src/main/umberto/study/chats'
import { chatPathFor, digestPathFor, lessonPathFor } from '../../../../src/main/umberto/study/paths'
import { registerStudy } from '../../../../src/main/umberto/study/service'
import { CHANNELS } from '../../../../src/shared/ipc/channels'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'study-svc-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const NOW = new Date('2026-12-10T10:00:00Z')
const PDF = 'WS2026/algo/l1.pdf'
const COURSE = 'WS2026/algo'

async function addFile(rel: string, content = 'pdf-bytes'): Promise<void> {
  const abs = join(root, 'uni', ...rel.split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, content)
}

async function addDigest(pdf: string, pages: number, mode: 'visual' | 'text' = 'visual', hash?: string): Promise<void> {
  const { createHash } = await import('node:crypto')
  const bytes = await readFile(join(root, 'uni', ...pdf.split('/')))
  const d: Digest = {
    source: pdf,
    hash: hash ?? createHash('sha256').update(bytes).digest('hex'),
    pages,
    mode,
    made: NOW.toISOString(),
    items: Array.from({ length: pages }, (_, i) => ({ page: i + 1, text: `digest text ${i + 1}`, formulas: [], figures: [], topics: [] })),
  }
  const abs = join(root, 'uni', ...digestPathFor(pdf).split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, serializeDigest(d))
}

function setup(opts: { pages?: number; ai?: (req: AiRequest) => AiResult; split?: StudyEnv['splitPdf']; fallback?: boolean } = {}) {
  const { pages = 25 } = opts
  const calls: AiRequest[] = []
  const staged: { from: number; to: number; cleaned: boolean }[] = []
  const prioritised: string[] = []
  const env: StudyEnv = {
    dataRoot: root,
    ai: {
      async run(req) {
        calls.push(req)
        return opts.ai ? opts.ai(req) : { ok: true, provider: 'claude', output: `answer ${calls.length}`, durationMs: 1 }
      },
    },
    now: () => NOW,
    pdfText: async (_p, wanted) => ({ count: pages, texts: new Map(wanted.map((n) => [n, `pdfjs text ${n}`])) }),
    exams: async () => [],
    fallbackActive: () => false,
    splitPdf:
      opts.split ??
      (async (abs, from, to) => {
        const s = { from, to, cleaned: false }
        staged.push(s)
        return { absPath: abs, cleanup: async () => void (s.cleaned = true) }
      }),
  }
  const handlers = new Map<string, (p: unknown) => unknown>()
  registerStudy({
    handle: ((c: string, fn: (p: unknown) => unknown) => void handlers.set(c, fn)) as never,
    env,
    queue: { prioritise: (p: string) => void prioritised.push(p), scan: async () => {}, pending: () => ['WS2026/algo/pending.pdf'] },
    aiStatus: () => ({ fallback: { active: opts.fallback ?? false } }),
    now: () => NOW,
  })
  const call = <T>(channel: string, payload?: unknown): Promise<T> => Promise.resolve(handlers.get(channel)?.(payload)) as Promise<T>
  return { call, calls, staged, prioritised }
}

const ask = (over: Record<string, unknown> = {}) => ({ path: PDF, page: 3, question: 'What is a heap?', depth: 'quick', ...over })
type AskResult = { answer: string; provider: string; model?: string; depth: string; digest: string }

describe('umberto:ask', () => {
  it('with no digest uses pdfjs page text, reports digest:missing and prioritises the file', async () => {
    await addFile(PDF)
    const { call, calls, prioritised } = setup()
    const res = await call<AskResult>(CHANNELS.umberto.ask, ask())
    expect(res).toMatchObject({ answer: 'answer 1', provider: 'claude', depth: 'quick', digest: 'missing' })
    expect(prioritised).toEqual([PDF])
    const text = calls[0]?.input.map((p) => p.text).join('\n') ?? ''
    expect(text).toContain('pdfjs text 3')
    expect(text).toContain('What is a heap?')
    expect(calls[0]?.task).toBe('umberto-ask')
  })

  it('uses the digest and does not prioritise when current', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    const { call, calls, prioritised } = setup()
    const res = await call<AskResult>(CHANNELS.umberto.ask, ask())
    expect(res.digest).toBe('current')
    expect(prioritised).toEqual([])
    expect(calls[0]?.input.map((p) => p.text).join('\n')).toContain('digest text 3')
  })

  it('stages the 10-page chunk of the page for deep and cleans it up', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    const { call, calls, staged } = setup()
    await call(CHANNELS.umberto.ask, ask({ depth: 'deep', page: 14 }))
    expect(staged.map((s) => [s.from, s.to, s.cleaned])).toEqual([[11, 20, true]])
    expect(calls[0]?.attachments?.[0]?.name).toBe('lecture-p11-20.pdf')
  })

  it('clips the last chunk to the page count', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    const { call, staged } = setup()
    await call(CHANNELS.umberto.ask, ask({ depth: 'deep', page: 23 }))
    expect(staged.map((s) => [s.from, s.to])).toEqual([[21, 25]])
  })

  it('does not stage for quick, and carries on with digests only when splitting is unavailable', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    const a = setup()
    await a.call(CHANNELS.umberto.ask, ask())
    expect(a.staged).toEqual([])
    const b = setup({ split: async () => Promise.reject(new Error('no split')) })
    const res = await b.call<AskResult>(CHANNELS.umberto.ask, ask({ depth: 'deep' }))
    expect(res.answer).toBe('answer 1')
    expect(b.calls[0]?.attachments).toBeUndefined()
  })

  it('appends both turns to the reader chat and summarises when needsSummary', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    let log: ChatLog = { summary: 'old', summarisedUntil: 0, turns: [] }
    for (let i = 0; i < 10; i++) log = appendTurn(log, { at: 't', role: i % 2 === 0 ? 'user' : 'assistant', text: `old turn ${i}` })
    await writeChat(root, chatPathFor(COURSE, 'reader'), log)
    const { call, calls } = setup({ ai: (req) => ({ ok: true, provider: 'claude', output: req.task === 'umberto-chat-summary' ? 'new summary' : 'the answer', durationMs: 1 }) })
    await call(CHANNELS.umberto.ask, ask())
    expect(calls.map((c) => c.task)).toEqual(['umberto-ask', 'umberto-chat-summary'])
    const summaryText = calls[1]?.input.map((p) => p.text).join('\n') ?? ''
    expect(summaryText).toContain('old turn 0')
    expect(summaryText).toContain('old')
    const saved = await readChat(root, chatPathFor(COURSE, 'reader'))
    expect(saved.turns).toHaveLength(12)
    expect(saved.turns[10]).toMatchObject({ role: 'user', text: 'What is a heap?', page: 3, file: PDF, depth: 'quick' })
    expect(saved.turns[11]).toMatchObject({ role: 'assistant', text: 'the answer', provider: 'claude' })
    expect(saved.summary).toBe('new summary')
    expect(saved.summarisedUntil).toBe(2)
    const turns = await call<{ text: string }[]>(CHANNELS.umberto.chat, { course: COURSE })
    expect(turns).toHaveLength(12)
  })

  it('keeps going when the summary call fails', async () => {
    await addFile(PDF)
    await addDigest(PDF, 25)
    let log: ChatLog = { summary: '', summarisedUntil: 0, turns: [] }
    for (let i = 0; i < 10; i++) log = appendTurn(log, { at: 't', role: 'user', text: `t${i}` })
    await writeChat(root, chatPathFor(COURSE, 'reader'), log)
    const { call } = setup({ ai: (req) => (req.task === 'umberto-chat-summary' ? { ok: false, provider: 'claude', durationMs: 1 } : { ok: true, provider: 'claude', output: 'fine', durationMs: 1 }) })
    const res = await call<AskResult>(CHANNELS.umberto.ask, ask())
    expect(res.answer).toBe('fine')
    const saved = await readChat(root, chatPathFor(COURSE, 'reader'))
    expect(saved.turns).toHaveLength(12)
    expect(saved.summarisedUntil).toBe(0)
  })

  it('a failed answer adds no turns', async () => {
    await addFile(PDF)
    const { call } = setup({ ai: () => ({ ok: false, provider: 'claude', durationMs: 1 }) })
    await expect(call(CHANNELS.umberto.ask, ask())).rejects.toThrow()
    expect((await readChat(root, chatPathFor(COURSE, 'reader'))).turns).toEqual([])
  })

  it('rejects a path outside uni/ without calling the AI', async () => {
    const { call, calls } = setup()
    await expect(call(CHANNELS.umberto.ask, ask({ path: '../x.pdf' }))).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('rejects a malformed payload', async () => {
    await addFile(PDF)
    const { call, calls } = setup()
    await expect(call(CHANNELS.umberto.ask, ask({ depth: 'huge' }))).rejects.toThrow()
    await expect(call(CHANNELS.umberto.ask, { ...ask(), extra: 1 })).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('umberto:lesson', () => {
  it('is stored and returned from disk unless regenerate', async () => {
    await addFile(PDF)
    await addDigest(PDF, 3)
    const { call, calls } = setup({ ai: (req) => ({ ok: true, provider: 'claude', output: `lesson ${req.task}`, durationMs: 1 }) })
    const first = await call<{ markdown: string; made: string; provider: string }>(CHANNELS.umberto.lesson, { path: PDF })
    expect(first).toMatchObject({ markdown: 'lesson umberto-lesson', made: NOW.toISOString(), provider: 'claude' })
    expect(calls).toHaveLength(1)
    expect(await readFile(join(root, 'uni', ...lessonPathFor(PDF).split('/')), 'utf8')).toContain('lesson umberto-lesson')
    const again = await call<{ markdown: string }>(CHANNELS.umberto.lesson, { path: PDF })
    expect(again.markdown).toBe('lesson umberto-lesson')
    expect(calls).toHaveLength(1)
    await call(CHANNELS.umberto.lesson, { path: PDF, regenerate: true })
    expect(calls).toHaveLength(2)
  })

  it('rejects a path outside uni/ without calling the AI', async () => {
    const { call, calls } = setup()
    await expect(call(CHANNELS.umberto.lesson, { path: '../x.pdf' })).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('umberto:study-status', () => {
  it('reports fallback and pending digests', async () => {
    const { call } = setup({ fallback: true })
    expect(await call(CHANNELS.umberto.studyStatus)).toEqual({ fallback: true, digesting: ['WS2026/algo/pending.pdf'] })
  })
})
