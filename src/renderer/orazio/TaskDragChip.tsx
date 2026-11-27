import type { RefObject } from 'react'
import type { ActiveTaskDrag } from './useTaskDrag'
import { taskMinutes } from './tasks'

/** The lifted task row that follows the pointer while it is dragged (position is written by `useTaskDrag`). */
export function TaskDragChip({ drag, chipRef }: { drag: ActiveTaskDrag | null; chipRef: RefObject<HTMLDivElement> }) {
  if (!drag) return null
  return (
    <div className="tdrag-chip" ref={chipRef} aria-hidden="true">
      <div className="tdrag-chip-body" data-settling={drag.settling || undefined}>
        <span className="tdrag-chip-title">{drag.task.title}</span>
        <span className="tdrag-chip-meta num">{`${taskMinutes(drag.task)} min`}</span>
      </div>
    </div>
  )
}
