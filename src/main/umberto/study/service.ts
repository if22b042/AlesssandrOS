/** Umberto study channels: ask, lesson, reader chat and study status (step 1). */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { parseFile, serializeFile } from '../../data/frontmatter'
import { CHANNELS } from '../../../shared/ipc/channels'
import type { AiInputPart, AiRequest } from '../../ai/AiLayer'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../../wiring/util'
import { parseNotes } from '../notes'
import { kindOf, notesPathFor, parseCourseId, resolveExistingInUni, resolveInUni, UmbertoError, uniRoot } from '../paths'
import type { PdfNote } from '../types'
import { readBrief, serializeBrief, type Brief } from './brief'
import { appendTurn, historyForPrompt, needsSummary, readChat, writeChat, type ChatLog, type ChatTurn, type Depth } from './chats'
import { buildAskRequest, capText, wantsAttachment, type AskAttachment } from './context'
import { CHUNK_PAGES, digestStatus, type createDigestQueue, type DigestStatus, type StudyEnv } from './digest'
import { parseDigest, type Digest } from './digest-format'
import { chatPathFor, digestPathFor, lessonPathFor } from './paths'
import { CHAT_SUMMARY_INSTRUCTION, LESSON_INSTRUCTION } from './prompts'

const askSchema = z.strictObject({
  path: z.string().min(1).max(500),
  page: z.number().int().min(1).max(100000),
  selection: z.string().max(20000).optional(),
  question: z.string().trim().min(1).max(20000),
  depth: z.enum(['quick', 'normal', 'deep']),
})
const lessonSchema = z.strictObject({ path: z.string().min(1).max(500), regenerate: z.boolean().optional() })
const chatSchema = z.strictObject({ course: z.string().min(1).max(200) })

export interface StudyDeps {
  handle: Handle
  env: StudyEnv
  queue: ReturnType<typeof createDigestQueue>
  aiStatus: () => { fallback: { active: boolean } }
  now?: () => Date
  /** Adds weak topics and the mistake pattern to the brief before it is sent with a question. */
  overlay?: (course: string, brief: Brief) => Promise<Brief>
}

const pad = (n: number): string => String(n).padStart(2, '0')
const CALM_FAIL = 'Umberto could not answer right now'

/** The PDF path relative to `uni/` and its course id (first two path segments). */
async function pdfOf(env: StudyEnv, payloadPath: string): Promise<{ rel: string; abs: string; course: string }> {
  const abs = await resolveExistingInUni(env.dataRoot, payloadPath)
  if (kindOf(abs) !== 'pdf') throw new UmbertoError('Not a PDF')
  const rel = payloadPath.replaceAll('\\', '/').replace(/^uni\//, '')
  const course = rel.split('/').slice(0, 2).join('/')
  parseCourseId(course)
  return { rel, abs, course }
}

async function readNotes(env: StudyEnv, rel: string): Promise<PdfNote[]> {
  const text = await readFileOrNull(resolveInUni(env.dataRoot, notesPathFor(rel)))
  return text === null ? [] : parseNotes(text)
}

async function readDigestOf(env: StudyEnv, rel: string): Promise<Digest | null> {
  const text = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(rel)))
  return text === null ? null : parseDigest(text)
}

/** All lecture PDFs of a course (paths relative to `uni/`). */
export async function coursePdfs(env: StudyEnv, course: string): Promise<string[]> {
  const { semester, name } = parseCourseId(course)
  try {
    const entries = await readdir(join(uniRoot(env.dataRoot), semester, name), { withFileTypes: true })
    return entries
      .filter((e) => e.isFile() && !e.name.startsWith('.') && e.name.toLowerCase().endsWith('.pdf'))
      .map((e) => `${semester}/${name}/${e.name}`)
      .sort()
  } catch {
    return []
  }
}

/** Page text from pdfjs for pages `wanted` (all pages when undefined); empty on any failure. */
async function pageText(env: StudyEnv, rel: string, wanted?: number[]): Promise<{ count: number; texts: Map<number, string> }> {
  try {
    if (wanted) return await env.pdfText(rel, wanted)
    const { count } = await env.pdfText(rel, [])
    return await env.pdfText(rel, Array.from({ length: count }, (_, i) => i + 1))
  } catch {
    return { count: 0, texts: new Map() }
  }
}

