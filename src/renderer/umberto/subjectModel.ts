/** Pure helpers of the subject page. */
import type { ExamView, SubjectView, UniFile } from '../../main/umberto/types'
import { REFRESH_LABEL, TOPIC_STATE_LABELS, type TopicStateName } from '../../shared/umberto'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000

/** `today`, `tomorrow`, `9 days`; an exam in the past reads `passed`. Dates are `YYYY-MM-DD`. */
export function examCountdown(date: string, today: string): string {
  const days = Math.round(dayNumber(date) - dayNumber(today))
  if (days < 0) return 'passed'
  if (days === 0) return 'today'
  return days === 1 ? 'tomorrow' : `${days} days`
}

/** `12 Feb`. */
export function shortDate(date: string): string {
  const [, m, d] = date.split('-')
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? ''}`
}

/** `12 Feb · 9 days`. */
export const examLabel = (date: string, today: string): string => `${shortDate(date)} · ${examCountdown(date, today)}`
/** The nearest exam that has not passed. */
export function nextExam(exams: readonly ExamView[]): ExamView | null {
  return [...exams].filter((e) => e.daysLeft >= 0).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null
}

export type ChipTone = 'quiet' | 'warm' | 'good'
const TONES: Record<TopicStateName, ChipTone> = { new: 'quiet', seen: 'quiet', 'can-explain': 'warm', 'exam-ready': 'good' }

/** Label and calm tone of a topic state; `refresh` is a separate quiet note, never a state of its own. */
export function stateChip(state: TopicStateName, refresh: boolean): { label: string; tone: ChipTone; refresh: string | null } {
  return { label: TOPIC_STATE_LABELS[state], tone: TONES[state], refresh: refresh ? REFRESH_LABEL : null }
}

/** `Being read` only while the lecture is in the digest queue; otherwise a neutral `Not read yet`. */
export function digestWord(status: SubjectView['lectures'][number]['digest'], queued = false): string {
  if (status === 'current') return 'Read'
  if (status === 'text-only') return 'Text only for now'
  return queued ? 'Being read' : 'Not read yet'
}

const KEY = 'umberto.subject'
type Store = Pick<Storage, 'getItem' | 'setItem'>

export function rememberSubject(store: Store, course: string): void {
  try {
    store.setItem(KEY, course)
  } catch {
    /* storage unavailable: not remembered */
  }
}

export function recalledSubject(store: Store): string | null {
  try {
    return store.getItem(KEY)
  } catch {
    return null
  }
}

/** The minimal file the reader needs, from a path relative to `uni/` (lecture and topic links). */
export const fileFromPath = (path: string): UniFile => ({
  name: path.split('/').pop() ?? path,
  path,
  kind: 'pdf',
  size: 0,
  modified: '',
  badge: null,
  removed: false,
  fromMoodle: false,
  notes: 0,
})
