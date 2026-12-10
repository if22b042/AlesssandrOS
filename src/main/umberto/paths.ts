import { realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { FileKind } from './types'

export const MAX_FILE_BYTES = 100 * 1024 * 1024

export class UmbertoError extends Error {}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const TEXT_EXT = new Set(['.txt', '.md'])

export function kindOf(name: string): FileKind {
  const ext = extname(name).toLowerCase()
  if (ext === '.pdf') return 'pdf'
  if (IMAGE_EXT.has(ext)) return 'image'
  if (TEXT_EXT.has(ext)) return 'text'
  return 'other'
}

/** `uni/` of the data folder. */
export const uniRoot = (dataRoot: string): string => join(dataRoot, 'uni')

const OUTSIDE = 'Path is outside the study folder'

/**
 * Turns a renderer-supplied path (relative to `uni/`, a leading `uni/` is tolerated) into an absolute path that
 * stays inside `uni/`: rejects absolute paths, drive letters, `..`, NUL and backslash tricks.
 */
export function resolveInUni(dataRoot: string, path: unknown): string {
  if (typeof path !== 'string' || path === '' || path.includes('\0')) throw new UmbertoError('Invalid path')
  let rel = path.replaceAll('\\', '/')
  if (rel.startsWith('uni/')) rel = rel.slice(4)
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || isAbsolute(rel)) throw new UmbertoError(OUTSIDE)
  const parts = rel.split('/')
  if (parts.some((p) => p === '..' || p === '' || p === '.')) throw new UmbertoError(OUTSIDE)
  const root = resolve(uniRoot(dataRoot))
  const abs = resolve(root, ...parts)
  const back = relative(root, abs)
  if (back === '' || back.startsWith('..') || isAbsolute(back)) throw new UmbertoError(OUTSIDE)
  return abs
}

/** Like `resolveInUni`, and also follows links so a link inside `uni/` cannot lead out of it. */
export async function resolveExistingInUni(dataRoot: string, path: unknown): Promise<string> {
  const abs = resolveInUni(dataRoot, path)
  let real: string
  let root: string
  try {
    real = await realpath(abs)
    root = await realpath(uniRoot(dataRoot))
  } catch {
    throw new UmbertoError('File not found')
  }
  const back = relative(root, real)
  if (back === '' || back.startsWith('..') || isAbsolute(back)) throw new UmbertoError(OUTSIDE)
  return real
}

export function isFolderName(name: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,79}$/u.test(name) && !name.endsWith('.') && !name.endsWith(' ')
}

/** Course id: `<semester>/<course>` or `collections/<name>`, one safe folder name each. */
export function parseCourseId(id: unknown): { semester: string; name: string; collection: boolean } {
  if (typeof id !== 'string') throw new UmbertoError('Invalid course')
  const parts = id.split('/')
  const [semester, name] = parts
  if (parts.length !== 2 || !semester || !name || !isFolderName(semester) || !isFolderName(name)) throw new UmbertoError('Invalid course')
  if (semester === 'notes' || semester === 'quiz' || semester === 'study') throw new UmbertoError('Invalid course')
  return { semester, name, collection: semester === 'collections' }
}

/** A file name to store: base name only, no path pieces, no reserved characters. */
export function safeUploadName(name: unknown): string {
  if (typeof name !== 'string') throw new UmbertoError('Invalid file name')
  const base = basename(name.replaceAll('\\', '/'))
  const cleaned = [...base]
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  if (cleaned === '' || cleaned.length > 200) throw new UmbertoError('Invalid file name')
  return cleaned
}

/** Notes file for a PDF: `notes/<semester>/<course>/<pdf-name>.md` (relative to `uni/`). */
export function notesPathFor(pdfPath: string): string {
  const parts = pdfPath.replaceAll('\\', '/').split('/')
  const file = parts.pop() ?? ''
  const stem = file.slice(0, file.length - extname(file).length) || file
  return ['notes', ...parts, `${stem}.md`].join('/')
}
