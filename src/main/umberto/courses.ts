import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isFolderName, kindOf, parseCourseId, uniRoot } from './paths'
import type { UmbertoState } from './store'
import type { CourseInfo, CoursesResponse, SemesterInfo, UniFile } from './types'

const NEW_WINDOW_MS = 14 * 24 * 60 * 60 * 1000
const RESERVED = new Set(['notes', 'quiz', 'study', 'collections'])

interface ManifestEntry {
  name: string
  timemodified: number
  removed?: boolean
}

/** Reads `.moodle.json` (written by the Moodle sync); missing or broken means "no Moodle files". */
export async function readManifest(dir: string): Promise<Map<string, ManifestEntry>> {
  const byName = new Map<string, ManifestEntry>()
  try {
    const parsed = JSON.parse(await readFile(join(dir, '.moodle.json'), 'utf8')) as { files?: Record<string, ManifestEntry> }
    for (const entry of Object.values(parsed.files ?? {})) if (entry && typeof entry.name === 'string') byName.set(entry.name, entry)
  } catch {
    /* no manifest */
  }
  return byName
}

async function dirs(path: string): Promise<string[]> {
  try {
    // A folder name the course id check would reject is skipped, so one odd folder cannot break the whole list.
    return (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory() && isFolderName(e.name)).map((e) => e.name)
  } catch {
    return []
  }
}

export function badgeFor(modifiedMs: number, seenMs: number | undefined, nowMs: number): 'new' | 'updated' | null {
  if (seenMs === undefined) return nowMs - modifiedMs <= NEW_WINDOW_MS ? 'new' : null
  return modifiedMs > seenMs ? 'updated' : null
}

export async function listCourseFiles(dataRoot: string, courseId: string, state: UmbertoState, now: Date): Promise<UniFile[]> {
  const { semester, name } = parseCourseId(courseId)
  const dir = join(uniRoot(dataRoot), semester, name)
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const manifest = await readManifest(dir)
  const noteFiles = new Set(await readdir(join(uniRoot(dataRoot), 'notes', semester, name)).catch(() => [] as string[]))
  const files: UniFile[] = []
  for (const e of entries) {
    if (!e.isFile() || e.name.startsWith('.')) continue
    const info = await stat(join(dir, e.name))
    const path = `${semester}/${name}/${e.name}`
    const entry = manifest.get(e.name)
    const stem = e.name.replace(/\.[^.]+$/, '') || e.name
    files.push({
      name: e.name,
      path,
      kind: kindOf(e.name),
      size: info.size,
      modified: info.mtime.toISOString(),
      badge: badgeFor(info.mtimeMs, state.seen[path], now.getTime()),
      removed: entry?.removed === true,
      fromMoodle: entry !== undefined,
      notes: noteFiles.has(`${stem}.md`) ? 1 : 0,
    })
  }
  return files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}

async function courseInfo(dataRoot: string, semester: string, name: string, state: UmbertoState, now: Date): Promise<CourseInfo> {
  const id = `${semester}/${name}`
  const files = (await listCourseFiles(dataRoot, id, state, now)).filter((f) => !f.removed)
  return { id, semester, name, files: files.length, fresh: files.filter((f) => f.badge !== null).length }
}

/** `uni/<semester>/<course>/` folders (newest semester first) and `uni/collections/<name>/`. */
export async function listCourses(dataRoot: string, state: UmbertoState, now: Date): Promise<CoursesResponse> {
  const root = uniRoot(dataRoot)
  const semesters: SemesterInfo[] = []
  for (const semester of (await dirs(root)).filter((d) => !RESERVED.has(d))) {
    const courses: CourseInfo[] = []
    for (const name of await dirs(join(root, semester))) courses.push(await courseInfo(dataRoot, semester, name, state, now))
    courses.sort((a, b) => a.name.localeCompare(b.name))
    semesters.push({ semester, courses })
  }
  semesters.sort((a, b) => semesterRank(b.semester) - semesterRank(a.semester) || b.semester.localeCompare(a.semester))
  const collections: CourseInfo[] = []
  for (const name of await dirs(join(root, 'collections'))) collections.push(await courseInfo(dataRoot, 'collections', name, state, now))
  collections.sort((a, b) => a.name.localeCompare(b.name))
  return { semesters, collections }
}

/** Orders semesters in time: SS2026 (spring) comes before WS2026 (autumn). */
export function semesterRank(semester: string): number {
  const m = /^(WS|SS)(\d{4})$/.exec(semester)
  if (!m) return 0
  return Number(m[2]) + (m[1] === 'SS' ? 0.25 : 0.75)
}
