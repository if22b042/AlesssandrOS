/** Owner: U4. Pure rules of the command bar: what Enter, Tab and Ctrl+Z do. No DOM. */
import type { CommandAction } from '../../shared/command'

export type EnterIntent = 'wait' | 'execute' | 'confirm' | 'none'

export interface EnterState {
  /** The typed text is non-empty. */
  hasText: boolean
  /** The interpretation on screen belongs to the current text. */
  current: boolean
  /** The interpretation on screen needs a second Enter (FR-AL-42). */
  needsConfirm: boolean
  /** The action is `unknown`. */
  unknown: boolean
  /** The user already pressed Enter once on this interpretation. */
  confirming: boolean
  /** A command is running. */
  busy: boolean
}

/** Enter runs a sure action, asks once for a doubtful one, and never runs an interpretation of older text. */
export function enterIntent(s: EnterState): EnterIntent {
  if (!s.hasText || s.busy) return 'none'
  if (!s.current) return 'wait'
  if (s.unknown) return 'none'
  if (s.needsConfirm && !s.confirming) return 'confirm'
  return 'execute'
}

/** Tab moves to the next reading and wraps around. */
export function cycleIndex(index: number, length: number): number {
  return length <= 1 ? 0 : (index + 1) % length
}

/** Ctrl+Z takes the last command back only while the line is empty; otherwise it is the text field's own undo. */
export function isUndoKey(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, inputEmpty: boolean): boolean {
  return inputEmpty && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'
}

/** Opening something or searching moves the user elsewhere, so the bar closes by itself. */
export function closesAfter(action: CommandAction['action']): boolean {
  return action === 'open' || action === 'search'
}
