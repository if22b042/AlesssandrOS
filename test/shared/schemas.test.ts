import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import {
  ENTITY_SCHEMAS,
  PRIVATE_ENTITY_TYPES,
  recurrenceRuleSchema,
  type EntityType,
} from '../../src/shared/types'

const base = {
  id: '01JDXK2V8M3QZ7R5T9WBN4C6HA',
  created: '2026-11-26T10:12+01:00',
  updated: '2026-11-26T10:12+01:00',
  device: 'main-pc',
}

/** Synthetic valid frontmatter per entity type (block adapted from SPEC 14.3). */
const samples: Record<EntityType, Record<string, unknown>> = {
  block: {
    ...base,
    type: 'block',
    title: 'Run 8 km easy',
    start: '2026-12-01T07:00+01:00',
    end: '2026-12-01T07:50+01:00',
    goal: 'half-marathon-2027',
    kind: 'training',
    outdoor: true,
    source: 'plan',
    status: 'planned',
  },
  milestone: { ...base, type: 'milestone', title: 'Exam', date: '2027-02-10' },
  goal: {
    ...base,
    type: 'goal',
    title: 'Half marathon',
    colour: 'goal-4',
    goalType: 'athletic',
    startDate: '2026-11-01',
    targetValue: { kind: 'time', value: '1:45:00' },
  },
  'recurring-task': {
    ...base,
    type: 'recurring-task',
    title: 'Water plants',
    interval: { unit: 'days', n: 3 },
    lastReset: '2026-11-25T09:00+01:00',
  },
  constraint: {
    ...base,
    type: 'constraint',
    label: 'Sleep',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    startTime: '23:00',
    endTime: '07:00',
    kind: 'sleep',
  },
  thought: { ...base, type: 'thought', date: '2026-11-26', thoughts: ['a', 'b', 'c'] },
  review: { ...base, type: 'review', kind: 'daily', rangeStart: '2026-11-25', rangeEnd: '2026-11-25', private: true },
  feedback: { ...base, type: 'feedback', target: 'schedule', text: 'Mornings are too early', private: true },
  command: { ...base, type: 'command', raw: 'move run to 18:00' },
  'mail-day': {
    ...base,
    type: 'mail-day',
    date: '2026-12-01',
    items: [{ account: 'gmail', messageId: '<a@b>', from: 'Example', subject: 'Hello', date: '2026-12-01T08:00+01:00', summary: 'A test mail.', importance: 'normal' }],
    private: true,
  },
  workout: {
    ...base,
    type: 'workout',
    sport: 'lifting',
    title: 'Push day',
    start: '2026-12-01T18:00+01:00',
    sets: [
      { exercise: 'Bench press', reps: 5, weightKg: 80, rpe: 8 },
      { exercise: 'Bench press', reps: 5, weightKg: 82.5 },
    ],
    splits: [],
    private: true,
  },
  suggestion: {
    ...base,
    type: 'suggestion',
    kind: 'new-block',
    reason: 'block skipped twice',
    payload: { title: 'Run' },
    state: 'pending',
  },
  plan: { ...base, type: 'plan', kind: 'study', goalId: 'g1', milestoneId: 'm1', createdBlocks: [], status: 'preview' },
  'quiz-card': {
    ...base,
    type: 'quiz-card',
    pdfPath: 'WS2026/algorithms/slides.pdf',
    page: 3,
    question: 'What is the worst case of quicksort?',
    answer: 'Quadratic time',
    ease: 2.5,
    intervalDays: 0,
    due: '2026-12-01',
    history: [],
  },
  'video-pick': {
    ...base,
    type: 'video-pick',
    goalId: 'g1',
    week: '2026-11-23',
    title: 'Intro to carbon chains',
    channel: 'Example Channel',
    url: 'https://example.com/watch?v=1',
    why: 'Covers the basics',
  },
  settings: {
    ...base,
    type: 'settings',
    autostart: true,
    escapeHotkey: 'Win+Esc',
    timeZone: 'Europe/Vienna',
    localModel: 'example-7b',
    titoExclude: [],
  },
}

describe.each(Object.keys(ENTITY_SCHEMAS) as EntityType[])('%s schema', (type) => {
  const schema = ENTITY_SCHEMAS[type]

  it('accepts a valid example', () => {
    expect(schema.safeParse(samples[type]).success).toBe(true)
  })

  it('rejects a missing id', () => {
    const withoutId = { ...samples[type] }
    delete withoutId['id']
    expect(schema.safeParse(withoutId).success).toBe(false)
  })

  it('rejects a bad date', () => {
    expect(schema.safeParse({ ...samples[type], updated: '2026-13-45T99:00+01:00' }).success).toBe(false)
  })
})

describe('entity details', () => {
  it('accepts a freshly generated ULID', () => {
    expect(ENTITY_SCHEMAS.block.safeParse({ ...samples.block, id: ulid() }).success).toBe(true)
  })

  it('rejects the short placeholder id from the spec example', () => {
    expect(ENTITY_SCHEMAS.block.safeParse({ ...samples.block, id: '01JDXK2V8M3Q' }).success).toBe(false)
  })

  it('rejects more than 3 thoughts', () => {
    expect(ENTITY_SCHEMAS.thought.safeParse({ ...samples.thought, thoughts: ['1', '2', '3', '4'] }).success).toBe(false)
  })

  it('requires private: true on reviews and feedback', () => {
    expect(ENTITY_SCHEMAS.review.safeParse({ ...samples.review, private: false }).success).toBe(false)
    expect(ENTITY_SCHEMAS.feedback.safeParse({ ...samples.feedback, private: false }).success).toBe(false)
  })

  it('requires a reason on suggestions (BR-09)', () => {
    expect(ENTITY_SCHEMAS.suggestion.safeParse({ ...samples.suggestion, reason: '' }).success).toBe(false)
  })

  it('validates recurrence rules', () => {
    const rule = { freq: 'weekly', interval: 1, byWeekday: [1, 3], count: 10, exceptions: ['2026-12-24'] }
    expect(recurrenceRuleSchema.safeParse(rule).success).toBe(true)
    expect(recurrenceRuleSchema.safeParse({ ...rule, until: '2027-01-31' }).success).toBe(false)
    expect(recurrenceRuleSchema.safeParse({ ...rule, exceptions: ['2026-02-30'] }).success).toBe(false)
  })

  it('lists private types for the privacy gate (BR-02)', () => {
    expect(PRIVATE_ENTITY_TYPES).toEqual(['thought', 'review', 'feedback', 'workout', 'command', 'suggestion', 'mail-day', 'quiz-card', 'tito', 'mail-summary'])
  })
})
