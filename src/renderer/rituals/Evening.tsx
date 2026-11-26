import { useCallback, useMemo, useState } from 'react'
import type { ReviewBlock, ReviewStatus } from '../../main/rituals/types'
import { navigate } from '../app/useRoute'
import { formatClock, minutesOfDay, wallClock } from '../lib/clock'
import { todaysBlocks } from '../lib/today'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, ErrorState, Skeleton } from '../ui'
import { alarmTime, duration, figure, shiftDate, sleepStartingOn, STATUS_LABEL } from './format'
import { messageOf, useAsync } from './useAsync'

type Choice = 'done' | 'partly' | 'skipped'
const CHOICES: readonly Choice[] = ['done', 'partly', 'skipped']

function Figure({ label, minutes }: { label: string; minutes: number }) {
  return (
    <p className="rt-figure">
      <span className="rt-figure-label">{label}</span>
      <span className="rt-figure-value num">
        {figure(minutes)}
        <span className="rt-figure-unit"> h</span>
      </span>
    </p>
  )
}

/** FR-AL-11..13: today's blocks pre-ticked from evidence, tomorrow, the alarm line. Meant to take under a minute. */
export function Evening() {
  const now = useNow(60_000)
  const today = wallClock(now).date
  const load = useCallback(() => window.aos.invoke('rituals:day-review', { date: today, refresh: true }), [today])
  const review = useAsync(load)
  const blocks = useEntities('block')
  const constraints = useEntities('constraint')
  const [overrides, setOverrides] = useState<Record<string, ReviewStatus>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)

  const tomorrowNoon = Date.parse(`${shiftDate(today, 1)}T12:00:00Z`)
  const tomorrow = useMemo(() => todaysBlocks(blocks.items.map((b) => b.frontmatter), tomorrowNoon), [blocks.items, tomorrowNoon])
  const first = tomorrow[0]
  const fixed = tomorrow.find((b) => b.kind === 'appointment' || b.kind === 'lecture')
  const alarm = useMemo(
    () => (first ? alarmTime(minutesOfDay(Date.parse(first.start)), sleepStartingOn(constraints.items.map((c) => c.frontmatter), today)) : null),
    [first, constraints.items, today],
  )

  async function correct(b: ReviewBlock, status: Choice): Promise<void> {
    const before = overrides[b.id]
    setOverrides((o) => ({ ...o, [b.id]: status }))
    setFailure(null)
    try {
      await window.aos.invoke('rituals:set-status', { blockId: b.id, status })
    } catch (e) {
      setOverrides((o) => {
        const next = { ...o }
        if (before) next[b.id] = before
        else delete next[b.id]
        return next
      })
      setFailure(messageOf(e))
    }
  }

  async function finish(): Promise<void> {
    await window.aos.invoke('rituals:mark', { event: 'ritual' }).catch(() => undefined)
    setFinished(true)
  }

  return (
    <div className="rt-body">
      <section className="rt-section" aria-labelledby="rt-evening-today">
        <h2 id="rt-evening-today">Today</h2>
        {review.state === 'loading' ? (
          <Skeleton height="8rem" />
        ) : review.state === 'error' || !review.data ? (
          <ErrorState title="Today's blocks did not load." detail={review.error} onRetry={review.reload} />
        ) : review.data.blocks.length === 0 ? (
          <p className="rt-quiet">Nothing was planned today.</p>
        ) : (
          <>
            <div className="rt-figures">
              <Figure label="Planned" minutes={review.data.plannedMinutes} />
              <Figure label="Done" minutes={review.data.doneMinutes} />
            </div>
            <ul className="rt-rows">
              {review.data.blocks.map((b) => {
                const status = overrides[b.id] ?? b.status
                return (
                  <li key={b.id} className="rt-row rt-row-check">
                    <span className="rt-row-title">{b.title}</span>
                    <span className="rt-row-meta num">
                      {formatClock(Date.parse(b.start))}, {duration(b.minutes)}
                    </span>
                    {status === 'later' ? (
                      <span className="rt-row-status" data-status="later">
                        {STATUS_LABEL.later}
                      </span>
                    ) : (
                      <div className="rt-choices" role="group" aria-label={`Status of ${b.title}`}>
                        {CHOICES.map((c) => (
                          <button key={c} type="button" className="rt-choice" aria-pressed={status === c} onClick={() => void correct(b, c)}>
                            {STATUS_LABEL[c]}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {failure ? (
          <p className="rt-error" role="alert">
            {failure}
          </p>
        ) : null}
      </section>

      <section className="rt-section" aria-labelledby="rt-tomorrow">
        <h2 id="rt-tomorrow">Tomorrow</h2>
        {blocks.state === 'loading' ? (
          <Skeleton height="4rem" />
        ) : blocks.state === 'error' ? (
          <ErrorState title="Tomorrow did not load." detail={blocks.error} onRetry={blocks.reload} />
        ) : tomorrow.length === 0 ? (
          <p className="rt-quiet">Nothing planned tomorrow.</p>
        ) : (
          <>
            <ul className="rt-rows">
              {tomorrow.slice(0, 3).map((b) => (
                <li key={b.id} className="rt-row">
                  <span className="rt-row-title">{b.title}</span>
                  <span className="rt-row-meta num">{formatClock(Date.parse(b.start))}</span>
                </li>
              ))}
            </ul>
            {fixed ? (
              <p className="rt-quiet">
                First fixed appointment: {fixed.title} at {formatClock(Date.parse(fixed.start))}.
              </p>
            ) : null}
            {alarm ? (
              <p className="rt-alarm">
                Set your phone alarm for <span className="rt-alarm-time num">{alarm.text}</span>
              </p>
            ) : null}
            {alarm?.cutsSleep ? <p className="rt-quiet">That is earlier than your sleep window ends. Move it in Orazio if you prefer.</p> : null}
          </>
        )}
      </section>

      <div className="rt-actions">
        {finished ? (
          <>
            <p className="rt-note" role="status">
              Buonanotte. Rest well.
            </p>
            <Button variant="secondary" onClick={() => navigate('home')}>
              Back to Home
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => void finish()}>
            Done for today
          </Button>
        )}
      </div>
    </div>
  )
}
