/** Lecture digests: Claude reads each lecture PDF in chunks of at most 10 pages and writes a page-by-page digest (Umberto step 1). */
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AiLayer, AiRequest } from '../../ai/AiLayer'
import { semesterOf } from '../../moodle/sync'
import type { PlansEnv } from '../../plans/env'
import { writeFileAtomic } from '../../wiring/util'
import { readManifest } from '../courses'
import { isFolderName, resolveExistingInUni, resolveInUni, uniRoot } from '../paths'
import { parseChunkAnswer, parseDigest, serializeDigest, type Digest, type DigestPage } from './digest-format'
import { digestPathFor } from './paths'
import { DIGEST_INSTRUCTION, DIGEST_TEXT_NOTE } from './prompts'

export const CHUNK_PAGES = 10
const NO_CONTENT = '(no readable content)'

export interface StagedPdf {
  absPath: string
  cleanup(): Promise<void>
}

export interface StudyEnv {
  dataRoot: string
  ai: Pick<AiLayer, 'run'>
  now: () => Date
  pdfText: PlansEnv['pdfText']
  /** Exam dates per course (`course` is a course id `WS2026/name` or its folder name; `date` is `YYYY-MM-DD`). */
  exams: () => Promise<{ course: string; date: string }[]>
  /** Stages pages `from`..`to` (1-based, inclusive) of a PDF as a file of its own; Claude reads whole files only. */
  splitPdf: (absPath: string, from: number, to: number) => Promise<StagedPdf>
}

/** Thrown by a splitter that cannot produce a partial PDF; the digest is then made from page text. */
export class SplitUnavailableError extends Error {}

/**
 * Production default until a PDF library is available: a PDF of at most one chunk is used as it is,
 * a longer one cannot be split, so it is digested in text mode.
 */
export function wholeFileSplitter(pageCount: number): StudyEnv['splitPdf'] {
  return async (absPath, from, to) => {
    if (pageCount > CHUNK_PAGES || from !== 1 || to < pageCount) throw new SplitUnavailableError('PDF splitting is not available')
    return { absPath, cleanup: async () => {} }
  }
}

const pad = (n: number): string => String(n).padStart(2, '0')

function chunksOf(count: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (let from = 1; from <= count; from += CHUNK_PAGES) out.push({ from, to: Math.min(from + CHUNK_PAGES - 1, count) })
  return out
}

/** Pages of an answer for `from..to`; a page the answer skipped is marked, never invented. */
function pagesOf(output: string | undefined, from: number, to: number): DigestPage[] {
  const got = new Map(parseChunkAnswer(output ?? '', from, to).map((p) => [p.page, p]))
  if (got.size === 0) throw new Error('Digest failed: no pages came back')
  const out: DigestPage[] = []
  for (let page = from; page <= to; page++) out.push(got.get(page) ?? { page, text: '(page missing from the answer)', formulas: [], figures: [], topics: [] })
  return out
}

const blankPage = (page: number): DigestPage => ({ page, text: NO_CONTENT, formulas: [], figures: [], topics: [] })

async function textChunk(env: StudyEnv, pdfPath: string, from: number, to: number): Promise<DigestPage[]> {
  const wanted = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const { texts } = await env.pdfText(pdfPath, wanted)
  const readable = wanted.filter((n) => (texts.get(n) ?? '').trim() !== '')
  const answered = new Map<number, DigestPage>()
  if (readable.length > 0) {
    const material = readable.map((n) => `Page ${n}:\n${(texts.get(n) ?? '').trim()}`).join('\n\n')
    const res = await env.ai.run({
      task: 'umberto-digest',
      input: [
        { source: 'instruction', text: `${DIGEST_INSTRUCTION}\n\n${DIGEST_TEXT_NOTE}` },
        { source: 'course-material', text: material },
      ],
    })
    if (!res.ok) throw new Error('Digest failed: the AI call did not succeed')
    for (const p of parseChunkAnswer(res.output ?? '', from, to)) answered.set(p.page, p)
    if (answered.size === 0) throw new Error('Digest failed: no pages came back')
  }
  // A page without text layer is never sent and never invented: it is `(no readable content)`.
  return wanted.map((n) => (readable.includes(n) ? (answered.get(n) ?? { ...blankPage(n), text: '(page missing from the answer)' }) : blankPage(n)))
}

