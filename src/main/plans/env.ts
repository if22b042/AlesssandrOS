import { ulid } from 'ulid'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'
import type { RitualsEnv } from '../rituals/env'
import type { PdfNote } from '../umberto/types'

export interface CourseFile {
  name: string
  /** Relative to `uni/`. */
  path: string
}

/** Everything the plan modules need, injected so tests run without Electron, Claude, Moodle files or real PDFs. */
export interface PlansEnv {
  store: DataStore
  /** Claude tasks go through the privacy gate inside the layer (BR-02); local tasks for preference extraction. */
  ai: Pick<AiLayer, 'run'>
  device: string
  now: () => Date
  /** Ritual helpers (evidence of past blocks) share the same store. */
  rituals: RitualsEnv
  /** Small private JSON files in the data folder. */
  prefsFile: string
  stateFile: string
  /** PDFs of a course folder (`WS2026/algorithms`). */
  listCoursePdfs: (course: string) => Promise<CourseFile[]>
  readNotes: (pdfPath: string) => Promise<PdfNote[]>
  /** Text of the given pages (1-based) and the page count; missing pages are absent from the map. */
  pdfText: (pdfPath: string, pages: number[]) => Promise<{ count: number; texts: Map<number, string> }>
}

export function stamp(env: PlansEnv): string {
  return env.now().toISOString()
}

export function baseFields(env: PlansEnv): { id: string; created: string; updated: string; device: string } {
  const at = stamp(env)
  return { id: ulid(), created: at, updated: at, device: env.device }
}
