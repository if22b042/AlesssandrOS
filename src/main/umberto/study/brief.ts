/** Subject brief: the topic list of a course with stable ids, built by Claude from all lecture digests' topics (Umberto step 1). */
import { randomInt } from 'node:crypto'
import { access, readdir, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { parseFile, serializeFile } from '../../data/frontmatter'
import { readFileOrNull, writeFileAtomic } from '../../wiring/util'
import { parseCourseId, resolveInUni } from '../paths'
import type { StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { briefPathFor, studyDirFor } from './paths'
import { BRIEF_INSTRUCTION } from './prompts'
import { readExamText } from './records'

export interface Topic {
  id: string
  title: string
  summary: string
  /** `file` is the lecture PDF path relative to `uni/`. */
  pages: { file: string; pages: number[] }[]
}

export interface Brief {
  course: string
  made: string
  exam?: string
  /** Filled in step 2. */
  examInfo: string
  topics: Topic[]
  /** Old topic id -> the id it merged into (evidence logged against the old id still counts). */
  aliases: Record<string, string>
  connections: string
  weak: string[]
  mistakes: string
}

export interface TopicAnswer {
  id?: string
  from?: string[]
  title: string
  summary: string
  pages: Topic['pages']
}

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'
const newId = (): string => 't_' + Array.from({ length: 8 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('')

/**
 * Maps the new topic list onto the old one so ids stay stable: an answer item keeps its own old `id`, else takes the
 * first unused old id of `from`, else (new topic, or the second part of a split) gets a fresh id.
 * `merged` maps every old id that an item lists in `from` but that no item claimed to the id that item got.
 */
export function applyTopicMap(old: Topic[], answer: TopicAnswer[]): { topics: Topic[]; merged: Record<string, string> } {
  const known = new Set(old.map((t) => t.id))
  const used = new Set<string>()
  const claim = (id: string | undefined): string | undefined => {
    if (id === undefined || !known.has(id) || used.has(id)) return undefined
    used.add(id)
    return id
  }
  const topics = answer.map((a) => {
    let id = claim(a.id)
    for (const f of a.from ?? []) {
      if (id !== undefined) break
      id = claim(f)
    }
    if (id === undefined) {
      do id = newId()
      while (known.has(id) || used.has(id))
      used.add(id)
    }
    return { id, title: a.title, summary: a.summary, pages: a.pages }
  })
  const merged: Record<string, string> = {}
  answer.forEach((a, i) => {
    const id = topics[i]?.id
    if (id === undefined) return
    for (const f of a.from ?? []) if (known.has(f) && !used.has(f) && f !== id) merged[f] = id
  })
  return { topics, merged }
}

const topicSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  pages: z.array(z.object({ file: z.string(), pages: z.array(z.number().int().positive()) })),
})
const dataSchema = z.object({
  examInfo: z.string(),
  topics: z.array(topicSchema),
  aliases: z.record(z.string(), z.string()).default({}),
  connections: z.string(),
  weak: z.array(z.string()),
  mistakes: z.string(),
})
const metaSchema = z.object({ course: z.string(), made: z.string(), exam: z.string().optional() })

const FENCE = '\n```json\n'

/** Markdown with frontmatter (course, made, exam), a readable topic list, and the full structure as a fenced json block. */
export function serializeBrief(b: Brief): string {
  const { course, made, exam, ...data } = b
  const readable = [`# Brief: ${course}`, '', ...b.topics.map((t) => `- **${t.title}** (${t.id}): ${t.summary.replace(/\s*\n\s*/g, ' ')}`)]
  const body = `${readable.join('\n')}\n${FENCE}${JSON.stringify(data, null, 2)}\n\`\`\`\n`
  return serializeFile({ course, made, exam }, body)
}

/** Parses a brief file; null when the frontmatter or the json block is missing or invalid. */
export function parseBrief(md: string): Brief | null {
  try {
    const file = parseFile(md)
    const meta = metaSchema.parse(file.data)
    const start = file.body.lastIndexOf(FENCE)
    const end = file.body.lastIndexOf('\n```')
    if (start < 0 || end <= start) return null
    const data = dataSchema.parse(JSON.parse(file.body.slice(start + FENCE.length, end)))
    return { ...meta, ...data }
  } catch {
    return null
  }
}

export async function readBrief(dataRoot: string, courseId: string): Promise<Brief | null> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, briefPathFor(courseId)))
  return raw === null ? null : parseBrief(raw)
}

