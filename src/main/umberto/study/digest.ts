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
  exams: () => Promise<{ course: string; date: string; milestoneId?: string; title?: string }[]>
  /** Stages pages `from`..`to` (1-based, inclusive) of a PDF as a file of its own; Claude reads whole files only. */
  splitPdf: (absPath: string, from: number, to: number) => Promise<StagedPdf>
  /** True while Umberto tasks run on the OpenCode fallback (Claude credits out); text-only digests are redone only when false. */
  fallbackActive: () => boolean
  /** Whether `splitPdf` can digest a PDF of this many pages visually; default `pages <= 10` (what `wholeFileSplitter` handles). */
  canSplit?: (pages: number) => boolean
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
      retry: false,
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
    const res = await env.ai.run({ ...request, retry: false })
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
  if (count < 1) throw new Error('Digest failed: the PDF has no pages')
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
  return (await inspect(env, pdfPath)).status
}

async function inspect(env: StudyEnv, pdfPath: string): Promise<{ status: DigestStatus; pages: number }> {
  const abs = await resolveExistingInUni(env.dataRoot, pdfPath)
  let md: string
  try {
    md = await readFile(resolveInUni(env.dataRoot, digestPathFor(pdfPath)), 'utf8')
  } catch {
    return { status: 'missing', pages: 0 }
  }
  const digest = parseDigest(md)
  if (!digest) return { status: 'missing', pages: 0 }
  const pages = digest.pages
  if (digest.hash !== sha256(await readFile(abs))) return { status: 'stale', pages }
  return { status: digest.mode === 'text' ? 'text-only' : 'current', pages }
}

export interface DigestQueue {
  /** Digests this file next if it needs it (missing, stale, or redoable text-only), starting the worker if idle. */
  prioritise(pdfPath: string): void
  /** Digests every missing or stale PDF of the current semester (then text-only ones that can be redone), one at a time, nearest exam first. A scan asked for during a run triggers another pass. */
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

export function createDigestQueue(env: StudyEnv, opts: { onDone?: (pdfPath: string) => void } = {}): DigestQueue {
  const canSplit = env.canSplit ?? ((pages: number) => pages <= CHUNK_PAGES)
  /** Most recent `prioritise` first. Entries leave when the file was handled or is not eligible. */
  const prioritised: string[] = []
  /** Paths from `prioritise` not yet checked by the worker. */
  const incoming: string[] = []
  let todo: string[] = []
  const tier = new Map<string, number>()
  let worker: Promise<void> | null = null
  let full = false
  let examDates = new Map<string, string>()

  const courseOf = (pdf: string): string => pdf.split('/').slice(0, 2).join('/')
  const examOf = (pdf: string): string => examDates.get(courseOf(pdf)) ?? '9999-99-99'
  const rank = (pdf: string): number => {
    const i = prioritised.indexOf(pdf)
    return i < 0 ? prioritised.length : i
  }
  const order = (a: string, b: string): number =>
    rank(a) - rank(b) || (tier.get(a) ?? 0) - (tier.get(b) ?? 0) || examOf(a).localeCompare(examOf(b)) || a.localeCompare(b)

  /** 0: missing or stale; 1: text-only that can now be redone visually; null: nothing to do. */
  async function work0(pdf: string): Promise<number | null> {
    try {
      const { status, pages } = await inspect(env, pdf)
      if (status === 'missing' || status === 'stale') return 0
      if (status === 'text-only' && !env.fallbackActive() && canSplit(pages)) return 1
    } catch {
      /* unreadable or missing file: leave it */
    }
    return null
  }

  async function add(pdf: string): Promise<void> {
    if (todo.includes(pdf)) return
    const t = await work0(pdf)
    if (t === null) return
    tier.set(pdf, t)
    todo.push(pdf)
  }

  async function loadExams(): Promise<void> {
    examDates = new Map()
    const today = env.now().toISOString().slice(0, 10)
    let exams: { course: string; date: string }[] = []
    try {
      exams = await env.exams()
    } catch {
      /* no exam info: order by name */
    }
    for (const id of new Set(todo.map(courseOf))) {
      const name = id.split('/')[1] ?? ''
      for (const { course, date } of exams) {
        if (date < today) continue
        if (course.toLowerCase() !== id.toLowerCase() && course.toLowerCase() !== name.toLowerCase()) continue
        const cur = examDates.get(id)
        if (cur === undefined || date < cur) examDates.set(id, date)
      }
    }
  }

  async function run(): Promise<void> {
    for (;;) {
      let changed = false
      if (full) {
        full = false
        const before = todo.length
        for (const pdf of await semesterPdfs(env)) await add(pdf)
        changed ||= todo.length !== before
      }
      for (let p = incoming.shift(); p !== undefined; p = incoming.shift()) {
        const before = todo.length
        await add(p)
        if (todo.length === before && !todo.includes(p)) {
          const j = prioritised.indexOf(p)
          if (j >= 0) prioritised.splice(j, 1)
        }
        changed ||= todo.length !== before
      }
      if (changed) await loadExams()
      if (todo.length === 0) {
        if (full || incoming.length > 0) continue
        return
      }
      todo.sort(order)
      const next = todo[0] as string
      try {
        await makeDigest(env, next)
        try {
          opts.onDone?.(next)
        } catch {
          /* a failing listener never stops the queue */
        }
      } catch {
        /* calm: this file is tried again at the next scan; the others go on */
      }
      todo = todo.filter((p) => p !== next)
      const i = prioritised.indexOf(next)
      if (i >= 0) prioritised.splice(i, 1)
    }
  }

  const kick = (): Promise<void> => {
    worker ??= run().finally(() => {
      worker = null
      // A request that arrived between `run()` returning and this point would otherwise be lost.
      if (full || incoming.length > 0) void kick().catch(() => {})
    })
    return worker
  }

  return {
    prioritise(pdfPath) {
      const p = norm(pdfPath)
      const i = prioritised.indexOf(p)
      if (i >= 0) prioritised.splice(i, 1)
      prioritised.unshift(p)
      incoming.push(p)
      void kick().catch(() => {})
    },
    scan() {
      // A scan asked for during a run makes the run do one more pass, so files synced meanwhile are not missed.
      full = true
      return kick()
    },
    pending: () => [...todo],
  }
}
