/**
 * Privacy gate (BR-02, FR-AI-05, NFR-SEC-01). Default-deny: a part is public only if its source is on the explicit
 * allow-list. Private text routed to Claude is replaced by a neutral summary from the local model, and the summary
 * is checked for leaks; on failure the request is rejected, never sent raw.
 */
import { ENTITY_SCHEMAS, PRIVATE_ENTITY_TYPES } from '../../shared/types'
import type { AiInputPart, AiRequest, AiTaskType, GatedRequest, PrivacyGate, Provider } from './AiLayer'
import { PrivacyError } from './errors'
import { neutralSummaryPrompt } from './prompts'
import { UMBERTO_TASKS } from './routing'

const PRIVATE_TYPES: ReadonlySet<string> = new Set(PRIVATE_ENTITY_TYPES)

/** Explicit public allow-list: non-private entity types plus these tags ('uni-study' is task-aware, see isPrivateSource). Everything else is private. */
const PUBLIC_SOURCES: ReadonlySet<string> = new Set([
  'public-web',
  'course-material',
  'code',
  'instruction',
  ...Object.keys(ENTITY_SCHEMAS).filter((t) => !PRIVATE_TYPES.has(t)),
])

/** 'uni-study' is public only for Umberto tasks (user decision 2026-12-10); for any other task it is private. */
export function isPrivateSource(source: unknown, task?: AiTaskType): boolean {
  if (source === 'uni-study') return task === undefined || !UMBERTO_TASKS.has(task)
  return typeof source !== 'string' || PRIVATE_TYPES.has(source) || !PUBLIC_SOURCES.has(source)
}

// ---- leak check ----------------------------------------------------------------------------------

const RUN = 6
const MAX_SUMMARY_WORDS = 80

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
}

function grams(w: string[], n: number): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '))
  return out
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu
const PHONE = /\+?\d[\d\s().-]{5,}\d/g

function trimTail(s: string): string {
  return s.replace(/[.,;:!?]+$/, '')
}

/** True if `summary` shares a >= 6-word run, an e-mail, a URL or a phone number with `privateText`. */
export function leaksPrivateText(privateText: string, summary: string): boolean {
  const pw = words(privateText)
  const sw = words(summary)
  // Texts shorter than 6 words (but >= 3) must not be reproduced whole; shorter ones carry no run to test.
  const n = Math.min(RUN, pw.length)
  if (n >= 3) {
    const ps = grams(pw, n)
    for (const g of grams(sw, n)) if (ps.has(g)) return true
  }
  const lowSummary = summary.toLowerCase()
  for (const m of privateText.match(EMAIL) ?? []) if (lowSummary.includes(m.toLowerCase())) return true
  for (const m of privateText.match(URL_RE) ?? []) {
    const u = trimTail(m.toLowerCase())
    if (u && lowSummary.includes(u)) return true
  }
  const summaryDigits = summary.replace(/\D/g, '')
  for (const m of privateText.match(PHONE) ?? []) {
    const d = m.replace(/\D/g, '')
    if (d.length >= 7 && summaryDigits.includes(d)) return true
  }
  return false
}

// ---- gate ----------------------------------------------------------------------------------------

export interface Summariser {
  /** Runs the local model. Throws ProviderUnavailableError when the local model is down (the task is then queued). */
  complete(prompt: string): Promise<{ text: string }>
}

function label(part: AiInputPart, task: AiTaskType): string {
  return isPrivateSource(part.source, task) ? 'private-data-summary' : part.source
}

function join(blocks: { label: string; text: string }[]): string {
  return blocks.map((b) => `[${b.label}]\n${b.text}`).join('\n\n')
}

export function createPrivacyGate(local: Summariser): PrivacyGate {
  async function neutralSummary(privateText: string): Promise<string> {
    for (const strict of [false, true]) {
      const raw = (await local.complete(neutralSummaryPrompt(privateText, strict))).text
      const summary = raw.trim().split(/\s+/).slice(0, MAX_SUMMARY_WORDS).join(' ')
      if (summary && !leaksPrivateText(privateText, summary)) return summary
    }
    throw new PrivacyError()
  }

  return {
    async prepare(request: AiRequest, provider: Provider): Promise<GatedRequest> {
      const parts: unknown[] = Array.isArray(request.input) ? request.input : []
      const typed = parts.filter(
        (p): p is AiInputPart => typeof p === 'object' && p !== null && typeof (p as { text?: unknown }).text === 'string',
      )
      if (provider === 'local') {
        return {
          provider,
          input: join(typed.map((p) => ({ label: typeof p.source === 'string' ? p.source : 'unknown', text: p.text }))),
          reducedByLocal: false,
        }
      }
      const blocks: { label: string; text: string }[] = []
      let reduced = false
      for (const part of typed) {
        if (!isPrivateSource(part.source, request.task)) {
          blocks.push({ label: label(part, request.task), text: part.text })
        } else if (part.text.trim()) {
          blocks.push({ label: label(part, request.task), text: await neutralSummary(part.text) })
          reduced = true
        }
      }
      const attachments = UMBERTO_TASKS.has(request.task) && request.attachments?.length ? request.attachments : undefined
      return { provider, input: join(blocks), reducedByLocal: reduced, ...(attachments ? { attachments } : {}) }
    },
  }
}
