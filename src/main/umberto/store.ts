import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PdfPosition } from './types'

/** Small state file `uni/.umberto.json`: last page per file and when a file was last opened (for the badges). */
export interface UmbertoState {
  positions: Record<string, PdfPosition>
  /** File path -> modification time (ms) of the version the user last opened. */
  seen: Record<string, number>
  /** Where the reader was last, for "Continue" on the home screen. */
  lastOpened?: { path: string; page: number }
}

const EMPTY = (): UmbertoState => ({ positions: {}, seen: {} })

export class StateStore {
  private chain: Promise<unknown> = Promise.resolve()
  private readonly file: string

  constructor(uniDir: string) {
    this.file = join(uniDir, '.umberto.json')
  }

  async read(): Promise<UmbertoState> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<UmbertoState>
      return { positions: parsed.positions ?? {}, seen: parsed.seen ?? {}, ...(parsed.lastOpened ? { lastOpened: parsed.lastOpened } : {}) }
    } catch {
      return EMPTY()
    }
  }

  /** Read-modify-write, one at a time. */
  update<T>(fn: (state: UmbertoState) => T): Promise<T> {
    const run = async (): Promise<T> => {
      const state = await this.read()
      const result = fn(state)
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp-${process.pid}`
      await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
      await rename(tmp, this.file)
      return result
    }
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => undefined)
    return next
  }
}

export function validPosition(page: unknown, zoom: unknown): PdfPosition {
  const p = typeof page === 'number' && Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1
  const z = typeof zoom === 'number' && Number.isFinite(zoom) && zoom >= 0.25 && zoom <= 5 ? zoom : undefined
  return { page: p, ...(z !== undefined ? { zoom: z } : {}) }
}
