/** Owner: B6. All AI calls go through this layer (FR-AI-01). */
import type { EntityType, PrivateEntityType } from '../../shared/types'

export type Provider = 'local' | 'claude' | 'opencode'

/** Task types from the SPEC 13 routing table. */
export type AiTaskType =
  | 'thoughts-to-suggestions'
  | 'yesterday-reason'
  | 'catchup-answer'
  | 'schedule-feedback-summary'
  | 'mail-summary'
  | 'mail-classification'
  | 'cis-change-detection'
  | 'tito-categorisation'
  | 'command-parse'
  | 'plan-generation'
  | 'weekly-replan'
  | 'video-recommendations'
  | 'quiz-generation'
  | 'status-update'
  | 'chat-title'
  | 'chat-summary'
  | 'what-would-happen'
  | 'screen-summary'
  | 'screen-ask'
  | 'umberto-digest'
  | 'umberto-ask'
  | 'umberto-lesson'
  | 'umberto-brief'
  | 'umberto-chat-summary'
  | 'umberto-topic'
  | 'umberto-sheet'
  | 'umberto-practice'
  | 'umberto-grade'
  | 'umberto-teach'
  | 'umberto-guide'

/**
 * Where a piece of input came from. Privacy is derived from this by the gate, never declared by the caller:
 * a part whose source is in PRIVATE_ENTITY_TYPES, or any source not explicitly listed as public, is private
 * (default-deny, BR-02).
 */
export type AiInputSource =
  | EntityType
  | PrivateEntityType
  | 'public-web'
  | 'course-material'
  | 'code'
  | 'instruction'
  /** Visible text of a screen ("Ask Claudio about this"). Private by default-deny: deliberately NOT on the gate's allow-list. */
  | 'screen'
  /** The user's Umberto study material (notes, answers, chats, exam info, grades). Public by user decision 2026-12-10: reaches Claude in full. */
  | 'uni-study'

export interface AiInputPart {
  source: AiInputSource
  text: string
}

/** A course PDF Claude may read (Umberto tasks only). `absPath` is validated inside `uni/` by the caller. */
export interface AiAttachment {
  absPath: string
  /** File name inside the staged folder; must match /^[\w .()-]{1,120}\.pdf$/. */
  name: string
}

export interface AiRequest {
  task: AiTaskType
  /** Tagged parts; the gate decides per part what may reach which provider. */
  input: AiInputPart[]
  /** Read-only PDFs for Claude; dropped by the gate unless the task is an Umberto task. */
  attachments?: AiAttachment[]
  /** `false`: when the provider is unavailable, fail at once (`queued` unset) instead of queueing a retry. */
  retry?: false
}

export interface AiResult {
  ok: boolean
  provider: Provider
  /** Model that answered, set only for the OpenCode fallback. */
  model?: string
  output?: string
  /** Set when queued for retry (FR-AI-08) or failed; never contains private content. */
  error?: string
  /** True when the task was not run but queued for a later retry (provider unavailable). */
  queued?: boolean
  durationMs: number
}

export interface ProviderStatus {
  /** Tasks waiting for a retry or a scheduled time. */
  queued: number
  /** Last calm, content-free problem message; cleared by the next success. */
  lastError?: string
}

export interface AiStatus {
  local: ProviderStatus
  claude: ProviderStatus
  /** Umberto tasks run on OpenCode while Claude credits are out; `since` is an ISO time. */
  fallback: { active: boolean; since?: string }
}

export interface AiLayer {
  run(request: AiRequest): Promise<AiResult>
  /** Background batch (FR-AI-06): not started before `notBefore` (epoch ms or Date). Resolves like `run`. */
  schedule(request: AiRequest, notBefore: number | Date): Promise<AiResult>
  status(): AiStatus
}

export interface GatedRequest {
  provider: Provider
  /** What may actually be sent to `provider`. */
  input: string
  reducedByLocal: boolean
  /** Set by the layer (never by callers) for tasks that need Claude's web search: only `video-recommendations`. */
  allowWebSearch?: boolean
  /** Passed by the gate for Umberto tasks routed to Claude only. */
  attachments?: AiAttachment[]
}

/**
 * Contract (BR-02, FR-AI-05): for a request routed to `claude`, every private part (see AiInputSource) MUST be
 * reduced by `local` into a neutral summary first, and only that summary is returned as `input`. Enforced in
 * code; no code path may hand raw private text to the claude provider. Untagged or unknown sources are private.
 */
export interface PrivacyGate {
  prepare(request: AiRequest, provider: Provider): Promise<GatedRequest>
}