const answerSchema = z.object({
  id: z.string().optional(),
  from: z.array(z.string()).optional(),
  title: z.string().trim().min(1),
  summary: z.string().default(''),
  pages: z.array(z.object({ file: z.string(), pages: z.array(z.number().int().positive()) })).default([]),
})

/** The first JSON value in the text (fenced or not) that starts with `open` and parses; undefined if none. */
function firstJson(text: string, open: '[' | '{'): unknown {
  const close = open === '[' ? ']' : '}'
  for (let i = text.indexOf(open); i >= 0; i = text.indexOf(open, i + 1)) {
    let depth = 0
    let inString = false
    for (let j = i; j < text.length; j++) {
      const c = text[j]
      if (inString) {
        if (c === '\\') j++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === open) depth++
      else if (c === close && --depth === 0) {
        try {
          return JSON.parse(text.slice(i, j + 1)) as unknown
        } catch {
          /* not JSON: try the next opener */
        }
        break
      }
    }
  }
  return undefined
}

/** Answer: `{ topics, connections }` or a bare topics array. Valid items only; pages are limited to the known lecture files. */
function parseAnswer(text: string, files: Set<string>): { topics: TopicAnswer[]; connections?: string } {
  let items: unknown[] = []
  let connections: string | undefined
  const obj = firstJson(text, '{') as { topics?: unknown; connections?: unknown } | null | undefined
  if (obj && typeof obj === 'object' && Array.isArray(obj.topics)) {
    items = obj.topics
    if (typeof obj.connections === 'string' && obj.connections.trim() !== '') connections = obj.connections.trim()
  } else {
    const arr = firstJson(text, '[')
    if (Array.isArray(arr)) items = arr
  }
  const topics: TopicAnswer[] = []
  for (const item of items) {
    const r = answerSchema.safeParse(item)
    if (!r.success) continue
    topics.push({ ...r.data, pages: r.data.pages.filter((p) => files.has(p.file) && p.pages.length > 0) })
  }
  return { topics, connections }
}

/** Nearest exam today or later for the course (`course` of an exam is a course id or its folder name). */
async function nearestExam(env: StudyEnv, courseId: string): Promise<string | undefined> {
  const name = courseId.split('/')[1] ?? ''
  const today = env.now().toISOString().slice(0, 10)
  let exams: { course: string; date: string }[]
  try {
    exams = await env.exams()
  } catch {
    return undefined
  }
  let best: string | undefined
  for (const { course, date } of exams) {
    if (date < today) continue
    if (course.toLowerCase() !== courseId.toLowerCase() && course.toLowerCase() !== name.toLowerCase()) continue
    if (best === undefined || date < best) best = date
  }
  return best
}

interface Lecture {
  file: string
  lines: string[]
}

/** The topics of every digest of the course, one line per page that has topics. Page text is never read out. */
async function lectures(env: StudyEnv, courseId: string): Promise<Lecture[]> {
  const dir = resolveInUni(env.dataRoot, [studyDirFor(courseId), 'digests'].join('/'))
  let names: string[]
  try {
    names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.md')).sort()
  } catch {
    return []
  }
  const out: Lecture[] = []
  for (const name of names) {
    const md = await readFileOrNull(resolveInUni(env.dataRoot, [studyDirFor(courseId), 'digests', name].join('/')))
    const digest = md === null ? null : parseDigest(md)
    if (!digest) continue
    const lines = digest.items.filter((p) => p.topics.length > 0).map((p) => `p.${p.page}: ${p.topics.join(', ')}`)
    out.push({ file: digest.source, lines })
  }
  return out
}

const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')

/** `brief.corrupt-<YYYYMMDD-HHmmss>.md` next to the file, with `-2`, `-3`, ... if that name is taken. */
async function corruptPath(abs: string, now: Date): Promise<string> {
  const base = basename(abs).replace(/\.md$/, '')
  let name = `${base}.corrupt-${stamp(now)}.md`
  for (let n = 2; ; n++) {
    try {
      await access(join(dirname(abs), name))
      name = `${base}.corrupt-${stamp(now)}-${n}.md`
    } catch {
      return join(dirname(abs), name)
    }
  }
}

