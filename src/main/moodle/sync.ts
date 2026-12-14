import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DataStore } from '../data/DataStore'
import type { MoodleClient } from './client'

export interface MoodleSyncResult {
  newFiles: number
  updatedFiles: number
  milestonesCreated: number
  milestonesUpdated: number
  errors: string[]
}

export interface MoodleSyncOptions {
  client: Pick<MoodleClient, 'call' | 'download'>
  dataRoot: string
  store: DataStore
  now: () => Date
}

interface Course {
  id: number
  shortname: string
  fullname?: string
  startdate?: number
  enddate?: number
}

interface ModuleContent {
  type?: string
  filename?: string
  fileurl?: string
  timemodified?: number
}

interface Section {
  modules?: { modname?: string; contents?: ModuleContent[] }[]
}

interface Assignment {
  id: number
  name: string
  duedate?: number
}

interface ActionEvent {
  id: number
  name: string
  timesort?: number
  modulename?: string
  instance?: number
  course?: { id?: number; shortname?: string; fullname?: string }
}

interface ManifestEntry {
  name: string
  timemodified: number
  removed?: boolean
}
interface Manifest {
  files: Record<string, ManifestEntry>
  /** Which Moodle course this folder is; the grade scrape needs it. */
  courseId?: number
}

const TIME_ZONE = 'Europe/Vienna'

/** WS2026 = Sep 2026 - Feb 2027, SS2027 = Mar - Aug 2027 (FR-UMB-02). */
export function semesterOf(date: Date): string {
  const [y = '1970', m = '1'] = viennaParts(date.getTime() / 1000).date.split('-')
  const year = Number(y)
  const month = Number(m)
  if (month >= 9) return `WS${year}`
  if (month <= 2) return `WS${year - 1}`
  return `SS${year}`
}

/** Moodle multi-language text `{mlang de}A{mlang}{mlang en}B{mlang}`: the English part, else the first one. */
export function pickLanguage(text: string): string {
  const block = /\{mlang\s+([\w-]+)\}(.*?)\{mlang\}/gis
  const langs = [...text.matchAll(block)].map((m) => (m[1] ?? '').toLowerCase())
  if (langs.length === 0) return text
  const keep = langs.find((l) => l.startsWith('en')) ?? langs[0]
  return text.replace(block, (_, lang: string, inner: string) => (lang.toLowerCase() === keep ? inner : '')).trim()
}

/** ASCII-safe folder name, at most 80 characters (Umberto's course id limit). */
export function safeFolderName(name: string, fallback: string): string {
  const s = pickLanguage(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
    .replace(/[-.]+$/, '')
  return s === '' ? fallback : s
}

function safeFileName(name: string, fallback: string): string {
  const s = [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  return s === '' ? fallback : s
}

function scrub(message: string): string {
  return message.replace(/(token|wstoken|password)=[^&\s]+/gi, '$1=***')
}

function errText(e: unknown): string {
  return scrub(e instanceof Error ? e.message : 'Unknown error')
}

function viennaParts(epochSeconds: number): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochSeconds * 1000))
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

async function readManifest(path: string): Promise<Manifest> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<Manifest>
    return { files: parsed.files ?? {} }
  } catch {
    return { files: {} }
  }
}

