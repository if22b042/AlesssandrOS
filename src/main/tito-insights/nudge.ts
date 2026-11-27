import { DEFAULT_EVIDENCE_RULES, normaliseProcess, type EvidenceRules } from '../../shared/rituals'
import type { NudgeSettings } from '../../shared/tito'
import { siteOf } from './categories'

const MINUTE_MS = 60_000
/** Timer jitter: a tick at 4.95 min counts as 5. */
const TOLERANCE_MIN = 0.1
/** A sample older than this is no evidence of what the person does now (the recorder flushes about once a minute). */
export const FRESH_MS = 4 * MINUTE_MS

/** Windows shell and AlessandrOS itself are never "off plan". */
const NEUTRAL = new Set(['alessandros', 'electron', 'explorer', 'lockapp', 'searchhost', 'startmenuexperiencehost', 'shellexperiencehost', 'taskmgr'])

export interface BlockLike {
  id: string
  title: string
  kind: string
}

export interface CurrentActivity {
  process: string
  title: string
  idle: boolean
  start: string
  end: string
}

/** True when the activity belongs to the block: the kind's evidence rule or the user's allowed list (FR-TIT-06). */
export function isOnPlan(block: BlockLike, activity: Pick<CurrentActivity, 'process' | 'title'>, allowed: Record<string, string[]>, rules: EvidenceRules = DEFAULT_EVIDENCE_RULES): boolean {
  const process = normaliseProcess(activity.process)
  if (NEUTRAL.has(process)) return true
  const title = activity.title.toLowerCase()
  const rule = rules[block.kind as keyof EvidenceRules]
  if (rule) {
    if (rule.processes.some((p) => normaliseProcess(p) === process)) return true
    if (rule.titleIncludes.some((t) => t.length > 0 && title.includes(t.toLowerCase()))) return true
  }
  const site = siteOf(activity.title)?.site
  for (const raw of allowed[block.kind] ?? []) {
    const entry = raw.trim().toLowerCase()
    if (entry === '') continue
    if (normaliseProcess(entry) === process || entry === site || title.includes(entry)) return true
  }
  return false
}

/**
 * Kinds that can be checked at all: those with an evidence rule (the person sits at the PC) or where the user listed what
 * is allowed. A lecture or appointment does not mean "stay at the PC", so it never nudges by itself. Game blocks never nudge (BR-08).
 */
export function isCheckable(block: BlockLike, allowed: Record<string, string[]>, rules: EvidenceRules = DEFAULT_EVIDENCE_RULES): boolean {
  if (block.kind === 'game') return false
  const rule = rules[block.kind as keyof EvidenceRules]
  return (rule !== undefined && (rule.processes.length > 0 || rule.titleIncludes.length > 0)) || (allowed[block.kind]?.length ?? 0) > 0
}

export interface NudgeState {
  blockId: string | null
  /** When the current uninterrupted off-plan stretch began. */
  offPlanSince: number | null
  notifiedAt: number | null
  fullscreenShown: boolean
  /** Block ids snoozed for the rest of the block. */
  snoozed: string[]
}

export const initialNudgeState = (): NudgeState => ({ blockId: null, offPlanSince: null, notifiedAt: null, fullscreenShown: false, snoozed: [] })

export interface NudgeInput {
  now: number
  /** The block active right now, or null. */
  block: BlockLike | null
  /** Latest recorded sample of this device, or null. */
  current: CurrentActivity | null
  /** BR-08: a Giacomo game process is running, or a full-screen app other than AlessandrOS is in front. */
  gameRunning: boolean
  otherFullscreen: boolean
  settings: NudgeSettings
}

export type NudgeStep =
  | { action: 'none' }
  | { action: 'notify'; offPlanMinutes: number }
  | { action: 'fullscreen'; offPlanMinutes: number }

/**
 * One tick (about once a minute). Pure: returns the next state and what to do. Suppression (no block, game block or process,
 * other full-screen app, snooze, disabled, stale or idle sample) resets the off-plan clock, so time spent under a
 * suppression never counts towards a nudge.
 */
export function stepNudge(state: NudgeState, input: NudgeInput): { state: NudgeState; step: NudgeStep } {
  const { now, block, current, settings } = input
  const quiet = (blockId: string | null): { state: NudgeState; step: NudgeStep } => ({
    state: { ...state, blockId, offPlanSince: null, notifiedAt: null, fullscreenShown: false },
    step: { action: 'none' },
  })

  if (!block) return quiet(null)
  // A new block starts clean.
  const base: NudgeState = state.blockId === block.id ? state : { ...state, blockId: block.id, offPlanSince: null, notifiedAt: null, fullscreenShown: false }
  const reset = (): { state: NudgeState; step: NudgeStep } => ({ state: { ...base, offPlanSince: null, notifiedAt: null, fullscreenShown: false }, step: { action: 'none' } })

  if (!settings.enabled || state.snoozed.includes(block.id)) return reset()
  if (block.kind === 'game' || input.gameRunning || input.otherFullscreen) return reset()
  if (!isCheckable(block, settings.allowed)) return reset()
  if (!current || current.idle || now - Date.parse(current.end) > FRESH_MS) return reset()
  if (isOnPlan(block, current, settings.allowed)) return reset()

  const since = base.offPlanSince ?? now
  const minutes = (now - since) / MINUTE_MS
  const next: NudgeState = { ...base, offPlanSince: since }
  if (next.notifiedAt === null) {
    if (minutes + TOLERANCE_MIN >= settings.notifyAfterMin) return { state: { ...next, notifiedAt: now }, step: { action: 'notify', offPlanMinutes: Math.round(minutes) } }
    return { state: next, step: { action: 'none' } }
  }
  if (!next.fullscreenShown && (now - next.notifiedAt) / MINUTE_MS + TOLERANCE_MIN >= settings.fullscreenAfterMin) {
    return { state: { ...next, fullscreenShown: true }, step: { action: 'fullscreen', offPlanMinutes: Math.round(minutes) } }
  }
  return { state: next, step: { action: 'none' } }
}

/** "Back to it": the off-plan clock starts again (escalation can follow later if the person drifts away again). */
export function dismissNudge(state: NudgeState): NudgeState {
  return { ...state, offPlanSince: null, notifiedAt: null, fullscreenShown: false }
}

export function snoozeBlock(state: NudgeState, blockId: string): NudgeState {
  return { ...dismissNudge(state), snoozed: state.snoozed.includes(blockId) ? state.snoozed : [...state.snoozed, blockId] }
}

/** "YouTube" for a recognised site in a browser, else the app name. */
export function activityLabel(activity: Pick<CurrentActivity, 'process' | 'title'>): string {
  const site = siteOf(activity.title)?.site
  const raw = site ?? normaliseProcess(activity.process)
  if (raw === '') return 'another app'
  const known: Record<string, string> = { youtube: 'YouTube', 'x.com': 'X', instagram: 'Instagram', reddit: 'Reddit', netflix: 'Netflix', twitch: 'Twitch' }
  return known[raw] ?? raw.charAt(0).toUpperCase() + raw.slice(1)
}

/** Notification text, e.g. "Study block: Analysis 2. You have been on YouTube for 5 min." */
export function nudgeMessage(block: BlockLike, activity: Pick<CurrentActivity, 'process' | 'title'>, minutes: number): { title: string; body: string } {
  const kind = block.kind.charAt(0).toUpperCase() + block.kind.slice(1)
  return { title: `${kind} block: ${block.title}`, body: `You have been on ${activityLabel(activity)} for ${minutes} min.` }
}
