import { describe, expect, it } from 'vitest'
import { AI_TASKS, ROUTING, isAiTask } from '../../../src/main/ai/routing'

/** SPEC 13 table, written out independently of the implementation. */
const EXPECTED: Record<string, 'local' | 'claude'> = {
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

describe('routing table', () => {
  it('covers every task exactly once and matches SPEC 13', () => {
    expect(new Set(AI_TASKS).size).toBe(AI_TASKS.length)
    expect([...AI_TASKS].sort()).toEqual(Object.keys(EXPECTED).sort())
    expect(ROUTING).toEqual(EXPECTED)
  })

  it('command parsing defaults to local', () => {
    expect(ROUTING['command-parse']).toBe('local')
  })

  it('isAiTask rejects inherited and unknown names', () => {
    expect(isAiTask('chat-title')).toBe(true)
    expect(isAiTask('toString')).toBe(false)
    expect(isAiTask('nope')).toBe(false)
    expect(isAiTask(undefined)).toBe(false)
  })
})
