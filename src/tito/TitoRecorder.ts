/** Owner: B4. Separate Node process: no Electron imports (FR-TIT-01..03). */

export interface TitoSample {
  device: string
  process: string
  /** Window title, or 'excluded' when the process matches the exclude list (FR-TIT-03). */
  title: string | 'excluded'
  /** ISO 8601 with offset. */
  start: string
  end: string
  idle: boolean
}

/** Daily raw file, relative to the data folder: tito/<device>/<YYYY-MM-DD>.jsonl (one TitoSample per line). */
export type TitoDailyFile = `tito/${string}/${string}.jsonl`

export type TitoState = 'running' | 'paused' | 'stopped'

export interface TitoRecorder {
  start(): Promise<void>
  stop(): Promise<void>
  pause(): void
  resume(): void
  state(): TitoState
}