function chunkOf(page: number, count: number): { from: number; to: number } {
  const from = Math.floor((page - 1) / CHUNK_PAGES) * CHUNK_PAGES + 1
  const last = count > 0 ? count : from + CHUNK_PAGES - 1
  return { from: Math.min(from, last), to: Math.min(from + CHUNK_PAGES - 1, last) }
}

export function registerStudy(deps: StudyDeps): void {
  const { handle, env, queue, aiStatus } = deps
  const now = deps.now ?? env.now
  const chatChains = new Map<string, Promise<unknown>>()

  async function briefFor(course: string): Promise<Brief | null> {
    const brief = await readBrief(env.dataRoot, course)
    if (!brief || !deps.overlay) return brief
    return deps.overlay(course, brief).catch(() => brief)
  }

  /** Serialises chat edits per course so two quick questions cannot overwrite each other. */
  function editChat<T>(course: string, fn: () => Promise<T>): Promise<T> {
    const prev = chatChains.get(course) ?? Promise.resolve()
    const result = prev.then(fn, fn)
    chatChains.set(course, result.catch(() => undefined))
    return result
  }

  /** Folds the turns before the last ten into the summary; on any failure the log is returned unchanged. */
  async function summarise(log: ChatLog): Promise<ChatLog> {
    const upTo = log.turns.length - 10
    const folded = log.turns.slice(log.summarisedUntil, upTo)
    const lines = folded.map((t) => `${t.role === 'user' ? 'Student' : 'Tutor'}: ${t.text}`).join('\n\n')
    const input: AiInputPart[] = [
      { source: 'instruction', text: CHAT_SUMMARY_INSTRUCTION },
      { source: 'uni-study', text: `Old summary:\n${log.summary === '' ? '(none)' : log.summary}\n\nTurns to fold in:\n\n${lines}` },
    ]
    try {
      const res = await env.ai.run({ task: 'umberto-chat-summary', input, retry: false })
      const out = res.output?.trim() ?? ''
      if (!res.ok || out === '') return log
      return { ...log, summary: out, summarisedUntil: upTo }
    } catch {
      return log
    }
  }

  async function stageAttachment(abs: string, page: number, count: number): Promise<{ attachment: AskAttachment; cleanup: () => Promise<void> } | null> {
    const { from, to } = chunkOf(page, count)
    try {
      const staged = await env.splitPdf(abs, from, to)
      return { attachment: { absPath: staged.absPath, name: `lecture-p${pad(from)}-${pad(to)}.pdf`, from, to }, cleanup: staged.cleanup }
    } catch {
      return null
    }
  }

  handle(CHANNELS.umberto.ask, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.ask, askSchema, payload)
    const { rel, abs, course } = await pdfOf(env, input.path)
    const { depth, page } = input
    const status = await digestStatus(env, rel)
    if (status !== 'current') queue.prioritise(rel)

    const digests = new Map<string, Digest>()
    if (depth === 'deep') {
      for (const pdf of await coursePdfs(env, course)) {
        const d = await readDigestOf(env, pdf)
        if (d) digests.set(pdf, d)
      }
    } else {
      const d = await readDigestOf(env, rel)
      if (d) digests.set(rel, d)
    }
    const current = digests.get(rel)

    let fallbackText: Map<number, string> | undefined
    let count = current?.pages ?? 0
    if (!current) {
      const wanted = depth === 'quick' ? [page - 1, page, page + 1].filter((n) => n >= 1) : undefined
      const got = await pageText(env, rel, wanted)
      fallbackText = got.texts
      count = got.count
    } else if (count < 1) count = (await pageText(env, rel, [])).count

    let staged: Awaited<ReturnType<typeof stageAttachment>> = null
    try {
      if (wantsAttachment(depth, current, page)) staged = await stageAttachment(abs, page, count)
      const req: AiRequest = buildAskRequest({
        depth,
        brief: await briefFor(course),
        digests,
        file: rel,
        page,
        ...(input.selection !== undefined ? { selection: input.selection } : {}),
        notes: await readNotes(env, rel),
        history: historyForPrompt(await readChat(env.dataRoot, chatPathFor(course, 'reader'))),
        question: input.question,
        ...(fallbackText ? { fallbackText } : {}),
        ...(staged ? { attachment: staged.attachment } : {}),
      })
      const res = await env.ai.run({ ...req, retry: false })
      const answer = res.output?.trim() ?? ''
      if (!res.ok || answer === '') throw new UmbertoError(CALM_FAIL)

      const at = now().toISOString()
      const userTurn: ChatTurn = { at, role: 'user', text: input.question, page, file: rel, depth }
      const aiTurn: ChatTurn = { at, role: 'assistant', text: answer, page, file: rel, depth, provider: res.provider }
      await editChat(course, async () => {
        const chatPath = chatPathFor(course, 'reader')
        let log = appendTurn(appendTurn(await readChat(env.dataRoot, chatPath), userTurn), aiTurn)
        if (needsSummary(log)) log = await summarise(log)
        await writeChat(env.dataRoot, chatPath, log, now)
      })
      return { answer, provider: res.provider, ...(res.model !== undefined ? { model: res.model } : {}), depth: depth as Depth, digest: status as DigestStatus }
    } finally {
      await staged?.cleanup().catch(() => {})
    }
  })

  handle(CHANNELS.umberto.lesson, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.lesson, lessonSchema, payload)
    const { rel, course } = await pdfOf(env, input.path)
    const target = resolveInUni(env.dataRoot, lessonPathFor(rel))
    if (input.regenerate !== true) {
      const stored = await readFileOrNull(target)
      if (stored !== null) {
        try {
          const file = parseFile(stored)
          const made = file.data.made
          const provider = file.data.provider
          if (typeof made === 'string' && typeof provider === 'string') return { markdown: file.body.trim(), made, provider }
        } catch {
          /* unreadable lesson: make a new one */
        }
      }
    }
    const status = await digestStatus(env, rel)
    if (status !== 'current') queue.prioritise(rel)
    const digest = await readDigestOf(env, rel)
    const brief = await readBrief(env.dataRoot, course)
    const notes = await readNotes(env, rel)
    const name = rel.split('/').pop() ?? rel
    const pages = digest
      ? digest.items.map((p) => `Page ${p.page}:\n${p.text}${p.formulas.length > 0 ? `\nFormulas: ${p.formulas.join('; ')}` : ''}${p.figures.length > 0 ? `\nFigures: ${p.figures.join('; ')}` : ''}`)
      : [...(await pageText(env, rel)).texts.entries()].sort((a, b) => a[0] - b[0]).map(([n, t]) => `Page ${n}:\n${t}`)
    const parts: AiInputPart[] = [{ source: 'instruction', text: LESSON_INSTRUCTION }]
    if (brief) parts.push({ source: 'course-material', text: `Subject brief:\n${serializeBrief(brief)}` })
    parts.push({ source: 'course-material', text: `Lecture ${name} (${rel}):\n\n${capText(pages.join('\n\n'))}` })
    if (notes.length > 0) parts.push({ source: 'uni-study', text: `The student's notes:\n\n${notes.map((n) => `Page ${n.page}: ${n.body}`).join('\n\n')}` })
    const res = await env.ai.run({ task: 'umberto-lesson', input: parts, retry: false })
    const markdown = res.output?.trim() ?? ''
    if (!res.ok || markdown === '') throw new UmbertoError('Umberto could not write the lesson right now')
    const made = now().toISOString()
    await writeFileAtomic(target, serializeFile({ made, provider: res.provider }, `${markdown}\n`))
    return { markdown, made, provider: res.provider }
  })

  handle(CHANNELS.umberto.chat, async (payload) => {
    const { course } = parsePayload(CHANNELS.umberto.chat, chatSchema, payload)
    return (await readChat(env.dataRoot, chatPathFor(course, 'reader'))).turns
  })

  handle(CHANNELS.umberto.studyScan, () => {
    void queue.scan().catch(() => console.error('[umberto] lecture scan failed'))
  })
  handle(CHANNELS.umberto.studyStatus, () => ({ fallback: aiStatus().fallback.active, digesting: queue.pending() }))
}