async function writeManifest(path: string, manifest: Manifest): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}`
  await writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf8')
  await rename(tmp, path)
}

export async function syncMoodle(options: MoodleSyncOptions): Promise<MoodleSyncResult> {
  const { client, dataRoot, store, now } = options
  const result: MoodleSyncResult = { newFiles: 0, updatedFiles: 0, milestonesCreated: 0, milestonesUpdated: 0, errors: [] }
  const nowSec = Math.floor(now().getTime() / 1000)

  let courses: Course[]
  try {
    const site = await client.call<{ userid: number }>('core_webservice_get_site_info')
    const all = await client.call<Course[]>('core_enrol_get_users_courses', { userid: site.userid })
    courses = all.filter((c) => !c.enddate || c.enddate > nowSec)
  } catch (e) {
    result.errors.push(errText(e))
    return result
  }

  const usedFolders = new Map<string, number>()
  const courseLabel = new Map<number, string>()
  for (const course of courses) {
    courseLabel.set(course.id, pickLanguage(course.shortname))
    try {
      const start = course.startdate ? new Date(course.startdate * 1000) : now()
      const semester = semesterOf(start)
      let folder = safeFolderName(course.shortname, `course-${course.id}`)
      const key = `${semester}/${folder}`
      const owner = usedFolders.get(key)
      if (owner !== undefined && owner !== course.id) folder = `${folder.slice(0, 79 - String(course.id).length)}-${course.id}`
      usedFolders.set(`${semester}/${folder}`, course.id)
      await syncCourseFiles(course, join(dataRoot, 'uni', semester, folder))
    } catch (e) {
      result.errors.push(`${course.shortname}: ${errText(e)}`)
    }
  }

  async function syncCourseFiles(course: Course, dir: string): Promise<void> {
    const sections = await client.call<Section[]>('core_course_get_contents', { courseid: course.id })
    await mkdir(dir, { recursive: true })
    const manifestPath = join(dir, '.moodle.json')
    const manifest = await readManifest(manifestPath)
    const seen = new Set<string>()
    const taken = new Set(Object.values(manifest.files).map((f) => f.name))

    for (const section of sections) {
      for (const mod of section.modules ?? []) {
        if (mod.modname !== 'resource' && mod.modname !== 'folder') continue
        for (const content of mod.contents ?? []) {
          if (content.type !== 'file' || !content.fileurl || !content.filename) continue
          const url = content.fileurl
          seen.add(url)
          const modified = content.timemodified ?? 0
          const entry = manifest.files[url]
          let name = entry?.name
          if (name === undefined) {
            const base = safeFileName(content.filename, 'file')
            name = base
            for (let n = 2; taken.has(name); n++) name = `${n}-${base}`
            taken.add(name)
          }
          const dest = join(dir, name)
          const exists = existsSync(dest)
          const isUpdate = entry !== undefined && exists && modified > entry.timemodified
          if (entry && exists && !isUpdate) {
            if (entry.removed) manifest.files[url] = { name, timemodified: entry.timemodified }
            continue
          }
          try {
            await client.download(url, dest)
          } catch (e) {
            result.errors.push(`${course.shortname}/${name}: ${errText(e)}`)
            continue
          }
          manifest.files[url] = { name, timemodified: modified }
          if (isUpdate) result.updatedFiles++
          else result.newFiles++
        }
      }
    }
    // Removed on Moodle: keep the local file, mark it in the manifest.
    for (const [url, entry] of Object.entries(manifest.files)) if (!seen.has(url) && !entry.removed) manifest.files[url] = { ...entry, removed: true }
    manifest.courseId = course.id
    await writeManifest(manifestPath, manifest)
  }

  try {
    await syncWatcher()
  } catch (e) {
    result.errors.push(`watcher: ${errText(e)}`)
  }

  async function syncWatcher(): Promise<void> {
    interface Item {
      moodleId: string
      course: string
      name: string
      due: number
    }
    const items = new Map<string, Item>()

    if (courses.length > 0) {
      try {
        const res = await client.call<{ courses?: { id: number; assignments?: Assignment[] }[] }>('mod_assign_get_assignments', {
          courseids: courses.map((c) => c.id),
        })
        for (const c of res.courses ?? []) {
          for (const a of c.assignments ?? []) {
            if (!a.duedate) continue
            items.set(`assign:${a.id}`, { moodleId: `assign:${a.id}`, course: courseLabel.get(c.id) ?? String(c.id), name: a.name, due: a.duedate })
          }
        }
      } catch (e) {
        result.errors.push(`assignments: ${errText(e)}`)
      }
    }
    try {
      const res = await client.call<{ events?: ActionEvent[] }>('core_calendar_get_action_events_by_timesort', {
        timesortfrom: nowSec,
        limitnum: 50,
      })
      for (const ev of res.events ?? []) {
        if (!ev.timesort) continue
        const id = ev.modulename === 'assign' && ev.instance !== undefined ? `assign:${ev.instance}` : `event:${ev.id}`
        if (items.has(id)) continue
        const course = ev.course?.shortname ?? ev.course?.fullname ?? (ev.course?.id !== undefined ? courseLabel.get(ev.course.id) : undefined) ?? 'Moodle'
        items.set(id, { moodleId: id, course, name: ev.name, due: ev.timesort })
      }
    } catch (e) {
      result.errors.push(`calendar: ${errText(e)}`)
    }
    if (items.size === 0) return

    const existing = new Map<string, Awaited<ReturnType<DataStore['list']>>[number]>()
    for (const file of await store.list('milestone')) {
      const id = (file.frontmatter as unknown as Record<string, unknown>)['moodleId']
      if (typeof id === 'string') existing.set(id, file)
    }

    for (const item of items.values()) {
      const { date, time } = viennaParts(item.due)
      const title = `${item.course}: ${item.name}`
      const wantTime = time === '00:00' ? undefined : time
      try {
        const found = existing.get(item.moodleId)
        if (!found) {
          const frontmatter = { type: 'milestone', title, date, ...(wantTime ? { time: wantTime } : {}), moodleId: item.moodleId }
          await store.write({ frontmatter, body: '' } as never)
          result.milestonesCreated++
          continue
        }
        const fm = found.frontmatter as unknown as Record<string, unknown>
        if (fm['title'] === title && fm['date'] === date && fm['time'] === wantTime) continue
        const next: Record<string, unknown> = { ...fm, title, date }
        if (wantTime) next['time'] = wantTime
        else delete next['time']
        await store.write({ ...found, frontmatter: next } as never)
        result.milestonesUpdated++
      } catch (e) {
        result.errors.push(`milestone ${title}: ${errText(e)}`)
      }
    }
  }

  return result
}
