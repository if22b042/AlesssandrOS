import { useMemo, useState } from 'react'
import { addDays } from '../../shared/plans'
import { useEntities } from '../lib/useEntities'
import { Button } from '../ui'
import { messageOf } from './hooks'
import './plans.css'

export interface WeeklyPlansProps {
  /** Monday of the week shown in the weekly review. */
  weekStart: string
}

/** Weekly review additions: videos watched per learning goal (FR-ORA-44) and the re-plan of the coming week (FR-AL-22). */
export function WeeklyPlans({ weekStart }: WeeklyPlansProps) {
  const goals = useEntities('goal')
  const picks = useEntities('video-pick')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const rows = useMemo(
    () =>
      goals.items
        .map((g) => g.frontmatter)
        .filter((g) => g.goalType === 'learning')
        .map((g) => {
          const mine = picks.items.map((f) => f.frontmatter).filter((v) => v.goalId === g.id && v.week === weekStart)
          return { id: g.id, title: g.title, picked: mine.length, watched: mine.filter((v) => v.feedback !== undefined && v.feedback !== 'not-useful').length }
        }),
    [goals.items, picks.items, weekStart],
  )

  async function replan(): Promise<void> {
    setBusy(true)
    setNote(null)
    try {
      const result = await window.aos.invoke('plans:weekly-replan', { weekStart: addDays(weekStart, 7) })
      setNote(
        result.modelAway
          ? 'Claude is not reachable right now. Try again later.'
          : result.created === 0
            ? 'Nothing to move: next week already looks balanced.'
            : `${result.created} suggestion${result.created === 1 ? '' : 's'} for next week are waiting in Alessandro's morning.`,
      )
    } catch (e) {
      setNote(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pl-section" aria-labelledby="pl-weekly">
      <h2 id="pl-weekly" className="pl-h2">
        Next week
      </h2>
      <div>
        <Button variant="secondary" busy={busy} onClick={() => void replan()}>
          Re-plan next week
        </Button>
      </div>
      {note ? (
        <p className="pl-hint" role="status">
          {note}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="pl-watch">
          {rows.map((r) => (
            <li key={r.id} className="pl-watch-row">
              <span className="pl-block-title">{r.title}</span>
              <span className="pl-block-meta num">{r.picked === 0 ? 'No videos picked' : `${r.watched} of ${r.picked} videos watched`}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
