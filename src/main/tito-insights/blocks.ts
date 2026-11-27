import { concreteBlocks } from '../../shared/rituals'
import type { Block } from '../../shared/types'

const INACTIVE: readonly Block['status'][] = ['cancelled', 'skipped', 'done']

/**
 * The block running at `nowMs`: recurring series expanded, cancelled/skipped/done ones ignored. A game block wins over any other
 * overlapping block (BR-08), otherwise the one that started last.
 */
export function activeBlock(blocks: Block[], nowMs: number, today: string): Block | undefined {
  const running = concreteBlocks(blocks, today, today).filter((b) => b.allDay !== true && !INACTIVE.includes(b.status) && Date.parse(b.start) <= nowMs && nowMs < Date.parse(b.end))
  return running.find((b) => b.kind === 'game') ?? running.sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0]
}
