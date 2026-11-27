/** Pure helpers of the plan screens (no DOM, no React), so they can be tested without a browser. */
import { formatDuration, type PlanBlockDraft, type PlanPreviewData, type PredictionPoint, type VideoFeedback } from '../../shared/plans'

const TIME_ZONE = 'Europe/Vienna'
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short' })
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export const dateOf = (iso: string): string => dateFmt.format(new Date(iso))
export const timeOf = (iso: string): string => timeFmt.format(new Date(iso))
export const dayLabel = (date: string): string => dayFmt.format(new Date(`${date}T12:00:00Z`))

export function rangeLabel(b: Pick<PlanBlockDraft, 'start' | 'end'>): string {
  return `${timeOf(b.start)} to ${timeOf(b.end)}`
}

export interface DayGroup {
  date: string
  blocks: PlanBlockDraft[]
}

/** Draft blocks grouped by Vienna day, days and blocks in time order. */
export function groupByDay(blocks: readonly PlanBlockDraft[]): DayGroup[] {
  const map = new Map<string, PlanBlockDraft[]>()
  for (const b of [...blocks].sort((a, c) => Date.parse(a.start) - Date.parse(c.start))) {
    const date = dateOf(b.start)
    map.set(date, [...(map.get(date) ?? []), b])
  }
  return [...map].map(([date, list]) => ({ date, blocks: list }))
}

/** A draft shaped like a block for the calendar overlay; the id is unique across plans. */
export interface GhostBlock {
  id: string
  title: string
  start: string
  end: string
  goal?: string
}

export function ghostBlocks(plans: readonly PlanPreviewData[]): GhostBlock[] {
  return plans
    .filter((p) => p.status === 'preview')
    .flatMap((p) => p.blocks.map((b) => ({ id: `${p.planId}:${b.id}`, title: b.title, start: b.start, end: b.end, ...(b.goal ? { goal: b.goal } : {}) })))
}

export function planHeading(plan: Pick<PlanPreviewData, 'kind' | 'blocks'>, goalTitle: string): string {
  const n = plan.blocks.length
  return `${plan.kind === 'study' ? 'Study plan' : 'Training plan'} for ${goalTitle}: ${n} block${n === 1 ? '' : 's'}`
}

// ---- Prediction chart ---------------------------------------------------------------------------

export interface ChartGeometry {
  /** SVG path of the prediction line; gaps (no data) start a new sub-path. */
  path: string
  points: { x: number; y: number; weekStart: string; seconds: number }[]
  /** y of the target line, or null. */
  targetY: number | null
  min: number
  max: number
}

/** Maps the weekly series (and the target) into a width x height box with a little padding; faster is higher. */
export function chartGeometry(series: readonly PredictionPoint[], targetSeconds: number | null, width: number, height: number, pad = 12): ChartGeometry {
  const values = series.flatMap((p) => (p.seconds === null ? [] : [p.seconds]))
  const all = targetSeconds === null ? values : [...values, targetSeconds]
  if (all.length === 0) return { path: '', points: [], targetY: null, min: 0, max: 0 }
  const min = Math.min(...all)
  const max = Math.max(...all)
  const span = Math.max(1, max - min)
  const y = (s: number): number => Math.round((pad + ((s - min) / span) * (height - 2 * pad)) * 10) / 10
  const x = (i: number): number => Math.round((series.length <= 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (series.length - 1)) * 10) / 10
  const points: ChartGeometry['points'] = []
  let path = ''
  let pen = false
  series.forEach((p, i) => {
    if (p.seconds === null) {
      pen = false
      return
    }
    const point = { x: x(i), y: y(p.seconds), weekStart: p.weekStart, seconds: p.seconds }
    points.push(point)
    path += `${pen ? 'L' : 'M'}${point.x} ${point.y}`
    pen = true
  })
  return { path, points, targetY: targetSeconds === null ? null : y(targetSeconds), min, max }
}

/** "3:12 faster than the target" / "4:30 slower than the target" / "on target". */
export function gapToTarget(predicted: number | null, target: number | null): string | null {
  if (predicted === null || target === null) return null
  const diff = Math.round(predicted - target)
  if (diff === 0) return 'On target'
  return `${formatDuration(Math.abs(diff))} ${diff < 0 ? 'faster' : 'slower'} than the target`
}

// ---- Videos --------------------------------------------------------------------------------------

export const FEEDBACK_LABEL: Record<VideoFeedback, string> = {
  watched: 'Watched',
  'too-easy': 'Too easy',
  'too-hard': 'Too hard',
  'not-useful': 'Not useful',
}

export const FEEDBACK_ORDER: readonly VideoFeedback[] = ['watched', 'too-easy', 'too-hard', 'not-useful']

export const lengthLabel = (min: number | undefined): string => (min === undefined ? '' : min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`)

/** Hostname for display ("www." dropped); empty when the URL does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// ---- Quiz ---------------------------------------------------------------------------------------

export const ANSWER_BUTTONS = [
  { grade: 1, label: 'Again' },
  { grade: 3, label: 'Hard' },
  { grade: 4, label: 'Good' },
  { grade: 5, label: 'Easy' },
] as const

/** "WS2026/algorithms/slides.pdf" -> "slides" */
export function pdfTitle(path: string): string {
  const file = path.split('/').pop() ?? path
  return file.replace(/\.pdf$/i, '')
}

/** Next due date in words: "tomorrow", "in 6 days". */
export function dueIn(days: number): string {
  if (days <= 0) return 'later today'
  if (days === 1) return 'tomorrow'
  return `in ${days} days`
}

/** Deterministic order of the choices of a multiple-choice card (stable per card, not the stored order). */
export function shuffledChoices(choices: readonly string[], seed: string): string[] {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0
  const out = [...choices]
  for (let i = out.length - 1; i > 0; i--) {
    h = (h * 1103515245 + 12345) | 0
    const j = Math.abs(h) % (i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}