/** Claude reads the staged chunk as a PDF. Returns null when the answer did not come from Claude (limit hit). */
async function visualChunk(env: StudyEnv, abs: string, total: number, from: number, to: number): Promise<DigestPage[] | null> {
  const staged = await env.splitPdf(abs, from, to)
  try {
    const request: AiRequest = {
      task: 'umberto-digest',
      input: [
        { source: 'instruction', text: DIGEST_INSTRUCTION },
        { source: 'course-material', text: `File: lecture-p${pad(from)}-${pad(to)}.pdf. It holds pages ${from}-${to} of ${total} of the lecture; number its pages ${from} to ${to}.` },
      ],
      attachments: [{ absPath: staged.absPath, name: `lecture-p${pad(from)}-${pad(to)}.pdf` }],
    }
    const res = await env.ai.run(request)
    if (!res.ok) throw new Error('Digest failed: the AI call did not succeed')
    // The OpenCode fallback works from text only: its answer is not a visual digest.
    if (res.provider !== 'claude') return null
    return pagesOf(res.output, from, to)
  } finally {
    await staged.cleanup()
  }
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** Makes (and stores) the digest of one lecture PDF (`pdfPath` relative to `uni/`). */
export async function makeDigest(env: StudyEnv, pdfPath: string): Promise<Digest> {
  const abs = await resolveExistingInUni(env.dataRoot, pdfPath)
  const target = resolveInUni(env.dataRoot, digestPathFor(pdfPath))
  const hash = sha256(await readFile(abs))
  const { count } = await env.pdfText(pdfPath, [])
  const items: DigestPage[] = []
  let textMode = false
  for (const { from, to } of chunksOf(count)) {
    let pages: DigestPage[] | null = null
    if (!textMode) {
      try {
        pages = await visualChunk(env, abs, count, from, to)
      } catch (e) {
        if (!(e instanceof SplitUnavailableError)) throw e
      }
      if (pages === null) textMode = true
    }
    items.push(...(pages ?? (await textChunk(env, pdfPath, from, to))))
  }
  const digest: Digest = { source: pdfPath, hash, pages: count, mode: textMode ? 'text' : 'visual', made: env.now().toISOString(), items }
  await writeFileAtomic(target, serializeDigest(digest))
  return digest
}

export type DigestStatus = 'current' | 'missing' | 'stale' | 'text-only'

export async function digestStatus(env: StudyEnv, pdfPath: string): Promise<DigestStatus> {
  const abs = await resolveExistingInUni(env.dataRoot, pdfPath)
  let md: string
  try {
    md = await readFile(resolveInUni(env.dataRoot, digestPathFor(pdfPath)), 'utf8')
  } catch {
    return 'missing'
  }
  const digest = parseDigest(md)
  if (!digest) return 'missing'
  if (digest.hash !== sha256(await readFile(abs))) return 'stale'
  return digest.mode === 'text' ? 'text-only' : 'current'
}

export interface DigestQueue {
  /** Puts a file at the front of the next picks (the user opened it). */
  prioritise(pdfPath: string): void
  /** Digests every missing or stale PDF of the current semester, one at a time, nearest exam first. */
  scan(): Promise<void>
  pending(): string[]
}

const norm = (p: string): string => p.replaceAll('\\', '/')

async function subdirs(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory() && isFolderName(e.name)).map((e) => e.name)
  } catch {
    return []
  }
}

/** PDFs of the current semester (`semesterOf(now)`), skipping files Moodle removed. */
async function semesterPdfs(env: StudyEnv): Promise<string[]> {
  const semester = semesterOf(env.now())
  const out: string[] = []
  for (const course of await subdirs(join(uniRoot(env.dataRoot), semester))) {
    const dir = join(uniRoot(env.dataRoot), semester, course)
    const manifest = await readManifest(dir)
    let names: string[]
    try {
      names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name)
    } catch {
      continue
    }
    for (const name of names.sort()) {
      if (name.startsWith('.') || !name.toLowerCase().endsWith('.pdf') || manifest.get(name)?.removed === true) continue
      out.push(`${semester}/${course}/${name}`)
    }
  }
  return out
}

export function createDigestQueue(env: StudyEnv): DigestQueue {
  const prioritised: string[] = []
  let todo: string[] = []
  let running: Promise<void> | null = null
  let examDates = new Map<string, string>()

  const courseOf = (pdf: string): string => pdf.split('/').slice(0, 2).join('/')
  const examOf = (pdf: string): string => examDates.get(courseOf(pdf)) ?? '9999-99-99'
  const rank = (pdf: string): number => {
    const i = prioritised.indexOf(pdf)
    return i < 0 ? prioritised.length : i
  }
  const order = (a: string, b: string): number => rank(a) - rank(b) || examOf(a).localeCompare(examOf(b)) || a.localeCompare(b)

  async function loadExams(): Promise<void> {
    examDates = new Map()
    const today = env.now().toISOString().slice(0, 10)
    let exams: { course: string; date: string }[] = []
    try {
      exams = await env.exams()
    } catch {
      /* no exam info: order by name */
    }
    const pdfs = new Set(todo.map(courseOf))
    for (const { course, date } of exams) {
      if (date < today) continue
      for (const id of pdfs) {
        const name = id.split('/')[1] ?? ''
        if (course.toLowerCase() !== id.toLowerCase() && course.toLowerCase() !== name.toLowerCase()) continue
        const cur = examDates.get(id)
        if (cur === undefined || date < cur) examDates.set(id, date)
      }
    }
  }

  async function run(): Promise<void> {
    const found = await semesterPdfs(env)
    todo = []
    for (const pdf of found) {
      try {
        const status = await digestStatus(env, pdf)
        if (status === 'missing' || status === 'stale') todo.push(pdf)
      } catch {
        /* unreadable file: leave it */
      }
    }
    await loadExams()
    while (todo.length > 0) {
      todo.sort(order)
      const next = todo[0] as string
      try {
        await makeDigest(env, next)
      } catch {
        /* calm: this file is tried again at the next scan; the others go on */
      }
      todo = todo.filter((p) => p !== next)
    }
  }

  return {
    prioritise(pdfPath) {
      const p = norm(pdfPath)
      const i = prioritised.indexOf(p)
      if (i >= 0) prioritised.splice(i, 1)
      prioritised.unshift(p)
    },
    scan() {
      running ??= run().finally(() => {
        running = null
      })
      return running
    },
    pending: () => [...todo],
  }
}
