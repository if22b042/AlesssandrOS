/** Layout math for the day line (Home signature). Pure: percentages for CSS, no DOM. */
export interface LineBlock {
  id: string
  title: string
  /** Minutes since local midnight, clamped to the day. */
  startMin: number
  endMin: number
  goal?: string
}

export interface Segment {
  id: string
  title: string
  goal?: string
  startMin: number
  endMin: number
  /** Percent of the line width. */
  left: number
  width: number
  /** Row index when blocks overlap. */
  lane: number
}

export interface DayLine {
  startMin: number
  endMin: number
  lanes: number
  segments: Segment[]
  /** Needle position in percent, or null when now is outside the window. */
  needle: number | null
}

export const MIN_START = 8 * 60
export const MIN_END = 20 * 60

export function dayLine(blocks: LineBlock[], nowMin: number): DayLine {
  const valid = blocks
    .filter((b) => b.endMin > b.startMin)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
  const startMin = Math.min(MIN_START, ...valid.map((b) => b.startMin))
  const endMin = Math.max(MIN_END, ...valid.map((b) => b.endMin))
  const span = endMin - startMin

  const laneEnds: number[] = []
  const segments = valid.map((b): Segment => {
    let lane = laneEnds.findIndex((end) => end <= b.startMin)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = b.endMin
    const seg: Segment = {
      id: b.id,
      title: b.title,
      startMin: b.startMin,
      endMin: b.endMin,
      left: ((b.startMin - startMin) / span) * 100,
      width: ((b.endMin - b.startMin) / span) * 100,
      lane,
    }
    if (b.goal !== undefined) seg.goal = b.goal
    return seg
  })

  const needle = nowMin >= startMin && nowMin <= endMin ? ((nowMin - startMin) / span) * 100 : null
  return { startMin, endMin, lanes: Math.max(1, laneEnds.length), segments, needle }
}

/** CSS colour for a goal's stored `colour` (`goal-1`..`goal-8`); anything else is the neutral token. */
export function goalVar(colour: string | undefined): string {
  return colour !== undefined && /^goal-[1-8]$/.test(colour) ? `var(--${colour})` : 'var(--goal-none)'
}
