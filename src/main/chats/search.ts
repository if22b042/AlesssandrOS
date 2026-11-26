import type { ChatOrg } from './org'
import type { ChatSession } from './types'

/** Case-insensitive substring match on title, generated summary, summary line, first user text and project. */
export function searchChats(sessions: readonly ChatSession[], org: ChatOrg | null, query: string): ChatSession[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...sessions]
  return sessions.filter((s) => {
    const gen = org?.getGenerated(s.id, s.lastAt)
    const fields = [org?.titleOf(s), gen?.summary, s.summaryLine, s.firstUserText, s.project]
    return fields.some((f) => typeof f === 'string' && f.toLowerCase().includes(q))
  })
}
