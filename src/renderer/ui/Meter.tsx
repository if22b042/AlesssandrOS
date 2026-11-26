import type { CSSProperties } from 'react'

export interface MeterProps {
  label: string
  value: number
  max: number
  /** A token reference such as `var(--goal-3)`; defaults to the ink colour. */
  colour?: string
}

/** Horizontal fill; the fill animates by `transform` only. */
export function Meter({ label, value, max, colour }: MeterProps) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const style = { '--meter-ratio': ratio, ...(colour ? { '--meter-colour': colour } : {}) } as CSSProperties
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} style={style}>
      <span className="meter-fill" />
    </div>
  )
}