const emptyBrief = (course: string, made: string): Brief => ({ course, made, examInfo: '', topics: [], aliases: {}, connections: '', weak: [], mistakes: '' })

/**
 * Rebuilds the topic list from all lecture digests of the course (one `umberto-brief` call) and stores `brief.md`.
 * If the AI fails or answers nothing usable the old brief stays as it is and is returned.
 */
export async function updateBrief(env: StudyEnv, courseId: string): Promise<Brief> {
  parseCourseId(courseId)
  const old = await readBrief(env.dataRoot, courseId)
  const made = env.now().toISOString()
  const base = old ?? emptyBrief(courseId, made)
  const lecs = await lectures(env, courseId)
  if (lecs.length === 0) return base
  const exam = await nearestExam(env, courseId)

  const lectureText = lecs.map((l) => [`Lecture file: ${l.file}`, ...l.lines].join('\n')).join('\n\n')
  const oldText = base.topics.length === 0 ? '(none yet)' : base.topics.map((t) => `${t.id} | ${t.title} | ${t.summary.replace(/\s*\n\s*/g, ' ')}`).join('\n')
  const res = await env.ai.run({
    task: 'umberto-brief',
    retry: false,
    input: [
      { source: 'instruction', text: BRIEF_INSTRUCTION },
      { source: 'uni-study', text: `Lectures and their topics per page:\n\n${lectureText}\n\nOld topic list (id | title | summary):\n${oldText}` },
    ],
  })
  if (!res.ok) return base
  const answer = parseAnswer(res.output ?? '', new Set(lecs.map((l) => l.file)))
  if (answer.topics.length === 0) return base

  const mapped = applyTopicMap(base.topics, answer.topics)
  const examText = await readExamText(env.dataRoot, courseId)
  const next: Brief = {
    ...base,
    made,
    topics: mapped.topics,
    aliases: { ...base.aliases, ...mapped.merged },
    connections: answer.connections ?? base.connections,
    // A mirror of exam-info.md (its own file), refreshed here; the brief is never the place the text is saved.
    examInfo: examText ?? base.examInfo,
  }
  if (exam === undefined) delete next.exam
  else next.exam = exam
  const abs = resolveInUni(env.dataRoot, briefPathFor(courseId))
  const existing = await readFileOrNull(abs)
  // A file that exists but does not parse may hold weak/mistakes/examInfo: keep it aside, never overwrite it.
  if (existing !== null && parseBrief(existing) === null) await rename(abs, await corruptPath(abs, env.now()))
  await writeFileAtomic(abs, serializeBrief(next))
  return next
}

export interface BriefUpdaterOptions {
  delayMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** Called after each finished update with the course and its brief, inside the course's chain (runs never overlap); errors (sync or async) are swallowed. */
  onUpdated?: (course: string, brief: Brief) => void | Promise<void>
}

/** Updates a course's brief once its digests have been quiet for `delayMs` (default 2 minutes). Failures are swallowed. */
export function createBriefUpdater(env: StudyEnv, opts: BriefUpdaterOptions = {}): { digestDone(pdfPath: string): void; dispose(): void } {
  const delay = opts.delayMs ?? 120_000
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as NodeJS.Timeout))
  const timers = new Map<string, unknown>()
  /** Runs per course never overlap. */
  const running = new Map<string, Promise<unknown>>()

  return {
    dispose() {
      for (const h of timers.values()) clearTimer(h)
      timers.clear()
    },
    digestDone(pdfPath) {
      const course = pdfPath.replaceAll('\\', '/').split('/').slice(0, 2).join('/')
      const pending = timers.get(course)
      if (pending !== undefined) clearTimer(pending)
      timers.set(
        course,
        setTimer(() => {
          timers.delete(course)
          const prev = running.get(course) ?? Promise.resolve()
          const run = prev
            .then(async () => {
              const brief = await updateBrief(env, course)
              try {
                await opts.onUpdated?.(course, brief)
              } catch {
                /* a hook never breaks the updater */
              }
            })
            .catch(() => undefined)
          running.set(course, run)
          void run.finally(() => {
            if (running.get(course) === run) running.delete(course)
          })
        }, delay),
      )
    },
  }
}
