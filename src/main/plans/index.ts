import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { validateVideoUrl, viennaDate, weekdayOf, type PlanPreviewResponse } from '../../shared/plans'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import { createRitualsEnv } from '../rituals'
import { registerSuggestHook } from '../rituals/hooks'
import { StateStore } from '../umberto/store'
import { listCourseFiles } from '../umberto/courses'
import { parseNotes } from '../umberto/notes'
import { notesPathFor, resolveInUni, uniRoot } from '../umberto/paths'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../wiring/util'
import type { PlansEnv } from './env'
import { previewReview, previewStudy, previewTraining } from './generate'
import { readPdfText } from './pdfText'
import { predictRace } from './prediction'
import { answerCard, generateQuiz, quizSession, quizStats } from './quiz'
import { comingWeekStart, planSuggestions, weeklyReplan } from './replan'
import { applyPlan, discardPlan, listPlans } from './store'
import { listVideos, refreshVideos, setVideoFeedback, weeklyVideos } from './videos'

export type { PlansEnv } from './env'

const id = z.string().min(1).max(80)
const previewSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('study'),
    goalId: id.optional(),
    milestoneId: id,
    courseId: z.string().min(1).max(200).optional(),
    guide: z.strictObject({ hours: z.number().positive().max(500), weak: z.array(z.string().max(120)).max(10), toughness: z.enum(['easy', 'medium', 'hard']) }).optional(),
  }),
  z.strictObject({
    kind: z.literal('training'),
    goalId: id,
    raceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    targetSeconds: z.number().positive().max(86_400).optional(),
    distanceKm: z.number().positive().max(250).optional(),
  }),
])
const listSchema = z.strictObject({ status: z.enum(['preview', 'applied', 'archived']).optional() }).optional()
const applySchema = z.strictObject({ planId: id, draftIds: z.array(z.string().max(20)).max(500).optional() })
const planIdSchema = z.strictObject({ planId: id })
const predictionSchema = z.strictObject({ goalId: id, distanceKm: z.number().positive().max(250).optional(), targetSeconds: z.number().positive().max(86_400).optional() })
const videosSchema = z.strictObject({ goalId: id.optional() }).optional()
const refreshSchema = z.strictObject({ goalId: id, count: z.number().int().min(1).max(10).optional() })
const feedbackSchema = z.strictObject({ id, feedback: z.enum(['watched', 'too-easy', 'too-hard', 'not-useful']).nullable() })
const pathSchema = z.strictObject({ path: z.string().min(1).max(500) })
const sessionSchema = z.strictObject({ path: z.string().min(1).max(500).optional(), course: z.string().min(1).max(200).optional(), topic: z.string().min(1).max(200).optional(), limit: z.number().int().min(1).max(100).optional() }).optional()
const answerSchema = z.strictObject({ id, grade: z.number().int().min(0).max(5) })
const milestoneSchema = z.strictObject({ milestoneId: id })
const weekSchema = z.strictObject({ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).optional()

export interface PlansDeps {
  handle: Handle
  store: DataStore
  dataRoot: string
  device: string
  ai: Pick<AiLayer, 'run'>
  now?: () => Date
  /** Overrides for tests. */
  pdfText?: PlansEnv['pdfText']
  /** Opens a URL in the system browser (shell.openExternal); only stored https video links reach it. */
  openExternal?: (url: string) => Promise<void> | void
  /** Run the Sunday job on a timer (off in tests). Default true. */
  schedule?: boolean
}

export function createPlansEnv(deps: Omit<PlansDeps, 'handle'>): PlansEnv {
  const now = deps.now ?? (() => new Date())
  const uni = uniRoot(deps.dataRoot)
  return {
    store: deps.store,
    ai: deps.ai,
    device: deps.device,
    now,
    rituals: createRitualsEnv({ store: deps.store, dataRoot: deps.dataRoot, device: deps.device, ai: deps.ai, now }),
    prefsFile: join(deps.dataRoot, 'plans', 'prefs.json'),
    stateFile: join(deps.dataRoot, 'plans', 'state.json'),
    listCoursePdfs: async (course) =>
      (await listCourseFiles(deps.dataRoot, course, await new StateStore(uni).read(), now())).filter((f) => f.kind === 'pdf').map((f) => ({ name: f.name, path: f.path })),
    readNotes: async (pdfPath) => {
      try {
        return parseNotes(await readFile(resolveInUni(deps.dataRoot, notesPathFor(pdfPath)), 'utf8'))
      } catch {
        return []
      }
    },
    pdfText: deps.pdfText ?? ((pdfPath, pages) => readPdfText(deps.dataRoot, pdfPath, pages)),
  }
}

/** Runs the Sunday jobs once per coming week: video picks per learning goal (FR-ORA-41) and the weekly re-plan (FR-AL-22). */
export async function runWeeklyJobs(env: PlansEnv, force = false): Promise<{ ran: boolean; videos: number; suggestions: number }> {
  const today = viennaDate(env.now().getTime())
  if (!force && weekdayOf(today) !== 7) return { ran: false, videos: 0, suggestions: 0 }
  const week = comingWeekStart(today)
  const state = await readState(env.stateFile)
  if (!force && state.lastWeekly === week) return { ran: false, videos: 0, suggestions: 0 }
  const videos = await weeklyVideos(env)
  const replan = await weeklyReplan(env, week)
  // A Claude outage leaves the week open: the next check tries again.
  if (!replan.modelAway) await writeFileAtomic(env.stateFile, JSON.stringify({ ...state, lastWeekly: week }))
  return { ran: true, videos, suggestions: replan.created }
}

async function readState(file: string): Promise<{ lastWeekly?: string }> {
  const text = await readFileOrNull(file)
  try {
    const json = text ? (JSON.parse(text) as { lastWeekly?: unknown }) : {}
    return typeof json.lastWeekly === 'string' ? { lastWeekly: json.lastWeekly } : {}
  } catch {
    return {}
  }
}

/** Registers `plans:*` (FR-ORA-30..44, FR-UMB-10/11, FR-AL-22) and hooks into the morning suggest step. */
export function registerPlans(deps: PlansDeps): PlansEnv {
  const { handle } = deps
  const env = createPlansEnv(deps)
  const C = CHANNELS.plans

  handle(C.preview, (p): Promise<PlanPreviewResponse> => {
    const req = parsePayload(C.preview, previewSchema, p)
    return req.kind === 'study' ? previewStudy(env, req) : previewTraining(env, req)
  })
  handle(C.list, (p) => listPlans(env, parsePayload(C.list, listSchema, p)?.status))
  handle(C.apply, (p) => {
    const { planId, draftIds } = parsePayload(C.apply, applySchema, p)
    return applyPlan(env, planId, draftIds)
  })
  handle(C.discard, (p) => discardPlan(env, parsePayload(C.discard, planIdSchema, p).planId))
  handle(C.prediction, (p) => {
    const { goalId, distanceKm, targetSeconds } = parsePayload(C.prediction, predictionSchema, p)
    return predictRace(env, goalId, distanceKm, targetSeconds)
  })
  handle(C.videos, (p) => listVideos(env, parsePayload(C.videos, videosSchema, p)?.goalId))
  handle(C.videosRefresh, (p) => {
    const { goalId, count } = parsePayload(C.videosRefresh, refreshSchema, p)
    return refreshVideos(env, goalId, count, true)
  })
  handle(C.videoFeedback, (p) => {
    const { id: videoId, feedback } = parsePayload(C.videoFeedback, feedbackSchema, p)
    return setVideoFeedback(env, videoId, feedback)
  })
  handle(C.openVideo, async (p) => {
    const { id: videoId } = parsePayload(C.openVideo, z.strictObject({ id }), p)
    const url = (await env.store.read('video-pick', videoId))?.frontmatter.url
    if (url === undefined || validateVideoUrl(url) === null) throw new Error('plans:open-video: unknown video')
    await deps.openExternal?.(url)
  })
  handle(C.quizGenerate, (p) => generateQuiz(env, parsePayload(C.quizGenerate, pathSchema, p).path.replaceAll('\\', '/').replace(/^uni\//, '')))
  handle(C.quizSession, (p) => quizSession(env, parsePayload(C.quizSession, sessionSchema, p) ?? {}))
  handle(C.quizAnswer, (p) => {
    const { id: cardId, grade } = parsePayload(C.quizAnswer, answerSchema, p)
    return answerCard(env, cardId, grade)
  })
  handle(C.quizStats, () => quizStats(env))
  handle(C.quizReviewPlan, async (p): Promise<PlanPreviewResponse> => {
    const { milestoneId } = parsePayload(C.quizReviewPlan, milestoneSchema, p)
    const milestone = (await env.store.read('milestone', milestoneId))?.frontmatter
    if (!milestone) return { ok: false, message: 'That exam no longer exists.' }
    const stats = await quizStats(env)
    return previewReview(env, milestone, stats.exams.find((e) => e.milestoneId === milestoneId)?.dueCards ?? stats.due)
  })
  handle(C.weeklyReplan, (p) => weeklyReplan(env, parsePayload(C.weeklyReplan, weekSchema, p)?.weekStart))

  registerSuggestHook((_ritualsEnv, date) => planSuggestions(env, date))
  if (deps.schedule !== false) {
    const tick = (): void => void runWeeklyJobs(env).catch(() => undefined)
    setTimeout(tick, 90_000).unref()
    setInterval(tick, 30 * 60_000).unref()
  }
  return env
}
