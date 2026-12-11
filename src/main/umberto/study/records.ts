/** Study records of a course (Umberto step 2): evidence, seen pages and Exam info. Each lives in its own file under `study/`. */
import { access, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { z } from 'zod'
import { parseFile, serializeFile } from '../../data/frontmatter'
import { readFileOrNull, writeFileAtomic } from '../../wiring/util'
import type { Evidence } from '../../../shared/umberto'
import { parseCourseId, kindOf, resolveInUni, UmbertoError } from '../paths'
import { checkUpload, freeName } from '../service'
import type { ExamInfo } from '../types'
import { evidencePathFor, examFilesDirFor, examInfoPathFor, seenPathFor } from './paths'

export type { ExamFile, ExamInfo } from '../types'

export const MAX_EVIDENCE = 5000

/** Writes per file never overlap: each runs after the previous one for the same path settled. */
const chains = new Map<string, Promise<unknown>>()
export function serialised<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve()
  const result = prev.then(fn, fn)
  const tail = result.catch(() => undefined)
  chains.set(key, tail)
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key)
  })
  return result
}

const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')

/** `<name>.corrupt-<YYYYMMDD-HHmmss>.<ext>` next to the file, with `-2`, `-3`, ... if that name is taken. */
export async function corruptPath(abs: string, now: Date): Promise<string> {
  const ext = extname(abs)
  const base = basename(abs).slice(0, basename(abs).length - ext.length)
  let name = `${base}.corrupt-${stamp(now)}${ext}`
  for (let n = 2; ; n++) {
    try {
      await access(join(dirname(abs), name))
      name = `${base}.corrupt-${stamp(now)}-${n}${ext}`
    } catch {
      return join(dirname(abs), name)
    }
  }
}

/** Writes a file atomically; an existing file that does not parse is first renamed aside, never overwritten. */
export async function writeKeepingCorrupt(abs: string, text: string, parses: (raw: string) => boolean, now: Date): Promise<void> {
  const existing = await readFileOrNull(abs)
  if (existing !== null && !parses(existing)) await rename(abs, await corruptPath(abs, now))
  await writeFileAtomic(abs, text)
}

// ---------- evidence ----------

const evidenceSchema = z.object({
  version: z.literal(1),
  items: z.array(z.object({ at: z.string(), topic: z.string(), kind: z.enum(['seen', 'open', 'teach', 'mock', 'card']), ok: z.boolean() })),
})

function parseEvidence(raw: string): Evidence[] | null {
  try {
    const r = evidenceSchema.safeParse(JSON.parse(raw))
    return r.success ? r.data.items : null
  } catch {
    return null
  }
}

export async function readEvidence(dataRoot: string, course: string): Promise<Evidence[]> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, evidencePathFor(course)))
  return raw === null ? [] : (parseEvidence(raw) ?? [])
}

/** Adds items to the course's evidence (the last 5000 are kept). A corrupt file is renamed aside and a fresh one started. */
export async function appendEvidence(dataRoot: string, course: string, items: Evidence[]): Promise<void> {
  const abs = resolveInUni(dataRoot, evidencePathFor(course))
  const checked = evidenceSchema.shape.items.parse(items)
  return serialised(abs, async () => {
    const raw = await readFileOrNull(abs)
    const current = raw === null ? [] : (parseEvidence(raw) ?? [])
    const next = [...current, ...checked].slice(-MAX_EVIDENCE)
    await writeKeepingCorrupt(abs, `${JSON.stringify({ version: 1, items: next }, null, 2)}\n`, (r) => parseEvidence(r) !== null, new Date())
  })
}

// ---------- seen pages ----------

const seenSchema = z.object({ version: z.literal(1), pages: z.record(z.string(), z.array(z.number().int().positive())) })

function parseSeen(raw: string): Record<string, number[]> | null {
  try {
    const r = seenSchema.safeParse(JSON.parse(raw))
    return r.success ? r.data.pages : null
  } catch {
    return null
  }
}

export async function readSeen(dataRoot: string, course: string): Promise<Record<string, number[]>> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, seenPathFor(course)))
  return raw === null ? {} : (parseSeen(raw) ?? {})
}

