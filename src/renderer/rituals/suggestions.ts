/** Wording and applicability of suggestion cards (pure). Never guilt: plain statements and the reason. */
import type { Suggestion } from '../../shared/types'
import { formatClock } from '../lib/clock'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)

function inner(payload: Record<string, unknown>): Record<string, unknown> {
  const block = payload['block']
  return block !== null && typeof block === 'object' ? (block as Record<string, unknown>) : payload
}

/** Whether Accept can do something on its own; otherwise the card offers Orazio instead. */
export function canApply(s: Pick<Suggestion, 'kind' | 'payload'>): boolean {
  const p = s.payload
  switch (s.kind) {
    case 'new-block':
      return str(inner(p)['title']) !== undefined && str(inner(p)['start']) !== undefined
    case 'calendar-change':
      return str(p['blockId']) !== undefined && str(p['start']) !== undefined && str(p['end']) !== undefined
    case 'todo':
      return str(p['project']) !== undefined && str(p['text']) !== undefined
    case 'recurring-reset':
      return str(p['taskId']) !== undefined
  }
}

const time = (iso: string | undefined): string => {
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isNaN(ms) ? '' : formatClock(ms)
}

/** Resolves an id, also for a virtual occurrence id (`series@date`). */
function lookup(titleOf: (id: string) => string | undefined, id: string | undefined): string | undefined {
  return id === undefined ? undefined : (titleOf(id) ?? titleOf(id.split('@')[0] ?? ''))
}

/** The headline of a card. `titleOf` resolves block and task ids. */
export function describe(s: Pick<Suggestion, 'kind' | 'payload'>, titleOf: (id: string) => string | undefined): string {
  const p = s.payload
  switch (s.kind) {
    case 'new-block': {
      const b = inner(p)
      const at = time(str(b['start']))
      return `Add ${str(b['title']) ?? 'a block'}${at ? ` at ${at}` : ''}`
    }
    case 'calendar-change': {
      const title = lookup(titleOf, str(p['blockId'])) ?? str(p['title']) ?? 'a block'
      const at = time(str(p['start']))
      return at ? `Move ${title} to ${at}` : `Move ${title}`
    }
    case 'todo':
      return `Add to ${str(p['project']) ?? 'a project'}: ${str(p['text']) ?? ''}`
    case 'recurring-reset':
      return `Mark ${lookup(titleOf, str(p['taskId'])) ?? 'a recurring task'} as done`
  }
}
