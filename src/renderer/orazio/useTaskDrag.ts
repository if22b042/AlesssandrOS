/**
 * Pointer drag of a task from the Tasks panel onto the week/day grid (FR-ORA-19).
 * The chip follows the pointer 1:1 (transform written straight to the element, no React render per move); the grid
 * ghost snaps to 15 minutes. Escape, pointer cancel or a drop outside the grid interrupts without side effects.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { RecurringTask } from '../../shared/types'
import { minutesAtOffset, SNAP } from './drag'
import { clampStart, taskMinutes } from './tasks'

export interface DropSlot {
  date: string
  startMin: number
}

export interface ActiveTaskDrag {
  task: RecurringTask
  slot: DropSlot | null
  /** True for the short moment after a drop while the chip lets go. */
  settling: boolean
}

const THRESHOLD = 4
const SETTLE_MS = 140

/** The grid slot under a screen point, or null when the point is not over a day column. */
export function slotAtPoint(x: number, y: number, durationMin: number): DropSlot | null {
  const scroll = document.querySelector<HTMLElement>('.orazio-calendar .wk-scroll')
  if (!scroll) return null
  const area = scroll.getBoundingClientRect()
  if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null
  for (const col of scroll.querySelectorAll<HTMLElement>('[data-date]')) {
    const rect = col.getBoundingClientRect()
    if (x < rect.left || x >= rect.right) continue
    const startMin = clampStart(minutesAtOffset(y - rect.top, rect.height), durationMin)
    return { date: col.dataset['date'] ?? '', startMin: Math.round(startMin / SNAP) * SNAP }
  }
  return null
}

const sameSlot = (a: DropSlot | null, b: DropSlot | null): boolean => a?.date === b?.date && a?.startMin === b?.startMin

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useTaskDrag(onDrop: (task: RecurringTask, slot: DropSlot) => void) {
  const [active, setActive] = useState<ActiveTaskDrag | null>(null)
  const chip = useRef<HTMLDivElement>(null)
  const pointer = useRef({ x: 0, y: 0 })
  const stop = useRef<(() => void) | null>(null)
  const settle = useRef<number | null>(null)
  const dropRef = useRef(onDrop)
  useEffect(() => {
    dropRef.current = onDrop
  })

  const place = useCallback(() => {
    if (chip.current) chip.current.style.transform = `translate3d(${pointer.current.x + 14}px, ${pointer.current.y + 14}px, 0)`
  }, [])
  useLayoutEffect(place, [active?.task.id, place])

  useEffect(
    () => () => {
      stop.current?.()
      if (settle.current !== null) window.clearTimeout(settle.current)
    },
    [],
  )

  const begin = useCallback(
    (task: RecurringTask, e: ReactPointerEvent) => {
      if (e.button !== 0 || stop.current) return
      if (settle.current !== null) window.clearTimeout(settle.current)
      settle.current = null
      const origin = { x: e.clientX, y: e.clientY }
      const minutes = taskMinutes(task)
      let live = false
      let last: DropSlot | null = null

      const end = (): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', key)
        delete document.body.dataset['taskDragging']
        stop.current = null
      }
      const cancel = (): void => {
        end()
        setActive(null)
      }
      const move = (ev: PointerEvent): void => {
        pointer.current = { x: ev.clientX, y: ev.clientY }
        if (!live) {
          if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < THRESHOLD) return
          live = true
          document.body.dataset['taskDragging'] = ''
          setActive({ task, slot: null, settling: false })
        }
        place()
        const slot = slotAtPoint(ev.clientX, ev.clientY, minutes)
        if (!sameSlot(slot, last)) {
          last = slot
          setActive({ task, slot, settling: false })
        }
      }
      const up = (): void => {
        end()
        if (!live) return
        if (last) dropRef.current(task, last)
        if (reducedMotion()) {
          setActive(null)
          return
        }
        setActive({ task, slot: null, settling: true })
        settle.current = window.setTimeout(() => setActive(null), SETTLE_MS)
      }
      const key = (ev: KeyboardEvent): void => {
        if (ev.key === 'Escape') cancel()
      }

      stop.current = cancel
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', key)
    },
    [place],
  )

  return { active, chip, begin }
}
