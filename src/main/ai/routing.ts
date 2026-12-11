import type { AiTaskType, Provider } from './AiLayer'

/** SPEC 13 / FR-AI-04 routing table. `Record<AiTaskType, ...>` makes a missing or extra task a compile error. */
export const ROUTING: Record<AiTaskType, Provider> = {
  'thoughts-to-suggestions': 'local',
  'yesterday-reason': 'local',
  'catchup-answer': 'local',
  'schedule-feedback-summary': 'local',
  'mail-summary': 'local',
  'mail-classification': 'local',
  'cis-change-detection': 'local',
  'tito-categorisation': 'local',
  'command-parse': 'local',
  'plan-generation': 'claude',
  'weekly-replan': 'claude',
  'video-recommendations': 'claude',
  'quiz-generation': 'claude',
  'status-update': 'claude',
  'chat-title': 'claude',
  'chat-summary': 'claude',
  'what-would-happen': 'claude',
  'screen-summary': 'local',
  'screen-ask': 'claude',
  'umberto-digest': 'claude',
  'umberto-ask': 'claude',
  'umberto-lesson': 'claude',
  'umberto-brief': 'claude',
  'umberto-chat-summary': 'claude',
  'umberto-topic': 'claude',
  'umberto-sheet': 'claude',
  'umberto-practice': 'claude',
  'umberto-grade': 'claude',
  'umberto-teach': 'claude',
  'umberto-guide': 'claude',
}

/** Umberto study tasks: their 'uni-study' input goes to Claude in full (user decision 2026-12-10). */
export const UMBERTO_TASKS: ReadonlySet<AiTaskType> = new Set<AiTaskType>([
  'umberto-digest',
  'umberto-ask',
  'umberto-lesson',
  'umberto-brief',
  'umberto-chat-summary',
  'umberto-topic',
  'umberto-sheet',
  'umberto-practice',
  'umberto-grade',
  'umberto-teach',
  'umberto-guide',
  'quiz-generation',
])

export const AI_TASKS = Object.keys(ROUTING) as AiTaskType[]

export function isAiTask(value: unknown): value is AiTaskType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROUTING, value)
}
