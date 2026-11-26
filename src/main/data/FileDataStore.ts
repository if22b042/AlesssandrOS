import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { watch as chokidarWatch, type FSWatcher } from 'chokidar'
import { ulid } from 'ulid'
import type { z } from 'zod'
import { ENTITY_SCHEMAS, type EntityFile, type EntityType } from '../../shared/types'
import type { DataChange, DataStore, ListFilter, NewEntityFile } from './DataStore'
import { parseFile, serializeFile } from './frontmatter'
import { ENTITY_TYPES, MAIN_DATE_FIELD, TRASH_DIR, TYPE_FOLDERS, checkEntityPath, isEntityType, slugify, typeForPath } from './folders'

export interface DataStoreOptions {
  root: string
  device: string
  now?: () => Date
  /** Start the file watcher (default true). */
  watch?: boolean
}

export interface DataProblem {
  path: string
  reason: string
}

export interface FileDataStore extends DataStore {
  /** Files skipped by the index (no valid frontmatter, failed validation, duplicate id). */
  problems(): DataProblem[]
  /** Stops the watcher. */
  close(): Promise<void>
}

interface Entry {
  type: EntityType
  path: string
  frontmatter: Record<string, unknown>
  body: string
  raw: string
}

type Shape = z.ZodObject<z.ZodRawShape>

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const isTmp = (name: string): boolean => name.startsWith('.') && name.includes('.tmp-')

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** ISO 8601 with the local offset, seconds precision: 2026-11-26T10:12:30+01:00. */
function isoNow(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off < 0 ? '-' : '+'
  const a = Math.abs(off)
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  )
}

async function renameRetry(from: string, to: string): Promise<void> {
  let delay = 25
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (attempt >= 6 || !code || !RETRY_CODES.has(code)) throw e
      await new Promise((r) => setTimeout(r, delay))
      delay *= 2
    }
  }
}

function formatIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
}

function dateCompare(a: string, b: string): number {
  if (a.length === 10 || b.length === 10) return a.slice(0, 10).localeCompare(b.slice(0, 10))
  const x = Date.parse(a)
  const y = Date.parse(b)
  return Number.isNaN(x) || Number.isNaN(y) ? a.localeCompare(b) : x - y
}

