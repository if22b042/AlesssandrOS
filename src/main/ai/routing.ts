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
}

export const AI_TASKS = Object.keys(ROUTING) as AiTaskType[]

export function isAiTask(value: unknown): value is AiTaskType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROUTING, value)
}
