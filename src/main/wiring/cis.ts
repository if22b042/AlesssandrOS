import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { CIS_BASE_URL, CIS_SESSION_SECRET, CisError, readCisStudy, type CisStudy } from '../cis'
import type { FetchLike } from '../moodle'
import type { SecretStore } from '../secrets'
import { parseCourseId, uniRoot } from '../umberto/paths'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

const FRESH_MS = 6 * 60 * 60 * 1000

export interface CisDeps {
  handle: Handle
  secrets: SecretStore
  dataRoot: string
  fetch?: FetchLike
  now?: () => Date
}

interface Cache {
  at: number
  study: CisStudy
}

function readCache(raw: string | null): Cache | null {
  try {
    const c = JSON.parse(raw ?? 'null') as Partial<Cache> | null
    return c && typeof c.at === 'number' && c.study && Array.isArray(c.study.courses) ? (c as Cache) : null
  } catch {
    return null
  }
}

/** CIS data for Umberto subjects. The session is made at sign-in (Moodle wiring); the result is cached in `uni/.cis.json` for six hours. */
export function registerCis({ handle, secrets, dataRoot, fetch, now = () => new Date() }: CisDeps): void {
  const cachePath = join(uniRoot(dataRoot), '.cis.json')

  async function study(): Promise<CisStudy> {
    const cached = readCache(await readFileOrNull(cachePath))
    if (cached && now().getTime() - cached.at < FRESH_MS) return cached.study
    try {
      const cookie = secrets.get(CIS_SESSION_SECRET)
      if (cookie === null) throw new CisError('Sign in again so Umberto can read CIS')
      const fresh = await readCisStudy(CIS_BASE_URL, cookie, fetch)
      await writeFileAtomic(cachePath, JSON.stringify({ at: now().getTime(), study: fresh }))
      return fresh
    } catch (e) {
      if (cached) return cached.study
      throw e
    }
  }

  handle(CHANNELS.cis.course, async (payload) => {
    const { course } = parsePayload(CHANNELS.cis.course, z.strictObject({ course: z.string().min(1).max(200) }), payload)
    const { semester, name } = parseCourseId(course)
    let moodleId: unknown
    try {
      moodleId = (JSON.parse((await readFileOrNull(join(uniRoot(dataRoot), semester, name, '.moodle.json'))) ?? '{}') as { courseId?: unknown }).courseId
    } catch {
      return null
    }
    if (typeof moodleId !== 'number') return null
    return (await study()).courses.find((c) => c.moodleId === moodleId) ?? null
  })
}
