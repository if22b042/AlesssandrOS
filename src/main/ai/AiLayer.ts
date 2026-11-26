/** Owner: B6. All AI calls go through this layer (FR-AI-01). */
import type { EntityType, PrivateEntityType } from '../../shared/types'

export type Provider = 'local' | 'claude'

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

/**
 * Where a piece of input came from. Privacy is derived from this by the gate, never declared by the caller:
 * a part whose source is in PRIVATE_ENTITY_TYPES, or any source not explicitly listed as public, is private
 * (default-deny, BR-02).
 */
export type AiInputSource = EntityType | PrivateEntityType | 'public-web' | 'course-material' | 'code' | 'instruction'

export interface AiInputPart {
  source: AiInputSource
  text: string
}

export interface AiRequest {
  task: AiTaskType
  /** Tagged parts; the gate decides per part what may reach which provider. */
  input: AiInputPart[]
}

export interface AiResult {
  ok: boolean
  provider: Provider
  output?: string
  /** Set when queued for retry (FR-AI-08) or failed; never contains private content. */
  error?: string
  durationMs: number
}

export interface AiLayer {
  run(request: AiRequest): Promise<AiResult>
}

export interface GatedRequest {
  provider: Provider
  /** What may actually be sent to `provider`. */
  input: string
  reducedByLocal: boolean
}

/**
 * Contract (BR-02, FR-AI-05): for a request routed to `claude`, every private part (see AiInputSource) MUST be
 * reduced by `local` into a neutral summary first, and only that summary is returned as `input`. Enforced in
 * code; no code path may hand raw private text to the claude provider. Untagged or unknown sources are private.
 */
export interface PrivacyGate {
  prepare(request: AiRequest, provider: Provider): Promise<GatedRequest>
}
