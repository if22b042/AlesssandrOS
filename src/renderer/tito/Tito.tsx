import { useCallback, useEffect, useState } from 'react'
import type { CategoriesResponse, TitoCurrent, TitoRow, TitoSummary } from '../../shared/tito'
import { wallClock } from '../lib/clock'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Meter, Segmented, Skeleton } from '../ui'
import { dayRows, EMPTY_GROUP_TEXT, GROUP_LABEL, hmm, periodLabel, rangeFor, rowsFor, type GroupBy, type RangeView } from './format'
import { NudgeSettings } from './NudgeSettings'
import { messageOf, useAsync } from './useAsync'
import './tito.css'

const RANGE_OPTIONS = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
] as const

const GROUP_OPTIONS = (Object.keys(GROUP_LABEL) as GroupBy[]).map((value) => ({ value, label: GROUP_LABEL[value] }))

function Rows({ rows, caption, onCategory, categories }: { rows: TitoRow[]; caption: string; onCategory?: (row: TitoRow, category: string) => void; categories?: readonly string[] }) {
  const max = rows.reduce((m, r) => Math.max(m, r.minutes), 0)
  return (
    <div className="ti-table">
      <p className="ti-caption">{caption}</p>
      <ul className="ti-rows">
        {rows.map((row) => (
          <li key={row.label} className={`ti-row${onCategory ? ' ti-row-pick' : ''}`}>
            <span className="ti-label">{row.label}</span>
            <Meter label={`${row.label}, ${hmm(row.minutes)} hours`} value={row.minutes} max={max} />
            <span className="ti-time num">{hmm(row.minutes)}</span>
            {onCategory && categories && row.category !== undefined ? (
              <select
                className="field-input ti-select"
                aria-label={`Category of ${row.label}`}
                value={row.category}
                onChange={(e) => onCategory(row, e.target.value)}
              >
                {(categories.includes(row.category) ? categories : [row.category, ...categories]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Now({ current }: { current: TitoCurrent | null }) {
  if (current === null) return <p className="ti-quiet">Nothing recorded yet today.</p>
  if (current.idle) return <p className="ti-quiet">Away from the keyboard.</p>
  return (
    <p className="ti-quiet">
      Now in {current.site ?? current.app}, {current.category.toLowerCase()}.
    </p>
  )
}

/** `#tito`: today and week, per app, site, category, project and device, combined across devices (FR-TIT-04/05). */
export function Tito() {
  const now = useNow(60_000)
  const today = wallClock(now).date
  const [view, setView] = useState<RangeView>('today')
  const [by, setBy] = useState<GroupBy>('app')
  const [back, setBack] = useState(0) // days or weeks before the current one
  const { from, to } = rangeFor(view, today, back)
  const label = periodLabel(view, from, to, back)
  const unit = view === 'today' ? 'day' : 'week'
  const changeView = (v: RangeView): void => {
    setView(v)
    setBack(0)
  }

  const loadSummary = useCallback(() => window.aos.invoke('tito:summary', { from, to }), [from, to])
  const summary = useAsync<TitoSummary>(loadSummary)
  const loadCategories = useCallback(() => window.aos.invoke('tito:categories'), [])
  const categories = useAsync<CategoriesResponse>(loadCategories)
  const [current, setCurrent] = useState<TitoCurrent | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const poll = (): void => {
      window.aos
        .invoke('tito:current')
        .then((c) => {
          if (active) setCurrent(c)
        })
        .catch(() => {
          if (active) setCurrent(null)
        })
    }
    poll()
    const id = window.setInterval(poll, 30_000)
    return () => {
      active = false
      window.clearInterval(id)
    }
  }, [])

  // Keep the totals fresh while the screen is open (the recorder writes about once a minute).
  const reloadSummary = summary.reload
  useEffect(() => {
    const id = window.setInterval(reloadSummary, 60_000)
    return () => window.clearInterval(id)
  }, [reloadSummary])

  const recategorise = useCallback(
    (row: TitoRow, category: string): void => {
      const kind = by === 'site' ? 'site' : 'process'
      setNote(null)
      window.aos
        .invoke('tito:recategorise', { kind, name: row.label, category })
        .then(() => {
          reloadSummary()
          categories.reload()
        })
        .catch((e: unknown) => setNote(messageOf(e)))
    },
    [by, reloadSummary, categories],
  )

  const resume = useCallback((): void => {
    window.aos
      .invoke('tito:resume')
      .then(reloadSummary)
      .catch((e: unknown) => setNote(messageOf(e)))
  }, [reloadSummary])

  // Data of another period (just switched) is not shown under the new heading.
  const stale = summary.data !== null && (summary.data.from !== from || summary.data.to !== to)
  const data = stale ? null : summary.data
  const hasData = data !== null && (data.activeMinutes > 0 || data.idleMinutes > 0)
  const rows = data ? rowsFor(data, by) : []
  const pickable = by === 'app' || by === 'site'

  return (
    <section className="ti">
      <header className="ti-head">
        <h1>Tito</h1>
        <Segmented label="Period" options={RANGE_OPTIONS} value={view} onChange={changeView} />
      </header>
      <nav className="ti-nav" aria-label="Browse periods">
        <Button variant="quiet" onClick={() => setBack(back + 1)} aria-label={`Previous ${unit}`}>
          ‹ Previous
        </Button>
        <span className="ti-nav-label" aria-live="polite">
          {label}
        </span>
        <Button variant="quiet" onClick={() => setBack(back - 1)} disabled={back === 0} aria-label={`Next ${unit}`}>
          Next ›
        </Button>
        {back > 0 ? (
          <Button variant="quiet" onClick={() => setBack(0)}>
            {view === 'today' ? 'Today' : 'This week'}
          </Button>
        ) : null}
      </nav>
      <p className="ti-quiet">Stays on this PC.</p>

      {summary.state === 'loading' || stale ? (
        <div className="ti-loading" aria-busy="true">
          <Skeleton width="14rem" height="6rem" />
          <Skeleton height="2.75rem" />
          <Skeleton height="2.75rem" />
          <Skeleton height="2.75rem" />
        </div>
      ) : summary.state === 'error' && data === null ? (
        <ErrorState title="Tito could not read the screen time." detail={summary.error} onRetry={summary.reload} />
      ) : data !== null && !hasData ? (
        <EmptyState
          title={
            back > 0
              ? `Tito recorded nothing for ${label.toLowerCase()}.`
              : view === 'today'
                ? 'Tito has recorded nothing today yet. It records while it is running.'
                : 'Tito has recorded nothing this week yet. It records while it is running.'
          }
          actionLabel="Resume recording"
          onAction={resume}
        />
      ) : data !== null ? (
        <div className="ti-body">
          <div className="ti-figures">
            <p className="ti-figure">
              <span className="ti-figure-label">{back === 0 ? (view === 'today' ? 'On screen today' : 'On screen this week') : 'On screen'}</span>
              <span className="ti-figure-value num">
                {hmm(data.activeMinutes)}
                <span className="ti-figure-unit"> h</span>
              </span>
            </p>
            <p className="ti-figure">
              <span className="ti-figure-label">Away</span>
              <span className="ti-figure-value ti-figure-small num">
                {hmm(data.idleMinutes)}
                <span className="ti-figure-unit"> h</span>
              </span>
            </p>
          </div>
          {view === 'today' && back === 0 ? <Now current={current} /> : null}
          {summary.state === 'error' ? (
            <p className="ti-error" role="alert">
              The latest refresh failed: {summary.error}
            </p>
          ) : null}

          {view === 'week' ? <Rows rows={dayRows(data)} caption="Days, hours:minutes" /> : null}

          <div className="ti-by">
            <h2>{view === 'week' ? 'Across the week' : 'Across the day'}</h2>
            <Segmented label="Group by" options={GROUP_OPTIONS} value={by} onChange={setBy} />
          </div>
          {rows.length === 0 ? (
            <p className="ti-quiet">{EMPTY_GROUP_TEXT[by]}</p>
          ) : (
            <Rows
              rows={rows}
              caption={`${GROUP_LABEL[by]}, hours:minutes`}
              {...(pickable && categories.data ? { onCategory: recategorise, categories: categories.data.categories } : {})}
            />
          )}
          {pickable && categories.state === 'error' ? <p className="ti-error">Categories could not be loaded, so they cannot be changed right now.</p> : null}
          {note !== null ? (
            <p className="ti-error" role="alert">
              {note}
            </p>
          ) : null}
          {pickable ? <p className="ti-quiet">Pick a category in a row to recategorise that {by === 'site' ? 'site' : 'app'}. Your choice is remembered.</p> : null}
        </div>
      ) : null}

      <NudgeSettings />
      <div className="ti-footer">
        <Button variant="quiet" onClick={summary.reload}>
          Refresh
        </Button>
      </div>
    </section>
  )
}