/** Remembers that a page of a PDF (path relative to `uni/`) was shown; the list per PDF stays sorted and unique. */
export async function markSeen(dataRoot: string, pdfRel: string, page: number): Promise<void> {
  const rel = pdfRel.replaceAll('\\', '/').replace(/^uni\//, '')
  const course = rel.split('/').slice(0, 2).join('/')
  parseCourseId(course)
  if (rel.split('/').length < 3) throw new UmbertoError('Invalid path')
  if (!Number.isInteger(page) || page < 1) throw new UmbertoError('Invalid page')
  const abs = resolveInUni(dataRoot, seenPathFor(course))
  return serialised(abs, async () => {
    const raw = await readFileOrNull(abs)
    const pages = raw === null ? {} : (parseSeen(raw) ?? {})
    const list = pages[rel] ?? []
    if (list.includes(page) && raw !== null && parseSeen(raw) !== null) return
    pages[rel] = [...new Set([...list, page])].sort((a, b) => a - b)
    await writeKeepingCorrupt(abs, `${JSON.stringify({ version: 1, pages }, null, 2)}\n`, (r) => parseSeen(r) !== null, new Date())
  })
}

// ---------- exam info ----------

interface ExamState {
  text: string
  updated: string | null
  oldExam: string[]
}

const examMetaSchema = z.object({ updated: z.string(), oldExam: z.array(z.string()) })

function parseExamFile(raw: string): ExamState | null {
  try {
    const file = parseFile(raw)
    const meta = examMetaSchema.parse(file.data)
    return { text: file.body, updated: meta.updated, oldExam: meta.oldExam }
  } catch {
    return null
  }
}

async function readExamState(dataRoot: string, course: string): Promise<ExamState> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, examInfoPathFor(course)))
  return (raw === null ? null : parseExamFile(raw)) ?? { text: '', updated: null, oldExam: [] }
}

/** The student's Exam info text (empty when none was saved); this is what the brief mirrors. */
export async function readExamText(dataRoot: string, course: string): Promise<string | null> {
  const raw = await readFileOrNull(resolveInUni(dataRoot, examInfoPathFor(course)))
  if (raw === null) return null
  return parseExamFile(raw)?.text ?? null
}

export async function readExamInfo(dataRoot: string, course: string): Promise<ExamInfo> {
  const state = await readExamState(dataRoot, course)
  const dirRel = examFilesDirFor(course)
  let names: string[] = []
  try {
    const entries = await readdir(resolveInUni(dataRoot, dirRel), { withFileTypes: true })
    names = entries.filter((e) => e.isFile() && !e.name.startsWith('.') && kindOf(e.name) !== 'other').map((e) => e.name)
  } catch {
    /* no folder yet */
  }
  const files = names.sort().map((name) => ({ name, path: `${dirRel}/${name}`, kind: kindOf(name), oldExam: state.oldExam.includes(name) }))
  return { text: state.text, updated: state.updated, files }
}

/** A bare file name: no separators, not `.` or `..`. */
function bareName(name: unknown): string {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new UmbertoError('Invalid file name')
  return name
}

/** Runs `fn` on the course's exam state under the per-file lock, then stores it with a fresh `updated` stamp. */
function editExam(dataRoot: string, course: string, now: () => Date, fn: (state: ExamState, dirAbs: string) => Promise<void>): Promise<ExamInfo> {
  const abs = resolveInUni(dataRoot, examInfoPathFor(course))
  const dirAbs = resolveInUni(dataRoot, examFilesDirFor(course))
  return serialised(abs, async () => {
    const state = await readExamState(dataRoot, course)
    await fn(state, dirAbs)
    const at = now()
    state.updated = at.toISOString()
    const text = serializeFile({ updated: state.updated, oldExam: state.oldExam }, state.text)
    await writeKeepingCorrupt(abs, text, (r) => parseExamFile(r) !== null, at)
    return readExamInfo(dataRoot, course)
  })
}

export async function saveExamInfoText(dataRoot: string, course: string, text: string, now: () => Date): Promise<ExamInfo> {
  return editExam(dataRoot, course, now, async (state) => {
    state.text = text
  })
}

export async function addExamFile(dataRoot: string, course: string, name: string, base64: string, now: () => Date): Promise<ExamInfo> {
  const upload = checkUpload(name, base64)
  return editExam(dataRoot, course, now, async (_state, dirAbs) => {
    await mkdir(dirAbs, { recursive: true })
    const stored = await freeName(dirAbs, upload.name)
    await writeFile(join(dirAbs, stored), upload.bytes, { flag: 'wx' })
  })
}

/** The absolute path of a file that `readExamInfo` lists (PDF, image or text, no dotfile); anything else is "not found". */
async function listedExamFile(dataRoot: string, course: string, name: string): Promise<string> {
  const file = bareName(name)
  const info = await readExamInfo(dataRoot, course)
  if (!info.files.some((f) => f.name === file)) throw new UmbertoError('File not found')
  return resolveInUni(dataRoot, `${examFilesDirFor(course)}/${file}`)
}

export async function setOldExam(dataRoot: string, course: string, name: string, oldExam: boolean, now: () => Date): Promise<ExamInfo> {
  const file = bareName(name)
  return editExam(dataRoot, course, now, async (state) => {
    await listedExamFile(dataRoot, course, file)
    const rest = state.oldExam.filter((n) => n !== file)
    state.oldExam = oldExam ? [...rest, file] : rest
  })
}

export async function removeExamFile(dataRoot: string, course: string, name: string, now: () => Date): Promise<ExamInfo> {
  const file = bareName(name)
  return editExam(dataRoot, course, now, async (state) => {
    await rm(await listedExamFile(dataRoot, course, file), { force: true })
    state.oldExam = state.oldExam.filter((n) => n !== file)
  })
}
