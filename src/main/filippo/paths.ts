import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { FILIPPO_IGNORED } from '../../shared/filippo'

export class FilippoError extends Error {}

const OUTSIDE = 'Path is outside the folder'
const IGNORED = new Set<string>(FILIPPO_IGNORED)

export const isIgnoredName = (name: string): boolean => IGNORED.has(name.toLowerCase())
/** Temp files of atomic writes are not content. */
export const isTempName = (name: string): boolean => name.includes('.tmp-')

/**
 * Cleans a renderer-supplied relative path into `/`-separated segments: no absolute path, drive letter, `..`, `.`,
 * empty piece, NUL, or ignored folder (`.git`, `node_modules`, ...). '' is the root.
 */
export function cleanRelative(path: unknown): string {
  if (typeof path !== 'string' || path.includes('\0')) throw new FilippoError('Invalid path')
  if (path === '') return ''
  const rel = path.replaceAll('\\', '/')
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || isAbsolute(rel)) throw new FilippoError(OUTSIDE)
  const parts = rel.split('/')
  if (parts.some((p) => p === '..' || p === '' || p === '.')) throw new FilippoError(OUTSIDE)
  if (parts.some((p) => isIgnoredName(p) || isTempName(p))) throw new FilippoError('That folder is hidden')
  return parts.join('/')
}

const inside = (base: string, target: string): boolean => {
  const back = relative(base, target)
  return back === '' || (!back.startsWith('..') && !isAbsolute(back))
}

/** Lexical resolution inside `root` (absolute folder). */
export function resolveIn(root: string, path: unknown): string {
  const rel = cleanRelative(path)
  const base = resolve(root)
  const abs = rel === '' ? base : resolve(base, ...rel.split('/'))
  if (!inside(base, abs)) throw new FilippoError(OUTSIDE)
  return abs
}

/** Like `resolveIn` for something that exists; follows links so one inside the root cannot lead out of it. */
export async function resolveExisting(root: string, path: unknown): Promise<string> {
  const abs = resolveIn(root, path)
  let ok: boolean
  try {
    ok = inside(await realpath(root), await realpath(abs))
  } catch {
    throw new FilippoError('Not found')
  }
  if (!ok) throw new FilippoError(OUTSIDE)
  return abs
}

/** For something to be created: the parent must exist and really lie inside the root. */
export async function resolveNew(root: string, path: unknown): Promise<string> {
  const abs = resolveIn(root, path)
  if (cleanRelative(path) === '') throw new FilippoError('Invalid path')
  let ok: boolean
  try {
    ok = inside(await realpath(root), await realpath(dirname(abs)))
  } catch {
    throw new FilippoError('The folder does not exist')
  }
  if (!ok) throw new FilippoError(OUTSIDE)
  return abs
}

/** One file or folder name: no reserved characters, no trailing dot or space, not a device name. */
export function isEntryName(name: string): boolean {
  if (name.length === 0 || name.length > 120 || name === '.' || name === '..') return false
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name)) return false
  return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name) && !isIgnoredName(name) && !isTempName(name)
}

export const lastSegment = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

const RISKY_EXT = /\.(exe|bat|cmd|com|msi|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|lnk|scr|hta|reg|jar|dll|cpl|msc|appx|url)$/i
export const isRiskyToOpen = (name: string): boolean => RISKY_EXT.test(name)
