import { useMemo, useState } from 'react'
import type { ClaudioUsageResponse } from '../../main/wiring/types'
import { barAxis, labelIndices, scaleLinear } from '../carmine/chartMath'
import { EmptyState, ErrorState, Meter, Skeleton } from '../ui'
import { useRequest } from './hooks'
import { dayBars, dayLabel, formatCount, formatTokens, lastDays, percent, projectName, projectRows, splitTotal, totalOf, type DayBar } from './model'

const DAYS = 30
const W = 760
const H = 260
const M = { left: 56, right: 12, top: 16, bottom: 36 }

function DayChart({ bars }: { bars: DayBar[] }) {
  const [shown, setShown] = useState<number | null>(null)
  const max = Math.max(0, ...bars.map((b) => b.foreground + b.background))
  const axis = barAxis(max)
  const y = scaleLinear(axis.min, axis.max, H - M.bottom, M.top)
  const slot = (W - M.left - M.right) / bars.length
  const bw = Math.max(2, slot - 4)
  const picked = shown !== null ? bars[shown] : undefined
  return (
    <figure className="cl-chart">
      <svg className="cl-chart-svg" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Tokens per day, last ${bars.length} days`}>
        {axis.ticks.map((t) => (
          <g key={t}>
            <line className="chart-grid" x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} />
            <text className="chart-tick" x={M.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">
              {formatTokens(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = M.left + i * slot + (slot - bw) / 2
          const fgTop = y(b.foreground)
          const bgTop = y(b.foreground + b.background)
          return (
            <g
              key={b.day}
              className="cl-bar"
              tabIndex={0}
              data-shown={shown === i || undefined}
              aria-label={`${dayLabel(b.day)}: ${formatCount(b.foreground + b.background)} tokens, ${formatCount(b.background)} in the background`}
              onMouseEnter={() => setShown(i)}
              onMouseLeave={() => setShown(null)}
              onFocus={() => setShown(i)}
              onBlur={() => setShown(null)}
            >
              <rect className="cl-bar-hit" x={M.left + i * slot} y={M.top} width={slot} height={H - M.bottom - M.top} />
              <rect className="cl-bar-fg" x={x} y={fgTop} width={bw} height={Math.max(0, y(0) - fgTop)} />
              <rect className="cl-bar-bg" x={x} y={bgTop} width={bw} height={Math.max(0, fgTop - bgTop)} />
            </g>
          )
        })}
        {labelIndices(bars.length, 6).map((i) => (
          <text key={i} className="chart-tick" x={M.left + i * slot + slot / 2} y={H - 12} textAnchor="middle">
            {dayLabel((bars[i] as DayBar).day)}
          </text>
        ))}
      </svg>
      <figcaption className="cl-chart-caption">
        <span className="cl-swatch" data-kind="fg" aria-hidden="true" />
        Your own sessions
        <span className="cl-swatch" data-kind="bg" aria-hidden="true" />
        AlessandrOS in the background
        <span className="num cl-readout" role="status">
          {picked ? `${dayLabel(picked.day)}: ${formatCount(picked.foreground + picked.background)} tokens` : 'Hover or focus a bar for its day'}
        </span>
      </figcaption>
    </figure>
  )
}

export function Usage() {
  const days = useMemo(() => lastDays(new Date(), DAYS), [])
  const from = days[0] as string
  const to = days[days.length - 1] as string
  const { load, reload } = useRequest<ClaudioUsageResponse>(() => window.aos.invoke('claudio:usage', { from, to }), `${from}|${to}`)

  if (load.state === 'loading') {
    return (
      <div className="cl-skeleton" aria-busy="true" aria-label="Loading usage">
        <Skeleton height="5rem" width="20rem" />
        <Skeleton height="16rem" />
        <Skeleton height="8rem" />
      </div>
    )
  }
  if (load.state === 'error') return <ErrorState title="Usage did not load." detail={load.error} onRetry={reload} />

  const u = load.data
  const all = splitTotal(u.total)
  if (all === 0) return <EmptyState title="No Claude usage in the last 30 days." actionLabel="Scan again" onAction={reload} />
  const rows = projectRows(u.byProject)
  const bars = dayBars(days, u.byDay)

  return (
    <div className="cl-usage">
      <div className="cl-figures">
        <div>
          <p className="cl-figure num">{formatTokens(all)}</p>
          <p className="cl-note">tokens in 30 days, {formatCount(all)} in all</p>
        </div>
        <div>
          <p className="cl-figure num">{percent(u.backgroundShare)}</p>
          <p className="cl-note">of them were AlessandrOS in the background</p>
          <Meter label="Background share of all tokens" value={u.backgroundShare} max={1} />
        </div>
      </div>

      <section aria-labelledby="cl-days-title">
        <h2 id="cl-days-title">Tokens per day</h2>
        <DayChart bars={bars} />
      </section>

      <section aria-labelledby="cl-projects-title">
        <h2 id="cl-projects-title">By project</h2>
        <div className="cl-table-wrap">
          <table className="cl-table">
            <caption className="visually-hidden">Tokens by project, last 30 days</caption>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col" className="num">Input, tokens</th>
                <th scope="col" className="num">Output, tokens</th>
                <th scope="col" className="num">Cache written, tokens</th>
                <th scope="col" className="num">Cache read, tokens</th>
                <th scope="col" className="num">Total, tokens</th>
                <th scope="col" className="num">Background</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.project}>
                  <th scope="row" title={r.project}>
                    {projectName(r.project)}
                  </th>
                  <td className="num">{formatCount(r.input)}</td>
                  <td className="num">{formatCount(r.output)}</td>
                  <td className="num">{formatCount(r.cacheWrite)}</td>
                  <td className="num">{formatCount(r.cacheRead)}</td>
                  <td className="num">{formatCount(r.total)}</td>
                  <td className="num">{r.total === 0 ? '0%' : percent(r.background / r.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">All projects</th>
                <td className="num">{formatCount(u.total.foreground.input + u.total.background.input)}</td>
                <td className="num">{formatCount(u.total.foreground.output + u.total.background.output)}</td>
                <td className="num">{formatCount(u.total.foreground.cacheCreation + u.total.background.cacheCreation)}</td>
                <td className="num">{formatCount(u.total.foreground.cacheRead + u.total.background.cacheRead)}</td>
                <td className="num">{formatCount(all)}</td>
                <td className="num">{percent(u.backgroundShare)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="cl-note">
          Background means Claude calls AlessandrOS made itself: {formatCount(totalOf(u.total.background))} tokens. Cache tokens are included in every
          total.
        </p>
      </section>
    </div>
  )
}
