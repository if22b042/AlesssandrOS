/** Recurring tasks in the calendar (FR-ORA-19..21): drop checks, the block a task becomes, status text. Pure. */
import { awayWindows, isDoneStatus, type TaskStatus } from '../../shared/tasks'
import { overlapsConstraint } from '../../shared/time'
import type { Block, Constraint, RecurringTask } from '../../shared/types'
import { describeCountdown } from '../lib/clock'
import { dateOf, formatTime, isoAt, minutesOf } from './dates'
import { weekdayLabel } from './format'

export const DEFAULT_TASK_MIN = 30

export const taskMinutes = (task: RecurringTask): number => task.durationMin ?? DEFAULT_TASK_MIN

export type DropPlan = { ok: true; start: string; end: string; warning?: string } | { ok: false; note: string }

/**
 * Whether a task may be placed at `startMin` on `date`. Refused inside an away window of its group (FR-ORA-21);
 * allowed with a warning when it overlaps a fixed window such as sleep or meals (FR-ORA-16).
 */
export function planDrop(task: RecurringTask, blocks: Block[], constraints: Constraint[], date: string, startMin: number): DropPlan {
  const start = isoAt(date, startMin)
  const end = isoAt(date, startMin + taskMinutes(task))
  if (task.group !== undefined && awayWindows(blocks, task.group, start, end).length > 0) {
    return { ok: false, note: `Not placed: you are away from ${task.group} then. Pick a time when you are home.` }
  }
  if (overlapsConstraint(start, end, constraints)) {
    return { ok: true, start, end, warning: 'Scheduled, but it overlaps one of your fixed windows (sleep, meals). Move it if that is not what you want.' }
  }
  return { ok: true, start, end }
}

/** Fields of the block a dropped task becomes. */
export function taskBlockFields(task: RecurringTask, start: string, end: string) {
  return { title: task.title, start, end, kind: 'other' as const, outdoor: false, status: 'planned' as const, taskId: task.id }
}

/** Latest start so the task still ends by midnight, on the 15 minute grid. */
export function clampStart(startMin: number, durationMin: number): number {
  return Math.max(0, Math.min(startMin, Math.floor((1440 - durationMin) / 15) * 15))
}

/** "Due", "3 d 4 h left", or "Frozen: you are away from Home until Sun 18:00". */
export function statusText(task: RecurringTask, status: TaskStatus): string {
  if (status.state === 'frozen' && status.awayUntil !== undefined) {
    const when = `${weekdayLabel(dateOf(status.awayUntil))} ${formatTime(minutesOf(status.awayUntil))}`
    return `Frozen: you are away from ${task.group ?? 'there'} until ${when}`
  }
  return status.state === 'due' ? 'Due' : `${describeCountdown(status.countdown)} left`
}

/** "Away from Home, Uni" for a block with `awayFrom`; null otherwise. */
export function awayLabel(block: Pick<Block, 'awayFrom'>): string | null {
  return block.awayFrom && block.awayFrom.length > 0 ? `Away from ${block.awayFrom.join(', ')}` : null
}

/** The new `lastReset` when a block moves to done, or null when nothing should change. */
export function resetOnDone(before: Pick<Block, 'status'>, after: Pick<Block, 'status' | 'end' | 'taskId'>, lastReset: string): string | null {
  if (after.taskId === undefined || !isDoneStatus(after.status) || isDoneStatus(before.status)) return null
  return Date.parse(after.end) > Date.parse(lastReset) ? after.end : null
}
