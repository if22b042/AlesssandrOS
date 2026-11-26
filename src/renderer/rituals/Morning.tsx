import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DayReview, RitualMode } from '../../main/rituals/types'
import type { Block, EntityFile, Suggestion, ThoughtDay } from '../../shared/types'
import { navigate } from '../app/useRoute'
import { ulid } from 'ulid'
import { formatClock, formatDate, wallClock } from '../lib/clock'
import { goalVar } from '../lib/dayLine'
import { todaysBlocks } from '../lib/today'
import { useEntities } from '../lib/useEntities'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { Celebration } from './Celebration'
import { duration, figure, shiftDate, STATUS_LABEL } from './format'
import { canApply, describe } from './suggestions'
import { messageOf, useAsync } from './useAsync'

export function Morning({ mode }: { mode: RitualMode | null }) {
  const now = useNow(60_000)
  const today = mode?.today ?? wallClock(now).date
  const [suggestState, setSuggestState] = useState<'idle' | 'working' | 'away'>('working')

  const requestSuggestions = useCallback(async () => {
    try {
      const result = await window.aos.invoke('rituals:suggest', { date: today })
      setSuggestState(result.modelAway ? 'away' : 'idle')
    } catch {
      setSuggestState('away')
    }
  }, [today])

  useEffect(() => {
    void window.aos.invoke('rituals:mark', { event: 'ritual' }).catch(() => undefined)
    window.aos
      .invoke('rituals:suggest', { date: today })
      .then((result) => setSuggestState(result.modelAway ? 'away' : 'idle'))
      .catch(() => setSuggestState('away'))
  }, [today])

  return (
    <div className="rt-body">
      {mode?.celebrate ? <Celebration reason={mode.celebrateReason} /> : null}
      <p className="screen-sub">
        {formatDate(now)}
        {mode ? `. Kept it up ${mode.consistency.kept} of the last ${mode.consistency.windowDays} days.` : ''}
      </p>
      <Yesterday date={shiftDate(today, -1)} />
      <Thoughts date={today} onSaved={() => {
          setSuggestState('working')
          void requestSuggestions()
        }} />
      <Suggestions state={suggestState} />
      <Today now={now} today={today} />
    </div>
  )
}

function Yesterday({ date }: { date: string }) {
  const load = useCallback(() => window.aos.invoke('rituals:day-review', { date }), [date])
  const review = useAsync(load)
  return (
    <section className="rt-section" aria-labelledby="rt-yesterday">
      <h2 id="rt-yesterday">Yesterday</h2>
      {review.state === 'loading' ? (
        <div className="rt-loading">
          <Skeleton height="5rem" />
          <Skeleton height="6rem" />
        </div>
      ) : review.state === 'error' || !review.data ? (
        <ErrorState title="Yesterday did not load." detail={review.error} onRetry={review.reload} />
      ) : (
        <YesterdayBody review={review.data} />
      )}
    </section>
  )
}

