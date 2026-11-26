import { useMemo } from 'react'
import type { Block, EntityFile } from '../../shared/types'
import { todaysBlocks } from '../lib/today'
import { useEntities } from '../lib/useEntities'

export interface TrainingBlock {
  /** The concrete block shown in the picker (a recurring occurrence has an `<id>@<date>` id). */
  block: Block
  /** Stored file for a real block; undefined for a recurring occurrence. */
  file: EntityFile<Block> | undefined
}

/** Today's training blocks that are not done yet, with the files needed to mark them done. */
export function useTrainingBlocks(nowMs: number): TrainingBlock[] {
  const blocks = useEntities('block')
  return useMemo(() => {
    const files = new Map(blocks.items.map((f) => [f.frontmatter.id, f] as const))
    return todaysBlocks(
      blocks.items.map((f) => f.frontmatter),
      nowMs,
    )
      .filter((b) => b.kind === 'training' && b.status !== 'done')
      .map((block) => ({ block, file: files.get(block.id) }))
  }, [blocks.items, nowMs])
}