const clone = <T>(v: T): T => structuredClone(v)
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export async function createDataStore(options: DataStoreOptions): Promise<FileDataStore> {
  const { device } = options
  // Normalise so watcher paths (backslashes, no trailing separator) slice correctly in relOf().
  const root = resolve(options.root)
  const now = options.now ?? (() => new Date())
  await fs.mkdir(root, { recursive: true })

  let byKey = new Map<string, Entry>() // `${type}/${id}`
  let byPath = new Map<string, Entry>()
  let problemMap = new Map<string, string>()
  const listeners = new Set<(change: DataChange) => void>()
  let queue: Promise<unknown> = Promise.resolve()
  let watcher: FSWatcher | undefined

  const key = (type: EntityType, id: string): string => `${type}/${id}`
  const idOf = (e: Entry): string => String(e.frontmatter['id'])
  const relOf = (abs: string): string => abs.slice(root.length).replace(/\\/g, '/').replace(/^\//, '')

  /** Runs jobs one at a time so index and disk cannot interleave. */
  const serial = <R>(fn: () => Promise<R>): Promise<R> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }
  const emit = (changes: DataChange[]): void => {
    for (const c of changes)
      for (const l of [...listeners])
        try {
          l(c)
        } catch {
          /* a failing listener must not break the store */
        }
  }
  const toFile = (e: Entry): EntityFile<never> =>
    ({ frontmatter: clone(e.frontmatter), body: e.body, path: e.path }) as unknown as EntityFile<never>
  const change = (kind: DataChange['kind'], e: Entry): DataChange => ({ kind, type: e.type, id: idOf(e), path: e.path })

  /** Parses and validates one file; keeps unknown keys. Throws with a readable reason. */
  function parseEntry(rel: string, raw: string): Entry {
    const type = typeForPath(rel)
    if (!type) throw new Error('not in an entity folder')
    const { data, body } = parseFile(raw)
    const result = ENTITY_SCHEMAS[type].safeParse(data)
    if (!result.success) throw new Error(formatIssues(result.error))
    return { type, path: rel, frontmatter: { ...data, ...result.data }, body, raw }
  }

  function removeEntry(e: Entry): void {
    byPath.delete(e.path)
    byKey.delete(key(e.type, idOf(e)))
  }

  function setEntry(e: Entry): void {
    byPath.set(e.path, e)
    byKey.set(key(e.type, idOf(e)), e)
  }

  /** Applies the current content of `rel` to the index and returns the resulting changes. */
  function ingest(rel: string, raw: string): DataChange[] {
    const prev = byPath.get(rel)
    let entry: Entry
    try {
      entry = parseEntry(rel, raw)
      const other = byKey.get(key(entry.type, idOf(entry)))
      if (other && other.path !== rel) throw new Error(`duplicate id (also in ${other.path})`)
    } catch (e) {
      problemMap.set(rel, errText(e))
      if (!prev) return []
      removeEntry(prev)
      return [change('removed', prev)]
    }
    problemMap.delete(rel)
    if (prev?.raw === raw) return [] // our own write echoed by the watcher, or no real change
    if (prev && idOf(prev) !== idOf(entry)) {
      removeEntry(prev)
      setEntry(entry)
      return [change('removed', prev), change('added', entry)]
    }
    setEntry(entry)
    return [change(prev ? 'changed' : 'added', entry)]
  }

  function onExternal(rel: string, removed: boolean): Promise<void> {
    return serial(async () => {
      const abs = join(root, rel)
      // A rename over the target can surface as unlink + add; only a missing file is a removal.
      if (removed && !existsSync(abs)) {
        problemMap.delete(rel)
        const prev = byPath.get(rel)
        if (prev) {
          removeEntry(prev)
          emit([change('removed', prev)])
        }
        return
      }
      let raw: string
      try {
        raw = await fs.readFile(abs, 'utf8')
      } catch {
        return
      }
      emit(ingest(rel, raw))
    })
  }

  async function scan(): Promise<void> {
    const jobs: { rel: string; abs: string }[] = []
    for (const type of ENTITY_TYPES) {
      const folder = TYPE_FOLDERS[type]
      let names: string[]
      try {
        names = await fs.readdir(join(root, folder))
      } catch {
        continue
      }
      for (const name of names) {
        const abs = join(root, folder, name)
        if (isTmp(name)) await fs.unlink(abs).catch(() => undefined)
        else if (name.endsWith('.md')) jobs.push({ rel: `${folder}/${name}`, abs })
      }
    }
    const nextByKey = new Map<string, Entry>()
    const nextByPath = new Map<string, Entry>()
    const nextProblems = new Map<string, string>()
    for (let i = 0; i < jobs.length; i += 64) {
      const batch = await Promise.all(
        jobs.slice(i, i + 64).map(async ({ rel, abs }) => {
          try {
            return { rel, raw: await fs.readFile(abs, 'utf8') }
          } catch (e) {
            return { rel, raw: undefined, error: errText(e) }
          }
        }),
      )
      for (const r of batch) {
        try {
          if (r.raw === undefined) throw new Error(r.error)
          const e = parseEntry(r.rel, r.raw)
          const dup = nextByKey.get(key(e.type, idOf(e)))
          if (dup) throw new Error(`duplicate id (also in ${dup.path})`)
          nextByKey.set(key(e.type, idOf(e)), e)
          nextByPath.set(e.path, e)
        } catch (err) {
          nextProblems.set(r.rel, errText(err))
        }
      }
    }
    byKey = nextByKey
    byPath = nextByPath
    problemMap = nextProblems
  }

  /** NFR-REL-01: temp file in the same directory, fsync, rename over the target. */
  async function writeAtomic(abs: string, content: string): Promise<void> {
    await fs.mkdir(dirname(abs), { recursive: true })
    const tmp = join(dirname(abs), `.${basename(abs)}.tmp-${randomBytes(4).toString('hex')}`)
    try {
      const fh = await fs.open(tmp, 'wx')
      try {
        await fh.writeFile(content, 'utf8')
        await fh.sync()
      } finally {
        await fh.close()
      }
      await renameRetry(tmp, abs)
    } catch (e) {
      await fs.unlink(tmp).catch(() => undefined)
      throw e
    }
  }

  /** File name chosen once at creation (decision 4); collisions get -2, -3, ... */
  function chooseName(type: EntityType, fm: Record<string, unknown>): string {
    const folder = TYPE_FOLDERS[type]
    let base: string
    if (type === 'thought' || type === 'mail-day') base = String(fm['date'])
    else if (type === 'settings') base = 'settings'
    else {
      const text = [fm['title'], fm['label'], fm['text']].find((v): v is string => typeof v === 'string') ?? ''
      base = `${slugify(text, type)}-${String(fm['id']).slice(-6).toLowerCase()}`
    }
    for (let n = 1; ; n++) {
      const rel = `${folder}/${n === 1 ? base : `${base}-${n}`}.md`
      if (!byPath.has(rel) && !existsSync(join(root, rel))) return rel
    }
  }

  function doWrite(file: NewEntityFile<EntityType>): Promise<EntityFile<never>> {
    return serial(async () => {
      const input = file.frontmatter as unknown as Record<string, unknown>
      const type = input['type']
      if (!isEntityType(type)) throw new Error(`Invalid entity: unknown type "${String(type)}"`)
      const schema = ENTITY_SCHEMAS[type] as unknown as Shape
      const id = typeof input['id'] === 'string' && input['id'] !== '' ? input['id'] : ulid()
      const existing = byKey.get(key(type, id))
      const stamp = isoNow(now())

      // Unknown keys: the caller's, plus those already on disk (an Obsidian edit must survive).
      const known = new Set(Object.keys(schema.shape))
      const merged: Record<string, unknown> = { ...input }
      if (existing) for (const [k, v] of Object.entries(existing.frontmatter)) if (!known.has(k) && !(k in merged)) merged[k] = v
      merged['id'] = id
      merged['created'] = existing?.frontmatter['created'] ?? input['created'] ?? stamp
      merged['updated'] = stamp
      merged['device'] = device

      const result = schema.safeParse(merged)
      if (!result.success) throw new Error(`Invalid ${type}: ${formatIssues(result.error)}`)
      const frontmatter = { ...merged, ...result.data }

      let rel: string
      if (file.path !== undefined) {
        rel = checkEntityPath(root, type, file.path).rel
        if (existing && existing.path !== rel) throw new Error(`Invalid path "${file.path}": entity already stored at ${existing.path}`)
        const occupant = byPath.get(rel)
        if (occupant && occupant !== existing) throw new Error(`Invalid path "${file.path}": already used by another entity`)
      } else {
        rel = existing ? existing.path : chooseName(type, frontmatter)
      }

      const body = (file.body ?? '').replace(/\r\n?/g, '\n')
      const raw = serializeFile(frontmatter, body)
      await writeAtomic(join(root, rel), raw)
      const entry: Entry = { type, path: rel, frontmatter: { ...parseFile(raw).data, ...result.data }, body, raw }
      setEntry(entry)
      problemMap.delete(rel)
      emit([change(existing ? 'changed' : 'added', entry)])
      return toFile(entry)
    })
  }

  function startWatcher(): Promise<void> {
    const w = chokidarWatch(root, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 25 },
      ignored: (p, stats) => {
        const rel = relOf(p)
        const first = rel.split('/')[0]
        if (first === '.git' || first === TRASH_DIR) return true
        if (basename(p).includes('.tmp-')) return true
        return stats?.isFile() === true && !p.endsWith('.md')
      },
    })
    const handler = (removed: boolean) => (path: string): void => {
      const rel = relOf(path)
      if (rel.endsWith('.md') && typeForPath(rel)) void onExternal(rel, removed)
    }
    w.on('add', handler(false))
    w.on('change', handler(false))
    w.on('unlink', handler(true))
    w.on('error', () => undefined)
    watcher = w
    return new Promise((resolve) => w.once('ready', () => resolve()))
  }

  // Watcher first, then the initial scan inside the serial queue: a file created between the two is either
  // seen by the scan or queued as a watcher event behind it (ingest() dedups identical content).
  if (options.watch !== false) await startWatcher()
  await serial(scan)

  const store: FileDataStore = {
    read: async (type, id) => {
      const e = byKey.get(key(type, id))
      return e ? (toFile(e) as never) : null
    },
    write: (file) => doWrite(file as NewEntityFile<EntityType>) as never,
    list: async (type, filter?: ListFilter) => {
      if (!isEntityType(type)) throw new Error(`Unknown type "${String(type)}"`)
      const field = MAIN_DATE_FIELD[type]
      const ids = filter?.ids ? new Set(filter.ids) : undefined
      const where = filter?.where ? Object.entries(filter.where) : []
      const mainDate = (e: Entry): string => String(e.frontmatter[field] ?? '')
      const out: Entry[] = []
      for (const e of byPath.values()) {
        if (e.type !== type) continue
        if (ids && !ids.has(idOf(e))) continue
        if (where.some(([k, v]) => e.frontmatter[k] !== v)) continue
        const d = mainDate(e)
        if (filter?.from !== undefined && dateCompare(d, filter.from) < 0) continue
        if (filter?.to !== undefined && dateCompare(d, filter.to) > 0) continue
        out.push(e)
      }
      out.sort((a, b) => dateCompare(mainDate(a), mainDate(b)) || a.path.localeCompare(b.path))
      return out.map(toFile) as never
    },
    delete: (type, id) =>
      serial(async () => {
        const e = byKey.get(key(type, id))
        if (!e) throw new Error(`Not found: ${type} ${id}`)
        const stem = e.path.slice(0, -3)
        let target = `${TRASH_DIR}/${e.path}`
        for (let n = 0; existsSync(join(root, target)); n++) target = `${TRASH_DIR}/${stem}-${now().getTime()}${n ? `-${n}` : ''}.md`
        await fs.mkdir(dirname(join(root, target)), { recursive: true })
        await renameRetry(join(root, e.path), join(root, target))
        removeEntry(e)
        emit([change('removed', e)])
        return target
      }),
    watch: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    rebuildIndex: () => serial(scan),
    problems: () => [...problemMap].map(([path, reason]) => ({ path, reason })),
    close: async () => {
      await watcher?.close()
    },
  }
  return store
}
