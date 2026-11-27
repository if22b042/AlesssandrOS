import { useEffect, useId, useRef, useState } from 'react'
import { Button, Segmented, Switch } from '../ui'
import { SelectField } from './forms'
import { formatTime } from './dates'
import type { CalendarPrefs, HourHeight } from './calendarPrefs'

const HEIGHTS: { value: HourHeight; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'normal', label: 'Normal' },
  { value: 'roomy', label: 'Roomy' },
]
const STARTS = Array.from({ length: 13 }, (_, h) => ({ value: String(h), label: formatTime(h * 60) }))
const ENDS = Array.from({ length: 11 }, (_, i) => ({ value: String(14 + i), label: i === 10 ? '24:00' : formatTime((14 + i) * 60) }))

export interface ViewOptionsProps {
  prefs: CalendarPrefs
  onChange: (next: CalendarPrefs) => void
}

/** "View options" button with a small popover: visible hours, weekends, hour height. Escape or an outside click closes it. */
export function ViewOptions({ prefs, onChange }: ViewOptionsProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    function onDown(e: PointerEvent): void {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div className="oz-pop" ref={root}>
      <Button variant="quiet" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        View options
      </Button>
      {open ? (
        <div id={id} className="oz-pop-body" role="group" aria-label="View options">
          <div className="editor-row">
            <SelectField label="First hour" value={String(prefs.startHour)} options={STARTS} onChange={(v) => onChange({ ...prefs, startHour: Number(v) })} />
            <SelectField label="Last hour" value={String(prefs.endHour)} options={ENDS} onChange={(v) => onChange({ ...prefs, endHour: Number(v) })} />
          </div>
          <Switch label="Show weekends" checked={prefs.showWeekends} onChange={(showWeekends) => onChange({ ...prefs, showWeekends })} />
          <Segmented label="Hour height" options={HEIGHTS} value={prefs.hourHeight} onChange={(hourHeight) => onChange({ ...prefs, hourHeight })} />
        </div>
      ) : null}
    </div>
  )
}
