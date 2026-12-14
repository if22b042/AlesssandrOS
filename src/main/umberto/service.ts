import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { parsePayload, writeFileAtomic, type Handle } from '../wiring/util'
import { listCourseFiles, listCourses } from './courses'
import { newNoteId, parseNotes, serializeNotes } from './notes'
import { kindOf, MAX_FILE_BYTES, notesPathFor, parseCourseId, resolveExistingInUni, resolveInUni, safeUploadName, UmbertoError, uniRoot } from './paths'
import { StateStore, validPosition } from './store'
import type { PdfNote, PdfPosition } from './types'

export const MAX_READ_BYTES = 250 * 1024 * 1024
export const MAX_NOTE_CHARS = 20000

const pathSchema = z.strictObject({ path: z.string().min(1).max(500) })
const courseSchema = z.strictObject({ course: z.string().min(1).max(200) })
const addSchema = z.strictObject({ course: z.string().min(1).max(200), name: z.string().min(1).max(300), base64: z.string().max(Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8) })
const positionSchema = z.strictObject({ path: z.string().min(1).max(500), page: z.number().optional(), zoom: z.number().optional() })
const noteSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
  page: z.number().int().min(1).max(100000),
  quote: z.string().max(MAX_NOTE_CHARS).optional(),
  body: z.string().max(MAX_NOTE_CHARS),
})
const noteSaveSchema = z.strictObject({ path: z.string().min(1).max(500), note: noteSchema })
const noteDeleteSchema = z.strictObject({ path: z.string().min(1).max(500), id: z.string().min(1).max(40) })

export interface UmbertoDeps {
  handle: Handle
  dataRoot: string
  /** Opens a file with the system's default app (`shell.openPath`); resolves to an error text or ''. */
  openPath: (path: string) => Promise<string>
  now?: () => Date
}

/** Checks name, type and size of an upload and returns the stored name and the bytes. */
export function checkUpload(name: unknown, base64: string): { name: string; bytes: Buffer } {
  const safe = safeUploadName(name)
  const kind = kindOf(safe)
  const isZip = extname(safe).toLowerCase() === '.zip'
  if (kind === 'other' && !isZip) throw new UmbertoError('Only PDF, image, text and zip files can be added')
  const approx = Math.floor((base64.length * 3) / 4)
  if (approx > MAX_FILE_BYTES + 3) throw new UmbertoError('File is larger than 100 MB')
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length > MAX_FILE_BYTES) throw new UmbertoError('File is larger than 100 MB')
  if (bytes.length === 0) throw new UmbertoError('File is empty')
  if (kind === 'pdf' && bytes.subarray(0, 1024).indexOf('%PDF') === -1) throw new UmbertoError('This file is not a PDF')
  if (isZip && bytes.subarray(0, 4).toString('latin1') !== 'PK\x03\x04' && bytes.subarray(0, 4).toString('latin1') !== 'PK\x05\x06') {
    throw new UmbertoError('This file is not a zip archive')
  }
  return { name: safe, bytes }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

