import { useRef, type MouseEvent, type PointerEvent } from 'react'
import { selectRange, type DaySelection } from './allDay'

const DRAG_THRESHOLD = 4

const dayAt = (x: number, y: number): string | null => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-day]')?.dataset['day'] ?? null

/**
 * Selecting a run of days on a header row or the month grid: drag across `[data-day]` cells, or Shift+click to extend
 * from the last day started from. A plain click is left alone (it still opens the day). Bars (`[data-bar]`) never start a drag.
 */
export function useDaySelect(selection: DaySelection | null, onSelect: (next: DaySelection | null) => void) {
  const press = useRef<{ id: number; date: string; last: string; x: number; y: number; dragging: boolean } | null>(null)
  const suppress = useRef(false)

  return {
    onPointerDown(e: PointerEvent<HTMLElement>): void {
      const target = e.target as HTMLElement
      const date = target.closest<HTMLElement>('[data-day]')?.dataset['day']
      if (e.button !== 0 || e.shiftKey || !date || target.closest('[data-bar]')) return
      press.current = { id: e.pointerId, date, last: date, x: e.clientX, y: e.clientY, dragging: false }
    },
    onPointerMove(e: PointerEvent<HTMLElement>): void {
      const p = press.current
      if (!p || p.id !== e.pointerId) return
      if (!p.dragging) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= DRAG_THRESHOLD) return
        p.dragging = true
        e.currentTarget.setPointerCapture(e.pointerId)
      }
      const date = dayAt(e.clientX, e.clientY)
      if (date) {
        p.last = date
        onSelect(selectRange(p.date, date))
      }
    },
    onPointerUp(e: PointerEvent<HTMLElement>): void {
      const p = press.current
      if (!p || p.id !== e.pointerId) return
      press.current = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      if (p.dragging) {
        // The click that follows a drag must not open the day.
        suppress.current = true
        window.setTimeout(() => (suppress.current = false), 0)
      }
    },
    onPointerCancel(): void {
      press.current = null
    },
    onClickCapture(e: MouseEvent<HTMLElement>): void {
      if (suppress.current) {
        e.stopPropagation()
        e.preventDefault()
        return
      }
      const date = (e.target as HTMLElement).closest<HTMLElement>('[data-day]')?.dataset['day']
      if (e.shiftKey && date && !(e.target as HTMLElement).closest('[data-bar]')) {
        e.stopPropagation()
        e.preventDefault()
        onSelect(selectRange(selection?.anchor ?? date, date))
      }
    },
  }
}
