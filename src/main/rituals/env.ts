import { ulid } from 'ulid'
import type { ActivitySegment } from '../../shared/rituals'
import type { AiLayer } from '../ai/AiLayer'
import type { DataStore } from '../data/DataStore'

export interface ProjectRef {
  id: string
  name: string
  folder: string
}

/** Everything the ritual modules need, injected so tests run without Electron, a model or real Tito files. */
export interface RitualsEnv {
  store: DataStore
  /** Local model only: every call here uses a task routed to `local` and private-tagged sources (BR-02). */
  ai: Pick<AiLayer, 'run'>
  device: string
  now: () => Date
  /** Tito activity of one Vienna day, all devices. */
  readTito: (date: string) => Promise<ActivitySegment[]>
  listProjects: () => Promise<ProjectRef[]>
  addTodo: (project: ProjectRef, text: string) => Promise<void>
  /** Path of the small ritual state file (data folder). */
  stateFile: string
}

export function stamp(env: RitualsEnv): string {
  return env.now().toISOString()
}

export function baseFields(env: RitualsEnv): { id: string; created: string; updated: string; device: string } {
  const at = stamp(env)
  return { id: ulid(), created: at, updated: at, device: env.device }
}
