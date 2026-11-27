import { mkdir, readdir, readFile, rename, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { buildLinks, FILIPPO_MAX_NOTE_BYTES, isMarkdownPath, searchNotes, type FilippoEntry, type FilippoRoot } from '../../shared/filippo'
import { TRASH_DIR } from '../data/folders'
import { ProjectRegistry, REGISTRY_FILE } from '../projects/registry'
import type { Project } from '../projects/types'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../wiring/util'
import { cleanRelative, FilippoError, isEntryName, isIgnoredName, isRiskyToOpen, isTempName, lastSegment, resolveExisting, resolveNew } from './paths'
import { readTexts, walkNotes } from './walk'

const root = z.string().min(1).max(100)
const rootSchema = z.strictObject({ root })
const pathSchema = z.strictObject({ root, path: z.string().max(1000) })
const writeSchema = z.strictObject({ root, path: z.string().min(1).max(1000), text: z.string().max(FILIPPO_MAX_NOTE_BYTES) })
const createSchema = z.strictObject({ root, path: z.string().min(1).max(1000), dir: z.boolean().optional(), text: z.string().max(FILIPPO_MAX_NOTE_BYTES).optional() })
const renameSchema = z.strictObject({ root, from: z.string().min(1).max(1000), to: z.string().min(1).max(1000) })
const searchSchema = z.strictObject({ root, query: z.string().max(200) })

export const DATA_ROOT_ID = 'data'
const READABLE = /\.(md|txt)$/i

export interface FilippoDeps {
  handle: Handle
  dataRoot: string
  /** The Fabio registry. */
  projects: () => Promise<Project[]>
  /** `shell.openPath`: resolves to an error text or ''. */
  openPath: (path: string) => Promise<string>
  now?: () => Date
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  )

/** Fabio's registered projects, read from the data folder (the same file `projects:list` uses). */
export function listRegisteredProjects(dataRoot: string): Promise<Project[]> {
  const path = join(dataRoot, REGISTRY_FILE)
  return new ProjectRegistry({ read: () => readFileOrNull(path), write: () => Promise.reject(new Error('read only')), folderExists: () => Promise.resolve(true) }).list()
}

export function registerFilippo(deps: FilippoDeps): void {
  const { handle, dataRoot, now = () => new Date() } = deps

  async function roots(): Promise<FilippoRoot[]> {
    const data: FilippoRoot = { id: DATA_ROOT_ID, name: 'Data folder', kind: 'data', folder: dataRoot }
    const projects = (await deps.projects()).map((p): FilippoRoot => ({ id: p.id, name: p.name, kind: 'project', folder: p.folder }))
    return [data, ...projects]
  }
  async function rootOf(id: string): Promise<FilippoRoot> {
    const found = (await roots()).find((r) => r.id === id)
    if (!found) throw new FilippoError('Unknown folder')
    if (!(await stat(found.folder).then((s) => s.isDirectory(), () => false))) throw new FilippoError('The folder does not exist')
    return found
  }
  const entryOf = async (abs: string, path: string): Promise<FilippoEntry> => {
    const s = await stat(abs)
    return { name: lastSegment(path), path, dir: s.isDirectory(), size: s.isDirectory() ? 0 : s.size }
  }

  handle(CHANNELS.filippo.roots, () => roots())

  handle(CHANNELS.filippo.tree, async (payload) => {
    const { root: id, path } = parsePayload(CHANNELS.filippo.tree, pathSchema, payload)
    const r = await rootOf(id)
    const rel = cleanRelative(path)
    const dir = await resolveExisting(r.folder, rel)
    let names
    try {
      names = await readdir(dir, { withFileTypes: true })
    } catch {
      throw new FilippoError('Not a folder')
    }
    const out: FilippoEntry[] = []
    for (const e of names) {
      if (isIgnoredName(e.name) || isTempName(e.name)) continue
      if (!e.isDirectory() && !e.isFile()) continue
      const size = e.isFile() ? await stat(join(dir, e.name)).then((s) => s.size, () => 0) : 0
      out.push({ name: e.name, path: rel === '' ? e.name : `${rel}/${e.name}`, dir: e.isDirectory(), size })
    }
    return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
  })

  handle(CHANNELS.filippo.read, async (payload) => {
    const { root: id, path } = parsePayload(CHANNELS.filippo.read, pathSchema, payload)
    const r = await rootOf(id)
    if (!READABLE.test(path)) throw new FilippoError('Only Markdown and text files open here')
    const abs = await resolveExisting(r.folder, path)
    const s = await stat(abs)
    if (!s.isFile()) throw new FilippoError('Not a file')
    if (s.size > FILIPPO_MAX_NOTE_BYTES) throw new FilippoError('File is larger than 1 MB')
    return { text: await readFile(abs, 'utf8'), mtime: s.mtimeMs }
  })

  handle(CHANNELS.filippo.write, async (payload) => {
    const { root: id, path, text } = parsePayload(CHANNELS.filippo.write, writeSchema, payload)
    const r = await rootOf(id)
    if (!isMarkdownPath(path)) throw new FilippoError('Only Markdown files can be saved')
    const abs = await resolveExisting(r.folder, path)
    if (!(await stat(abs)).isFile()) throw new FilippoError('Not a file')
    await writeFileAtomic(abs, text)
    return { mtime: (await stat(abs)).mtimeMs }
  })

  handle(CHANNELS.filippo.create, async (payload) => {
    const { root: id, path, dir, text } = parsePayload(CHANNELS.filippo.create, createSchema, payload)
    const r = await rootOf(id)
    const rel = cleanRelative(path)
    if (!isEntryName(lastSegment(rel))) throw new FilippoError('That name is not allowed')
    if (dir !== true && !isMarkdownPath(rel)) throw new FilippoError('New files must end in .md')
    const abs = await resolveNew(r.folder, rel)
    if (await exists(abs)) throw new FilippoError('That name already exists')
    if (dir === true) await mkdir(abs)
    else await writeFileAtomic(abs, text ?? '')
    return entryOf(abs, rel)
  })

  handle(CHANNELS.filippo.rename, async (payload) => {
    const { root: id, from, to } = parsePayload(CHANNELS.filippo.rename, renameSchema, payload)
    const r = await rootOf(id)
    const src = cleanRelative(from)
    const dst = cleanRelative(to)
    if (!isEntryName(lastSegment(dst))) throw new FilippoError('That name is not allowed')
    const srcAbs = await resolveExisting(r.folder, src)
    const isDir = (await stat(srcAbs)).isDirectory()
    if (isDir && (dst === src || dst.startsWith(`${src}/`))) throw new FilippoError('A folder cannot move into itself')
    if (!isDir && isMarkdownPath(src) !== isMarkdownPath(dst)) throw new FilippoError('Markdown files keep the .md ending; other files cannot take it')
    const dstAbs = await resolveNew(r.folder, dst)
    if (await exists(dstAbs)) throw new FilippoError('That name already exists')
    await rename(srcAbs, dstAbs)
    return entryOf(dstAbs, dst)
  })

  handle(CHANNELS.filippo.delete, async (payload) => {
    const { root: id, path } = parsePayload(CHANNELS.filippo.delete, pathSchema, payload)
    const r = await rootOf(id)
    if (r.kind !== 'data') throw new FilippoError('Files in a project folder are not deleted from here')
    const rel = cleanRelative(path)
    if (rel === '') throw new FilippoError('Invalid path')
    const abs = await resolveExisting(r.folder, rel)
    // BR-11: nothing is erased; the data folder's trash keeps it recoverable.
    let dest = join(r.folder, TRASH_DIR, ...rel.split('/'))
    if (await exists(dest)) {
      const stamp = now().toISOString().replace(/[:.]/g, '-')
      const ext = extname(dest)
      dest = join(dirname(dest), `${basename(dest, ext)} (${stamp})${ext}`)
    }
    await mkdir(dirname(dest), { recursive: true })
    await rename(abs, dest)
    return { trashed: true }
  })

  handle(CHANNELS.filippo.links, async (payload) => {
    const { root: id } = parsePayload(CHANNELS.filippo.links, rootSchema, payload)
    const r = await rootOf(id)
    const { notes, truncated } = await walkNotes(r.folder)
    const texts = await readTexts(r.folder, notes)
    return buildLinks(notes, (p) => texts.get(p) ?? '', truncated)
  })

  handle(CHANNELS.filippo.search, async (payload) => {
    const { root: id, query } = parsePayload(CHANNELS.filippo.search, searchSchema, payload)
    const r = await rootOf(id)
    const q = query.trim().toLowerCase()
    if (q === '') return []
    const { notes } = await walkNotes(r.folder)
    // Names match without reading anything; only the rest is read for contents.
    const texts = await readTexts(r.folder, notes.filter((n) => !n.path.toLowerCase().includes(q)))
    return searchNotes(notes, (p) => texts.get(p) ?? '', query)
  })

  handle(CHANNELS.filippo.openExternal, async (payload) => {
    const { root: id, path } = parsePayload(CHANNELS.filippo.openExternal, pathSchema, payload)
    const r = await rootOf(id)
    if (isRiskyToOpen(path)) throw new FilippoError('This kind of file is not opened from here')
    const abs = await resolveExisting(r.folder, path)
    if ((await deps.openPath(abs)) !== '') throw new FilippoError('The system could not open the file')
  })
}