export async function freeName(dir: string, name: string): Promise<string> {
  if (!(await exists(join(dir, name)))) return name
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem} (${n})${ext}`
    if (!(await exists(join(dir, candidate)))) return candidate
  }
  throw new UmbertoError('Too many files with that name')
}

export function registerUmberto(deps: UmbertoDeps): void {
  const { handle, dataRoot, now = () => new Date() } = deps
  const state = new StateStore(uniRoot(dataRoot))
  let notesChain: Promise<unknown> = Promise.resolve()

  const readNotes = async (pdfPath: string): Promise<PdfNote[]> => {
    try {
      return parseNotes(await readFile(resolveInUni(dataRoot, notesPathFor(pdfPath)), 'utf8'))
    } catch (e) {
      if (e instanceof UmbertoError) throw e
      return []
    }
  }

  /** Serialises note edits per process so two quick saves cannot overwrite each other. */
  const editNotes = (pdfPath: string, fn: (notes: PdfNote[]) => PdfNote[]): Promise<PdfNote[]> => {
    const run = async (): Promise<PdfNote[]> => {
      const next = fn(await readNotes(pdfPath))
      const target = resolveInUni(dataRoot, notesPathFor(pdfPath))
      if (next.length === 0) await rm(target, { force: true })
      else await writeFileAtomic(target, serializeNotes(pdfPath.replace(/^uni\//, ''), next))
      return next
    }
    const result = notesChain.then(run, run)
    notesChain = result.catch(() => undefined)
    return result
  }

  async function pdfPathOf(payloadPath: string): Promise<string> {
    const abs = await resolveExistingInUni(dataRoot, payloadPath)
    if (kindOf(abs) !== 'pdf') throw new UmbertoError('Not a PDF')
    return payloadPath.replaceAll('\\', '/').replace(/^uni\//, '')
  }

  handle(CHANNELS.umberto.courses, async () => listCourses(dataRoot, await state.read(), now()))

  handle(CHANNELS.umberto.files, async (payload) => {
    const { course } = parsePayload(CHANNELS.umberto.files, courseSchema, payload)
    return listCourseFiles(dataRoot, course, await state.read(), now())
  })

  handle(CHANNELS.umberto.addFiles, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.addFiles, addSchema, payload)
    const { semester, name: courseName, collection } = parseCourseId(input.course)
    const { name, bytes } = checkUpload(input.name, input.base64)
    const dir = join(uniRoot(dataRoot), semester, courseName)
    if (!collection && !(await exists(dir))) throw new UmbertoError('Course not found')
    await mkdir(dir, { recursive: true })
    const stored = await freeName(dir, name)
    await writeFile(join(dir, stored), bytes, { flag: 'wx' })
    return { path: `${semester}/${courseName}/${stored}`, name: stored }
  })

  handle(CHANNELS.umberto.readFile, async (payload) => {
    const { path } = parsePayload(CHANNELS.umberto.readFile, pathSchema, payload)
    const abs = await resolveExistingInUni(dataRoot, path)
    const info = await stat(abs)
    if (!info.isFile()) throw new UmbertoError('File not found')
    if (info.size > MAX_READ_BYTES) throw new UmbertoError('File is too large to open')
    const bytes = await readFile(abs)
    const rel = path.replaceAll('\\', '/').replace(/^uni\//, '')
    await state.update((s) => {
      s.seen[rel] = info.mtimeMs
    })
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  })

  handle(CHANNELS.umberto.openExternal, async (payload) => {
    const { path } = parsePayload(CHANNELS.umberto.openExternal, pathSchema, payload)
    const abs = await resolveExistingInUni(dataRoot, path)
    const rel = path.replaceAll('\\', '/').replace(/^uni\//, '')
    const info = await stat(abs)
    await state.update((s) => {
      s.seen[rel] = info.mtimeMs
    })
    const error = await deps.openPath(abs)
    if (error !== '') throw new UmbertoError('Could not open the file')
  })

  handle(CHANNELS.umberto.openFolder, async (payload) => {
    const { course } = parsePayload(CHANNELS.umberto.openFolder, courseSchema, payload)
    const { semester, name } = parseCourseId(course)
    const dir = join(uniRoot(dataRoot), semester, name)
    if (!(await exists(dir))) throw new UmbertoError('Folder not found')
    if ((await deps.openPath(dir)) !== '') throw new UmbertoError('Could not open the folder')
  })

  handle(CHANNELS.umberto.position, async (payload): Promise<PdfPosition> => {
    const { path, page, zoom } = parsePayload(CHANNELS.umberto.position, positionSchema, payload)
    const rel = await pdfPathOf(path)
    if (page === undefined) return (await state.read()).positions[rel] ?? { page: 1 }
    const position = validPosition(page, zoom)
    return state.update((s) => {
      s.positions[rel] = position
      s.lastOpened = { path: rel, page: position.page }
      return position
    })
  })

  handle(CHANNELS.umberto.notes, async (payload) => {
    const { path } = parsePayload(CHANNELS.umberto.notes, pathSchema, payload)
    return readNotes(await pdfPathOf(path))
  })

  handle(CHANNELS.umberto.noteSave, async (payload) => {
    const { path, note } = parsePayload(CHANNELS.umberto.noteSave, noteSaveSchema, payload)
    const pdf = await pdfPathOf(path)
    const clean: PdfNote = {
      id: note.id ?? newNoteId(),
      page: note.page,
      ...(note.quote !== undefined && note.quote.trim() !== '' ? { quote: note.quote } : {}),
      body: note.body,
    }
    return editNotes(pdf, (notes) => {
      const i = notes.findIndex((n) => n.id === clean.id)
      if (i === -1) return [...notes, clean]
      const next = [...notes]
      next[i] = clean
      return next
    })
  })

  handle(CHANNELS.umberto.noteDelete, async (payload) => {
    const { path, id } = parsePayload(CHANNELS.umberto.noteDelete, noteDeleteSchema, payload)
    const pdf = await pdfPathOf(path)
    return editNotes(pdf, (notes) => notes.filter((n) => n.id !== id))
  })

}
