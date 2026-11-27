import { describe, expect, it } from 'vitest'
import { taskStatus } from '../../src/shared/tasks'
import { fieldsOf, planEdit } from '../../src/renderer/orazio/recurrence'
import { awayLabel, clampStart, planDrop, resetOnDone, statusText, taskBlockFields, taskMinutes } from '../../src/renderer/orazio/tasks'
import type { Block, Constraint, RecurringTask } from '../../src/shared/types'

const meta = { id: '01JDXK2V8M3QZ7R5T9WBN4C6HA', created: '2026-11-01T10:00:00+01:00', updated: '2026-11-01T10:00:00+01:00', device: 'test' }
const task = (extra: Partial<RecurringTask> = {}): RecurringTask => ({
  ...meta,
  type: 'recurring-task',
  title: 'Water plants',
  interval: { unit: 'days', n: 3 },
  lastReset: '2026-11-02T09:00:00+01:00',
  group: 'Home',
  ...extra,
})
const trip: Block = {
  ...meta,
  id: '01JDXK2V8M3QZ7R5T9WBN4C6HB',
  type: 'block',
  title: 'Trip',
  start: '2026-11-05T08:00:00+01:00',
  end: '2026-11-07T18:00:00+01:00',
  kind: 'other',
  outdoor: false,
  source: 'manual',
  status: 'planned',
  awayFrom: ['Home'],
}
const sleep: Constraint = { ...meta, type: 'constraint', label: 'Sleep', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '23:00', endTime: '07:00', kind: 'sleep' }

describe('planDrop (FR-ORA-19, FR-ORA-21, FR-ORA-16)', () => {
  it('creates a 30 minute block by default and the task duration when set', () => {
    expect(planDrop(task(), [], [], '2026-11-10', 18 * 60)).toEqual({ ok: true, start: '2026-11-10T18:00:00+01:00', end: '2026-11-10T18:30:00+01:00' })
    expect(planDrop(task({ durationMin: 45 }), [], [], '2026-11-10', 18 * 60)).toMatchObject({ ok: true, end: '2026-11-10T18:45:00+01:00' })
    expect(taskMinutes(task())).toBe(30)
  })

  it('refuses inside an away window of the task group, with a note', () => {
    const plan = planDrop(task(), [trip], [], '2026-11-06', 12 * 60)
    expect(plan.ok).toBe(false)
    expect(plan.ok === false && plan.note).toContain('away from Home')
  })

  it('allows other groups, ungrouped tasks, and the moment the trip ends', () => {
    expect(planDrop(task({ group: 'Uni' }), [trip], [], '2026-11-06', 12 * 60).ok).toBe(true)
    const plain = task()
    delete plain.group
    expect(planDrop(plain, [trip], [], '2026-11-06', 12 * 60).ok).toBe(true)
    expect(planDrop(task(), [trip], [], '2026-11-07', 18 * 60).ok).toBe(true)
  })

  it('refuses a task that would run into the trip', () => {
    expect(planDrop(task({ durationMin: 60 }), [trip], [], '2026-11-05', 7 * 60 + 30).ok).toBe(false)
  })

  it('warns, but allows, when it overlaps a fixed window', () => {
    const plan = planDrop(task(), [], [sleep], '2026-11-10', 23 * 60 + 15)
    expect(plan.ok).toBe(true)
    expect(plan.ok && plan.warning).toBeTruthy()
  })
})

describe('task blocks', () => {
  it('builds the block fields from the task', () => {
    expect(taskBlockFields(task(), 'a', 'b')).toEqual({ title: 'Water plants', start: 'a', end: 'b', kind: 'other', outdoor: false, status: 'planned', taskId: meta.id })
  })

  it('keeps a long task inside the day', () => {
    expect(clampStart(23 * 60, 30)).toBe(23 * 60 + 30 - 30)
    expect(clampStart(23 * 60 + 45, 30)).toBe(23 * 60 + 30)
    expect(clampStart(10 * 60, 90)).toBe(10 * 60)
  })

  it('resets only when a linked block newly becomes done, to its end', () => {
    const after = { status: 'done' as const, end: '2026-11-10T18:30:00+01:00', taskId: meta.id }
    expect(resetOnDone({ status: 'planned' }, after, '2026-11-02T09:00:00+01:00')).toBe(after.end)
    expect(resetOnDone({ status: 'done' }, after, '2026-11-02T09:00:00+01:00')).toBeNull()
    expect(resetOnDone({ status: 'planned' }, { ...after, status: 'skipped' }, '2026-11-02T09:00:00+01:00')).toBeNull()
    expect(resetOnDone({ status: 'planned' }, { status: 'done', end: after.end }, '2026-11-02T09:00:00+01:00')).toBeNull()
    expect(resetOnDone({ status: 'planned' }, after, '2026-11-11T09:00:00+01:00')).toBeNull()
  })
})

describe('status text', () => {
  it('says Frozen with the group and the end of the trip, and Due when due', () => {
    expect(statusText(task(), taskStatus(task(), [trip], '2026-11-06T12:00:00+01:00'))).toBe('Frozen: you are away from Home until Sat 18:00')
    expect(statusText(task(), taskStatus(task(), [], '2026-11-20T12:00:00+01:00'))).toBe('Due')
    expect(statusText(task(), taskStatus(task(), [], '2026-11-03T09:00:00+01:00'))).toBe('2 d 0 h left')
  })

  it('labels away blocks', () => {
    expect(awayLabel(trip)).toBe('Away from Home')
    expect(awayLabel({})).toBeNull()
  })
})

describe('away in the block editor fields', () => {
  it('round-trips awayFrom and drops it when cleared', () => {
    const fields = fieldsOf(trip)
    expect(fields.awayFrom).toEqual(['Home'])
    const kept = planEdit({ target: trip, series: undefined, fields, scope: 'this', newId: () => 'x' })
    expect(kept.put[0]?.awayFrom).toEqual(['Home'])
    const cleared = { ...fields }
    delete cleared.awayFrom
    expect(planEdit({ target: trip, series: undefined, fields: cleared, scope: 'this', newId: () => 'x' }).put[0]).not.toHaveProperty('awayFrom')
  })
})
