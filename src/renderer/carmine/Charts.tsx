import { barAxis, labelIndices, niceAxis, scaleLinear } from './chartMath'

const W = 640
const H = 240
const M = { left: 60, right: 16, top: 24, bottom: 44 }

export interface LinePoint {
  /** Position on the time axis (ms). */
  x: number
  /** Label of the point on the axis and in the table. */
  label: string
  y: number
}

export interface LineSeries {
  name: string
  /** A design token, e.g. `var(--goal-5)`. */
  colour: string
  points: LinePoint[]
}

export interface LineChartProps {
  title: string
  /** One sentence for people who do not read the plot. */
  summary: string
  series: LineSeries[]
  xTitle: string
  /** Axis title including the unit. */
  yTitle: string
  formatY: (value: number) => string
}

function DataTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <details className="chart-data">
      <summary>Data table</summary>
      <table className="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="num">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

/** Lines over time on a shared time axis. Static: no animation. */
export function LineChart({ title, summary, series, xTitle, yTitle, formatY }: LineChartProps) {
  const all = series.flatMap((s) => s.points)
  if (all.length === 0) return null
  const xs = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b)
  const axis = niceAxis(Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y)))
  const x0 = xs[0] ?? 0
  const x1 = xs[xs.length - 1] ?? 0
  const sx = scaleLinear(x0, x1, M.left + 8, W - M.right - 8)
  const sy = scaleLinear(axis.min, axis.max, H - M.bottom, M.top)
  const labelled = labelIndices(xs.length, 5)
  const labelOf = new Map(all.map((p) => [p.x, p.label] as const))

  return (
    <figure className="chart">
      <figcaption>
        <h3>{title}</h3>
        <p className="chart-summary">{summary}</p>
      </figcaption>
      {series.length > 1 ? (
        <ul className="chart-legend">
          {series.map((s) => (
            <li key={s.name}>
              <span className="chart-swatch" style={{ background: s.colour }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      ) : null}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${summary}`} className="chart-svg">
        <text x={0} y={12} className="chart-axis-title">
          {yTitle}
        </text>
        {axis.ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} className="chart-grid" />
            <text x={M.left - 8} y={sy(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {formatY(t)}
            </text>
          </g>
        ))}
        {labelled.map((i) => {
          const x = xs[i] ?? 0
          return (
            <text key={x} x={sx(x)} y={H - M.bottom + 18} className="chart-tick" textAnchor={i === 0 && xs.length > 1 ? 'start' : i === xs.length - 1 && xs.length > 1 ? 'end' : 'middle'}>
              {labelOf.get(x)}
            </text>
          )
        })}
        <text x={(M.left + W - M.right) / 2} y={H - 4} className="chart-axis-title" textAnchor="middle">
          {xTitle}
        </text>
        {series.map((s) => (
          <g key={s.name} style={{ color: s.colour }}>
            {s.points.length > 1 ? (
              <polyline
                points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}
                className="chart-line"
              />
            ) : null}
            {s.points.map((p) => (
              <rect key={p.x} x={sx(p.x) - 3} y={sy(p.y) - 3} width={6} height={6} className="chart-point" />
            ))}
          </g>
        ))}
      </svg>
      <DataTable
        columns={[xTitle, ...series.map((s) => `${s.name} (${yTitle})`)]}
        rows={xs.map((x) => [
          labelOf.get(x) ?? '',
          ...series.map((s) => {
            const p = s.points.find((q) => q.x === x)
            return p ? formatY(p.y) : '-'
          }),
        ])}
      />
    </figure>
  )
}

export interface Bar {
  label: string
  value: number
}

export interface BarChartProps {
  title: string
  summary: string
  bars: Bar[]
  xTitle: string
  yTitle: string
  formatY: (value: number) => string
}

/** Bars from a zero baseline. Static: no animation. */
export function BarChart({ title, summary, bars, xTitle, yTitle, formatY }: BarChartProps) {
  if (bars.length === 0) return null
  const axis = barAxis(Math.max(...bars.map((b) => b.value)))
  const sy = scaleLinear(axis.min, axis.max, H - M.bottom, M.top)
  const slot = (W - M.left - M.right) / bars.length
  const barW = Math.max(2, Math.min(40, slot * 0.7))
  const labelled = new Set(labelIndices(bars.length, 12))

  return (
    <figure className="chart">
      <figcaption>
        <h3>{title}</h3>
        <p className="chart-summary">{summary}</p>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${summary}`} className="chart-svg">
        <text x={0} y={12} className="chart-axis-title">
          {yTitle}
        </text>
        {axis.ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={sy(t)} y2={sy(t)} className="chart-grid" />
            <text x={M.left - 8} y={sy(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {formatY(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx = M.left + slot * i + slot / 2
          return (
            <g key={`${b.label}-${i}`}>
              <rect x={cx - barW / 2} y={sy(b.value)} width={barW} height={Math.max(0, sy(0) - sy(b.value))} className="chart-bar" />
              {labelled.has(i) ? (
                <text x={cx} y={H - M.bottom + 18} className="chart-tick" textAnchor="middle">
                  {b.label}
                </text>
              ) : null}
            </g>
          )
        })}
        <text x={(M.left + W - M.right) / 2} y={H - 4} className="chart-axis-title" textAnchor="middle">
          {xTitle}
        </text>
      </svg>
      <DataTable columns={[xTitle, yTitle]} rows={bars.map((b) => [b.label, formatY(b.value)])} />
    </figure>
  )
}
