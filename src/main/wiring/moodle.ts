import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { AiLayer } from '../ai/AiLayer'
import type { Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { join } from 'node:path'
import { CIS_BASE_URL, CIS_SESSION_SECRET, cisLogin } from '../cis'
import { createMoodleClient, extractCriteria, fetchWebPage, mergeGradebook, MOODLE_SESSION_SECRET, MoodleError, pageText, parseGradebook, syncMoodle, webLogin, type FetchLike, type GradebookPart, type MoodleClient } from '../moodle'
import type { SecretStore } from '../secrets'
import { parseCourseId, uniRoot } from '../umberto/paths'
import { readGrades } from '../umberto/study/study-records'
import { createJob, type Job } from './scheduler'
import { patchSettings } from './settings'
import type { MoodleStatus, MoodleSyncSummary } from './types'
import { calmMessage, parsePayload, readFileOrNull, type Handle } from './util'

export const MOODLE_DEFAULT_URL = 'https://moodle.technikum-wien.at'
export const MOODLE_INTERVAL_MS = 6 * 60 * 60 * 1000

const signInSchema = z.strictObject({ user: z.string().trim().min(1).max(200), password: z.string().min(1).max(1000) })

export interface MoodleDeps {
  handle: Handle
  store: DataStore
  secrets: SecretStore
  dataRoot: string
  settings: () => Promise<Settings>
  fetch?: FetchLike
  /** Reads grading criteria written as text on the course page. */
  ai?: Pick<AiLayer, 'run'>
  now?: () => Date
  /** Called after each finished sync (not when skipped); Umberto uses it to scan for new lectures to digest. */
  afterSync?: () => void | Promise<void>
}

export interface MoodleWiring {
  job: Job<MoodleSyncSummary>
  /** Signs in with the stored user name; the password is used once and never kept (`secrets:set moodle.password`). */
  signInWithConfiguredUser(password: string): Promise<void>
}

export function registerMoodle(deps: MoodleDeps): MoodleWiring {
  const { handle, store, secrets, now = () => new Date() } = deps

  async function client(): Promise<MoodleClient> {
    const s = await deps.settings()
    return createMoodleClient({ baseUrl: s.moodle?.baseUrl ?? MOODLE_DEFAULT_URL, secrets, ...(deps.fetch ? { fetch: deps.fetch } : {}) })
  }

  const job = createJob<MoodleSyncSummary>({
    intervalMs: MOODLE_INTERVAL_MS,
    now,
    task: async () => {
      if (!secrets.has('moodle.token')) return { skipped: true }
      const result = await syncMoodle({ client: await client(), dataRoot: deps.dataRoot, store, now })
      try {
        void Promise.resolve(deps.afterSync?.()).catch(() => undefined)
      } catch {
        /* a failing hook must not turn a finished sync into an error */
      }
      return { result, ...(result.errors[0] !== undefined ? { error: result.errors[0] } : {}) }
    },
  })

  async function status(): Promise<MoodleStatus> {
    const s = await deps.settings()
    const signedIn = secrets.has('moodle.token')
    return { configured: s.moodle?.user !== undefined || signedIn, signedIn, ...job.state() }
  }

  async function signIn(user: string, password: string): Promise<void> {
    const s = await deps.settings()
    const baseUrl = s.moodle?.baseUrl ?? MOODLE_DEFAULT_URL
    try {
      await (await client()).signIn(user, password)
    } catch (e) {
      // Moodle errors are already calm; anything else is reduced to a generic message.
      throw new Error(e instanceof MoodleError ? e.message : calmMessage(e, [password]) || 'Moodle sign-in failed', { cause: e })
    }
    // The website session (for the gradebook) is best effort: files and deadlines work with the token alone.
    try {
      secrets.set(MOODLE_SESSION_SECRET, await webLogin(baseUrl, user, password, deps.fetch))
    } catch {
      secrets.delete(MOODLE_SESSION_SECRET)
    }
    // Same account and password for CIS (ECTS, absences); also best effort, and again only the session is kept.
    try {
      secrets.set(CIS_SESSION_SECRET, await cisLogin(CIS_BASE_URL, user, password, deps.fetch))
    } catch {
      secrets.delete(CIS_SESSION_SECRET)
    }
    await patchSettings(store, (cur) => ({ ...cur, moodle: { baseUrl, user } }), now)
    void job.runNow()
  }

  handle(CHANNELS.moodle.gradesFetch, async (payload) => {
    const { course } = parsePayload(CHANNELS.moodle.gradesFetch, z.strictObject({ course: z.string().min(1).max(200) }), payload)
    const { semester, name } = parseCourseId(course)
    const cookie = secrets.get(MOODLE_SESSION_SECRET)
    if (cookie === null) throw new Error('Sign in to Moodle again to let Umberto read grades')
    const manifest = JSON.parse((await readFileOrNull(join(uniRoot(deps.dataRoot), semester, name, '.moodle.json'))) ?? '{}') as { courseId?: unknown }
    if (typeof manifest.courseId !== 'number') throw new Error('Run a Moodle sync first so this course is linked to Moodle')
    const baseUrl = (await deps.settings()).moodle?.baseUrl ?? MOODLE_DEFAULT_URL
    const grades = parseGradebook(await fetchWebPage(baseUrl, cookie, `/grade/report/user/index.php?id=${manifest.courseId}`, deps.fetch))
    const setup = await readGrades(deps.dataRoot, course)
    let criteria: GradebookPart[] = []
    // The gradebook shows no weights (or nothing): the criteria may be written on the course page, so Claude reads that.
    if (deps.ai && grades.every((p) => p.weight === null)) {
      const page = await fetchWebPage(baseUrl, cookie, `/course/view.php?id=${manifest.courseId}`, deps.fetch)
      criteria = await extractCriteria(deps.ai, pageText(page))
    }
    if (grades.length === 0 && criteria.length === 0) throw new Error('No grades table or grading criteria found on Moodle for this course')
    return mergeGradebook(mergeGradebook(setup, criteria), grades)
  })

  handle(CHANNELS.moodle.signIn, async (payload) => {
    const { user, password } = parsePayload(CHANNELS.moodle.signIn, signInSchema, payload)
    await signIn(user, password)
    return status()
  })
  handle(CHANNELS.moodle.status, () => status())
  handle(CHANNELS.moodle.syncNow, async () => {
    await job.runNow()
    return status()
  })

  return {
    job,
    async signInWithConfiguredUser(password) {
      const user = (await deps.settings()).moodle?.user
      if (!user) throw new Error('Set the Moodle user name first')
      await signIn(user, password)
    },
  }
}