export function YesterdayBody({ review }: { review: DayReview }) {
  if (review.blocks.length === 0) return <p className="rt-quiet">Nothing was planned yesterday.</p>
  return (
    <div className="rt-yesterday">
      <div className="rt-figures">
        <Figure label="Planned" minutes={review.plannedMinutes} />
        <Figure label="Done" minutes={review.doneMinutes} />
      </div>
      <ul className="rt-rows">
        {review.blocks.map((b) => (
          <li key={b.id} className="rt-row" style={{ '--row-colour': goalVar(undefined) } as React.CSSProperties}>
            <span className="rt-row-title">{b.title}</span>
            <span className="rt-row-meta num">{formatClock(Date.parse(b.start))}</span>
            <span className="rt-row-status" data-status={b.status}>
              {STATUS_LABEL[b.status]}
            </span>
          </li>
        ))}
      </ul>
      <div className="rt-sinks">
        <h3>Where the time went instead</h3>
        {review.sinks.length > 0 ? (
          <ol className="rt-rows">
            {review.sinks.map((s) => (
              <li key={s.label} className="rt-row rt-row-sink">
                <span className="rt-row-title">{s.label}</span>
                <span className="rt-row-meta num">{duration(s.minutes)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rt-quiet">{review.hasActivity ? 'Nothing stood out.' : 'Tito has no activity for that day.'}</p>
        )}
        {review.reason ? <p className="rt-reason">{review.reason}</p> : null}
      </div>
    </div>
  )
}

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

function Thoughts({ date, onSaved }: { date: string; onSaved: () => void }) {
  const thoughts = useEntities('thought', { where: { date } })
  const file = thoughts.items.find((t) => t.frontmatter.date === date)
  return (
    <section className="rt-section" aria-labelledby="rt-thoughts">
      <h2 id="rt-thoughts">Three thoughts</h2>
      {thoughts.state === 'loading' ? (
        <Skeleton height="9rem" />
      ) : thoughts.state === 'error' ? (
        <ErrorState title="Your thoughts did not load." detail={thoughts.error} onRetry={thoughts.reload} />
      ) : (
        <ThoughtsForm key={file?.frontmatter.id ?? 'new'} date={date} file={file} onSaved={onSaved} />
      )}
    </section>
  )
}

function ThoughtsForm({ date, file, onSaved }: { date: string; file: EntityFile<ThoughtDay> | undefined; onSaved: () => void }) {
  const [values, setValues] = useState<string[]>(() => [0, 1, 2].map((i) => file?.frontmatter.thoughts[i] ?? ''))
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function save(): Promise<void> {
    const filled = values.map((v) => v.trim()).filter(Boolean)
    if (filled.length === 0 && !file) {
      setNote('Nothing to save today. That is fine.')
      return
    }
    setBusy(true)
    setNote(null)
    try {
      const at = new Date().toISOString()
      const base = file?.frontmatter ?? { id: ulid(), created: at, device: 'renderer' }
      const frontmatter = { ...base, type: 'thought' as const, date, thoughts: filled, updated: at }
      await window.aos.invoke('data:write', {
        frontmatter,
        body: file?.body ?? '',
        ...(file ? { path: file.path } : {}),
      })
      setNote(filled.length === 0 ? 'Cleared.' : 'Saved.')
      onSaved()
    } catch (e) {
      setNote(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="rt-thoughts"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {values.map((value, i) => (
        <label key={i} className="rt-thought">
          <span className="field-label">Thought {i + 1}</span>
          <input
            className="field-input"
            value={value}
            maxLength={280}
            onChange={(e) => setValues((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
          />
        </label>
      ))}
      <div className="rt-actions">
        <Button type="submit" variant="secondary" busy={busy}>
          Save thoughts
        </Button>
        <span className="rt-note" role="status">
          {note ?? 'Fill in none, one or all three. Thoughts stay on this PC.'}
        </span>
      </div>
    </form>
  )
}

function Suggestions({ state }: { state: 'idle' | 'working' | 'away' }) {
  const all = useEntities('suggestion')
  const blocks = useEntities('block')
  const tasks = useEntities('recurring-task')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const pending = useMemo(
    () => all.items.map((f) => f.frontmatter).filter((s) => s.state === 'pending').sort((a, b) => a.created.localeCompare(b.created)),
    [all.items],
  )
  const titleOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const f of blocks.items) map.set(f.frontmatter.id, f.frontmatter.title)
    for (const f of tasks.items) map.set(f.frontmatter.id, f.frontmatter.title)
    return (id: string): string | undefined => map.get(id) ?? map.get(id.split('@')[0] ?? '')
  }, [blocks.items, tasks.items])

  const act = useCallback(async (s: Suggestion, kind: 'accept' | 'dismiss'): Promise<void> => {
    setBusyId(s.id)
    setMessage(null)
    try {
      if (kind === 'dismiss') {
        await window.aos.invoke('rituals:dismiss-suggestion', { id: s.id })
        setMessage('Dismissed. It will not come back.')
      } else {
        const result = await window.aos.invoke('rituals:apply-suggestion', { id: s.id })
        setMessage(result.message)
      }
    } catch (e) {
      setMessage(messageOf(e))
    } finally {
      setBusyId(null)
    }
  }, [])

  const first = pending[0]
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (!first || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const key = e.key.toLowerCase()
      if (key === 'd') void act(first, 'dismiss')
      else if (key === 'a' && canApply(first)) void act(first, 'accept')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [first, act])

  return (
    <section className="rt-section" aria-labelledby="rt-suggestions">
      <h2 id="rt-suggestions">Suggestions</h2>
      {all.state === 'loading' ? (
        <Skeleton height="6rem" />
      ) : all.state === 'error' ? (
        <ErrorState title="Suggestions did not load." detail={all.error} onRetry={all.reload} />
      ) : pending.length === 0 ? (
        <p className="rt-quiet">
          {state === 'working'
            ? 'Looking at your thoughts and the plan.'
            : state === 'away'
              ? 'The local model is away, so there are no new suggestions right now.'
              : 'No suggestions today.'}
        </p>
      ) : (
        <>
          <ul className="rt-cards">
            {pending.map((s, i) => (
              <li key={s.id} className="rt-card">
                <p className="rt-card-title">{describe(s, titleOf)}</p>
                <p className="rt-card-reason">{s.reason}</p>
                <div className="rt-actions">
                  {canApply(s) ? (
                    <Button variant="primary" busy={busyId === s.id} onClick={() => void act(s, 'accept')}>
                      Accept{i === 0 ? ' (A)' : ''}
                    </Button>
                  ) : (
                    <Button variant="secondary" onClick={() => navigate('orazio')}>
                      Open Orazio
                    </Button>
                  )}
                  <Button variant="quiet" busy={busyId === s.id} onClick={() => void act(s, 'dismiss')}>
                    Dismiss{i === 0 ? ' (D)' : ''}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="rt-note" role="status">
        {message}
      </p>
    </section>
  )
}

function Today({ now, today }: { now: number; today: string }) {
  const blocks = useEntities('block')
  const goals = useEntities('goal')
  const milestones = useEntities('milestone')
  const loadWeather = useCallback(() => window.aos.invoke('weather:get'), [])
  const weather = useAsync(loadWeather)

  const rows: Block[] = useMemo(() => todaysBlocks(blocks.items.map((b) => b.frontmatter), now), [blocks.items, now])
  const colours = useMemo(() => new Map(goals.items.map((g) => [g.frontmatter.id, g.frontmatter.colour] as const)), [goals.items])
  const soon = useMemo(() => {
    const limit = shiftDate(today, 14)
    return milestones.items.map((m) => m.frontmatter).filter((m) => m.date >= today && m.date <= limit).sort((a, b) => a.date.localeCompare(b.date))
  }, [milestones.items, today])
  const day = weather.data?.daily.find((d) => d.date === today)

  return (
    <section className="rt-section" aria-labelledby="rt-today">
      <h2 id="rt-today">Today</h2>
      {blocks.state === 'loading' ? (
        <Skeleton height="6rem" />
      ) : blocks.state === 'error' ? (
        <ErrorState title="Today's blocks did not load." detail={blocks.error} onRetry={blocks.reload} />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing planned today." actionLabel="Plan in Orazio" onAction={() => navigate('orazio')} />
      ) : (
        <ul className="rt-rows">
          {rows.map((b) => (
            <li key={b.id} className="rt-row rt-row-goal" style={{ '--row-colour': goalVar(b.goal ? colours.get(b.goal) : undefined) } as React.CSSProperties}>
              <span className="rt-row-title">{b.title}</span>
              <span className="rt-row-meta num">
                {formatClock(Date.parse(b.start))} to {formatClock(Date.parse(b.end))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {day ? (
        <p className="rt-weather num">
          {weather.data?.place}: {Math.round(day.tMin)} to {Math.round(day.tMax)} °C, {Math.round(day.precipitationProbabilityMax)} % chance of rain.
        </p>
      ) : null}
      {soon.length > 0 ? (
        <div className="rt-soon">
          <h3>Coming up in 14 days</h3>
          <ul className="rt-rows">
            {soon.map((m) => (
              <li key={m.id} className="rt-row">
                <span className="rt-row-title">{m.title}</span>
                <span className="rt-row-meta num">{m.date}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
